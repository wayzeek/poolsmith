// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {FixedPoint96} from "@uniswap/v4-core/src/libraries/FixedPoint96.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {FixedPointMathLib} from "solady/utils/FixedPointMathLib.sol";

import {IPoolsmithVault} from "../src/interfaces/IPoolsmithVault.sol";
import {AutopilotLib} from "../src/libraries/AutopilotLib.sol";
import {PoolAligner} from "./PoolAligner.sol";

/// @title AlignPool
/// @notice Trades the Poolsmith ETH/USDC pool back to the vault's oracle price (Chainlink ETH/USD over USDC/USD). A
///         testnet has no arbitrageurs, so after a big trade the pool stays off the oracle and the app pauses deposits
/// @dev Dry run: forge script script/AlignPool.s.sol --rpc-url unichain_sepolia --sender <address>
///      Broadcast: the same with --account <keystore> --broadcast.
///      Settings, all optional: MAX_IN (most input to spend, raw units of the side being sold; default the sender's
///      whole balance, less a gas reserve for ETH), ALIGNER (an existing PoolAligner to reuse),
///      DEPLOYMENT_FILE (default deployments/unichain-sepolia.json). The swap stops at the oracle price, so it
///      spends only what the gap needs and the rest of MAX_IN comes back
contract AlignPool is Script {
    using StateLibrary for IPoolManager;
    using PoolIdLibrary for PoolKey;

    /// @notice A pool within 0.1% of the oracle is left alone
    uint256 internal constant TOLERANCE_E6 = 1_000;
    /// @notice Millionths in one
    uint256 internal constant ONE_E6 = 1e6;
    /// @notice ETH the sender keeps for gas
    uint256 internal constant GAS_RESERVE = 0.05 ether;
    /// @notice Oracle readings older than this (one heartbeat, in millionths) are refused
    uint256 internal constant MAX_AGE_E6 = 1e6;

    /// @notice The vault has no fresh oracle price
    error AlignPool_StaleOracle();
    /// @notice The sender holds nothing to sell in the direction the pool needs
    error AlignPool_NothingToSell();

    /// @notice The PoolManager of an ALIGNER override is not the deployment's
    error AlignPool_WrongManager(address aligner, address manager);

    /// @notice Reads the deployment, then aligns the pool paying from the broadcaster
    /// @dev The broadcaster is read with vm.readCallers() after vm.startBroadcast(): in a broadcast the calls the script
    ///      makes are sent from that address, not from this contract, so it is the one whose balances count. It is the
    ///      --sender (dry run) or the --account/--private-key signer (broadcast)
    /// @return _swapped Whether a swap ran
    function run() external returns (bool _swapped) {
        string memory _dep = vm.readFile(vm.envOr("DEPLOYMENT_FILE", string("deployments/unichain-sepolia.json")));
        IPoolManager _manager = IPoolManager(vm.parseJsonAddress(_dep, ".poolManager"));
        IPoolsmithVault _vault = IPoolsmithVault(vm.parseJsonAddress(_dep, ".vault"));

        vm.startBroadcast();
        (, address _sender,) = vm.readCallers();
        (, bool _zeroForOne) = gap(_manager, _vault);
        uint256 _balance = _zeroForOne ? _sender.balance : IERC20(vm.parseJsonAddress(_dep, ".usdc")).balanceOf(_sender);
        if (_zeroForOne) _balance = _balance > GAS_RESERVE ? _balance - GAS_RESERVE : 0;
        uint256 _maxIn = vm.envOr("MAX_IN", _balance);

        PoolAligner _aligner = PoolAligner(payable(vm.envOr("ALIGNER", address(0))));
        if (address(_aligner) == address(0)) _aligner = new PoolAligner(_manager);
        _swapped = align(_manager, _vault, _aligner, _sender, _maxIn);
        vm.stopBroadcast();
    }

    /// @notice Runs the swap from the caller's context: inside a broadcast the aligner is called by the broadcaster,
    ///         and a test pranks the payer for the same effect
    /// @param _manager The PoolManager
    /// @param _vault The vault, which names the pool and prices the oracle
    /// @param _aligner The helper that runs the swap
    /// @param _payer The address that pays the input and receives the output: the broadcaster, never this contract
    /// @param _maxIn Most input to spend
    /// @return _swapped Whether a swap ran (false when the pool was already within tolerance)
    function align(IPoolManager _manager, IPoolsmithVault _vault, PoolAligner _aligner, address _payer, uint256 _maxIn)
        public
        returns (bool _swapped)
    {
        if (address(_aligner.POOL_MANAGER()) != address(_manager)) {
            revert AlignPool_WrongManager(address(_aligner), address(_manager));
        }
        PoolKey memory _key = _vault.poolKey();
        (uint256 _priceX96, uint256 _age) = _vault.oraclePrice();
        if (_priceX96 == 0 || _age > MAX_AGE_E6) revert AlignPool_StaleOracle();
        (uint160 _poolSqrt,,,) = _manager.getSlot0(_key.toId());
        uint160 _target = sqrtPriceFromX96(_priceX96);

        _log("Pool price before", _poolSqrt);
        _log("Oracle price      ", _target);

        (uint256 _gapE6, bool _zeroForOne) = gap(_manager, _vault);
        console.log("Gap vs oracle (millionths)", _gapE6);
        if (_gapE6 <= TOLERANCE_E6) {
            console.log("Pool is within 0.1% of the oracle, nothing to do");
            return false;
        }

        // Selling ETH lowers the price, selling USDC raises it; both stop at the oracle price.
        address _usdc = Currency.unwrap(_key.currency1);
        // Selling ETH keeps GAS_RESERVE back so the payer can still pay for the transaction, even with an explicit MAX_IN.
        uint256 _have = _zeroForOne
            ? (_payer.balance > GAS_RESERVE ? _payer.balance - GAS_RESERVE : 0)
            : IERC20(_usdc).balanceOf(_payer);
        if (_maxIn == 0 || _maxIn > _have) _maxIn = _have;
        if (_maxIn == 0) revert AlignPool_NothingToSell();
        if (!_zeroForOne) IERC20(_usdc).approve(address(_aligner), _maxIn);

        // Strategies that are due ride along in the same swap: once it has put the price back on the oracle the pool
        // re-centres them and pays for the gas in the output. The explicit gas limit covers the autopilot, which an
        // estimate on a pool with nothing due would not.
        uint256[] memory _due = dueStrategies(_vault);
        uint256 _in;
        uint256 _out;
        if (_due.length == 0) {
            (_in, _out) = _aligner.align{value: _zeroForOne ? _maxIn : 0}(_key, _zeroForOne, _maxIn, _target);
        } else {
            console.log("Strategies offered to the pool's autopilot", _due.length);
            (_in, _out) = _aligner.alignAndRebalance{
                value: _zeroForOne ? _maxIn : 0, gas: AutopilotLib.gasFor(_due.length)
            }(
                _key, _zeroForOne, _maxIn, _target, _due
            );
        }
        _swapped = true;
        // The allowance is spent in part at most; none is left standing.
        if (!_zeroForOne) IERC20(_usdc).approve(address(_aligner), 0);

        (_poolSqrt,,,) = _manager.getSlot0(_key.toId());
        console.log(_zeroForOne ? "Sold ETH (wei)" : "Sold USDC (6 decimals)", _in);
        console.log(_zeroForOne ? "Got USDC (6 decimals)" : "Got ETH (wei)", _out);
        _log("Pool price after ", _poolSqrt);
        console.log("Gap after (millionths)", _gapOf(_poolSqrt, _target));
    }

    /// @notice The first strategies the vault says are due (drift, cooldown and daily limit), at most as many as one
    ///         swap can carry
    /// @param _vault The vault
    /// @return _ids Strategy ids, oldest first
    function dueStrategies(IPoolsmithVault _vault) public view returns (uint256[] memory _ids) {
        uint256 _count = _vault.strategyCount();
        uint256[] memory _found = new uint256[](AutopilotLib.MAX_CANDIDATES);
        uint256 _n;
        for (uint256 _id = 1; _id <= _count && _n < AutopilotLib.MAX_CANDIDATES; _id++) {
            if (_vault.isDue(_id)) _found[_n++] = _id;
        }
        _ids = new uint256[](_n);
        for (uint256 _i; _i < _n; _i++) {
            _ids[_i] = _found[_i];
        }
    }

    /// @notice How far the pool is from the oracle, and which way the swap must go to close it
    /// @param _manager The PoolManager
    /// @param _vault The vault, which names the pool and prices the oracle
    /// @return _gapE6 Distance as millionths of the oracle price
    /// @return _zeroForOne True when the pool is above the oracle, so ETH must be sold into it
    function gap(IPoolManager _manager, IPoolsmithVault _vault) public view returns (uint256 _gapE6, bool _zeroForOne) {
        PoolKey memory _key = _vault.poolKey();
        (uint256 _priceX96,) = _vault.oraclePrice();
        (uint160 _poolSqrt,,,) = _manager.getSlot0(_key.toId());
        uint160 _target = sqrtPriceFromX96(_priceX96);
        _zeroForOne = _poolSqrt > _target;
        _gapE6 = _gapOf(_poolSqrt, _target);
    }

    /// @notice A sqrt price (Q64.96) from a price (Q64.96) of USDC raw units per wei, clamped to the legal range
    function sqrtPriceFromX96(uint256 _priceX96) public pure returns (uint160 _sqrtPriceX96) {
        uint256 _root = FixedPointMathLib.sqrt(FullMath.mulDiv(_priceX96, FixedPoint96.Q96, 1));
        if (_root < TickMath.MIN_SQRT_PRICE) _root = TickMath.MIN_SQRT_PRICE + 1;
        if (_root >= TickMath.MAX_SQRT_PRICE) _root = TickMath.MAX_SQRT_PRICE - 1;
        _sqrtPriceX96 = uint160(_root);
    }

    /// @notice Price gap in millionths of the target, measured on prices (the squares of the sqrt prices)
    function _gapOf(uint160 _poolSqrt, uint160 _targetSqrt) internal pure returns (uint256) {
        uint256 _pool = FullMath.mulDiv(_poolSqrt, _poolSqrt, FixedPoint96.Q96);
        uint256 _target = FullMath.mulDiv(_targetSqrt, _targetSqrt, FixedPoint96.Q96);
        uint256 _diff = _pool > _target ? _pool - _target : _target - _pool;
        return FullMath.mulDiv(_diff, ONE_E6, _target);
    }

    /// @notice Logs a sqrt price as dollars per ETH to the cent
    function _log(string memory _label, uint160 _sqrtPriceX96) internal pure {
        uint256 _priceX96 = FullMath.mulDiv(_sqrtPriceX96, _sqrtPriceX96, FixedPoint96.Q96);
        // USDC raw per wei -> cents per ETH: x 1e18 (wei) / 1e6 (decimals) x 100.
        uint256 _cents = FullMath.mulDiv(_priceX96, 1e14, FixedPoint96.Q96);
        console.log(_label, string.concat("$", vm.toString(_cents / 100), ".", _two(_cents % 100)));
    }

    /// @notice Zero-pads a number below 100 to two digits (cents)
    function _two(uint256 _n) internal pure returns (string memory) {
        return _n < 10 ? string.concat("0", vm.toString(_n)) : vm.toString(_n);
    }
}
