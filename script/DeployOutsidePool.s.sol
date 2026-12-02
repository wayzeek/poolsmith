// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {SqrtPriceMath} from "@uniswap/v4-core/src/libraries/SqrtPriceMath.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {LiquidityAmounts} from "@uniswap/v4-periphery/src/libraries/LiquidityAmounts.sol";
import {FixedPointMathLib} from "solady/utils/FixedPointMathLib.sol";

import {PoolsmithZapper} from "../src/contracts/PoolsmithZapper.sol";
import {IPoolsmithVault} from "../src/interfaces/IPoolsmithVault.sol";
import {OutsideLiquidityProvider} from "./OutsideLiquidityProvider.sol";

/// @title DeployOutsidePool
/// @notice Creates Poolsmith's own plain ETH/USDC pool (no hook) at the vault's oracle price (Chainlink ETH/USD over
///         USDC/USD), seeds it with wide liquidity, and deploys a zapper pinned to it. The old zapper stays where it is,
///         unused: signed authorisations name one zapper, and the vault does not depend on any
/// @dev Dry run: forge script script/DeployOutsidePool.s.sol --rpc-url unichain_sepolia --sender <address>
///      Broadcast: the same with --account <keystore> --broadcast. Only a broadcast rewrites the deployment file.
///      Settings, all optional: SEED_USDC (raw units, default 20 USDC), RANGE_TICKS (liquidity spans this many ticks
///      either side of the price, default 2000 or about 22%), OUTSIDE_FEE (default 450 = 0.045%) and OUTSIDE_SPACING
///      (default 10), DEPLOYMENT_FILE (default deployments/unichain-sepolia.json)
contract DeployOutsidePool is Script {
    using StateLibrary for IPoolManager;
    using PoolIdLibrary for PoolKey;

    /// @notice 0.045%: close to Poolsmith's own resting spread, so the outside leg does not undercut or overcharge it.
    ///         500/10 is taken on Unichain Sepolia by a pool priced at $4,004 per ETH, and a pool id is unique per
    ///         manager, so ours needs a key of its own
    uint24 internal constant DEFAULT_FEE = 450;
    int24 internal constant DEFAULT_SPACING = 10;
    /// @notice One Circle faucet claim: the deployer holds about 5 USDC, so after a claim it has about 25, and 20 of
    ///         them go to the pool
    uint256 internal constant DEFAULT_SEED_USDC = 20e6;
    /// @notice ln(1.22) / ln(1.0001): the price may move 22% either way before the pool runs out of liquidity, which
    ///         the 24 h feed heartbeat and a testnet's calm make unlikely within the demo
    int24 internal constant DEFAULT_RANGE_TICKS = 2000;
    /// @notice ETH the deployer keeps for gas
    uint256 internal constant GAS_RESERVE = 0.05 ether;
    /// @notice An existing pool of this key is reused only when its price is within 0.5% of the oracle's, the most the
    ///         feed may lag the market
    uint256 internal constant REUSE_TOLERANCE_E6 = 5_000;
    uint256 internal constant ONE_E6 = 1e6;
    /// @notice Oracle readings older than this (one heartbeat, in millionths) are refused
    uint256 internal constant MAX_AGE_E6 = 1e6;

    /// @notice What the script will create
    /// @param key The pool
    /// @param exists Whether the pool was already initialised
    /// @param sqrtPriceX96 The pool's price: the oracle's for a new pool, its own for an existing one
    /// @param tickLower Lower end of the position
    /// @param tickUpper Upper end of the position
    /// @param liquidity Liquidity to add
    /// @param amount0 ETH the position takes (rounded up)
    /// @param amount1 USDC the position takes (rounded up)
    struct Plan {
        PoolKey key;
        bool exists;
        uint160 sqrtPriceX96;
        int24 tickLower;
        int24 tickUpper;
        uint128 liquidity;
        uint256 amount0;
        uint256 amount1;
    }

    /// @notice The pool exists at a price that is not the oracle's, so seeding it would hand the gap to arbitrageurs
    error DeployOutsidePool_ExistingPoolMispriced(uint160 poolSqrtPriceX96, uint160 oracleSqrtPriceX96);
    /// @notice The vault has no fresh oracle price
    error DeployOutsidePool_StaleOracle();
    /// @notice The deployer cannot cover the seed
    error DeployOutsidePool_InsufficientBalance(uint256 haveEth, uint256 needEth, uint256 haveUsdc, uint256 needUsdc);
    /// @notice The seed is too small to hold any liquidity
    error DeployOutsidePool_NoLiquidity();

    /// @notice Lets a test use this contract as the broadcaster, which receives the provider's ETH refund
    receive() external payable {}

    function run() external returns (OutsideLiquidityProvider _provider, PoolsmithZapper _zapper) {
        string memory _file = vm.envOr("DEPLOYMENT_FILE", string("deployments/unichain-sepolia.json"));
        string memory _dep = vm.readFile(_file);
        IPoolManager _manager = IPoolManager(vm.parseJsonAddress(_dep, ".poolManager"));
        IPoolsmithVault _vault = IPoolsmithVault(vm.parseJsonAddress(_dep, ".vault"));
        address _usdc = vm.parseJsonAddress(_dep, ".usdc");

        (uint256 _priceX96, uint256 _age) = _vault.oraclePrice();
        if (_priceX96 == 0 || _age > MAX_AGE_E6) revert DeployOutsidePool_StaleOracle();
        Plan memory _plan = plan(
            _manager,
            _usdc,
            sqrtPriceFromX96(_priceX96),
            uint24(vm.envOr("OUTSIDE_FEE", uint256(DEFAULT_FEE))),
            int24(int256(vm.envOr("OUTSIDE_SPACING", uint256(uint24(DEFAULT_SPACING))))),
            int24(int256(vm.envOr("RANGE_TICKS", uint256(uint24(DEFAULT_RANGE_TICKS))))),
            vm.envOr("SEED_USDC", DEFAULT_SEED_USDC)
        );

        vm.startBroadcast();
        address _deployer = msg.sender;
        uint256 _haveUsdc = IERC20(_usdc).balanceOf(_deployer);
        if (_deployer.balance < _plan.amount0 + GAS_RESERVE || _haveUsdc < _plan.amount1) {
            revert DeployOutsidePool_InsufficientBalance(
                _deployer.balance, _plan.amount0 + GAS_RESERVE, _haveUsdc, _plan.amount1
            );
        }
        (_provider, _zapper) = seedAndDeploy(_manager, _vault, _usdc, _plan);
        vm.stopBroadcast();

        // Only a real broadcast records addresses, so a dry run never overwrites the live deployment's file. The other
        // addresses are carried over unchanged.
        string memory _o = "deployments";
        vm.serializeUint(_o, "chainId", vm.parseJsonUint(_dep, ".chainId"));
        vm.serializeAddress(_o, "poolManager", address(_manager));
        vm.serializeAddress(_o, "usdc", _usdc);
        vm.serializeAddress(_o, "ethUsdFeed", vm.parseJsonAddress(_dep, ".ethUsdFeed"));
        vm.serializeAddress(_o, "usdcUsdFeed", vm.parseJsonAddress(_dep, ".usdcUsdFeed"));
        vm.serializeAddress(_o, "hook", vm.parseJsonAddress(_dep, ".hook"));
        vm.serializeAddress(_o, "poolAligner", vm.parseJsonAddress(_dep, ".poolAligner"));
        vm.serializeAddress(_o, "zapper", address(_zapper));
        string memory _out = vm.serializeAddress(_o, "vault", address(_vault));
        if (vm.isContext(VmSafe.ForgeContext.ScriptBroadcast)) vm.writeJson(_out, _file);

        console.log("Outside pool fee, spacing", _plan.key.fee, uint256(uint24(_plan.key.tickSpacing)));
        console.log("Ticks", vm.toString(int256(_plan.tickLower)), vm.toString(int256(_plan.tickUpper)));
        console.log("ETH in (wei)", _plan.amount0);
        console.log("USDC in (6 decimals)", _plan.amount1);
        console.log("LiquidityProvider", address(_provider));
        console.log("PoolsmithZapper  ", address(_zapper));
    }

    /// @notice Initialises the pool when new, adds the position, deploys the zapper, and checks the result. Sends from
    ///         whoever calls it, so the script calls it inside its broadcast and a test calls it directly
    function seedAndDeploy(IPoolManager _manager, IPoolsmithVault _vault, address _usdc, Plan memory _plan)
        public
        returns (OutsideLiquidityProvider _provider, PoolsmithZapper _zapper)
    {
        if (!_plan.exists) _manager.initialize(_plan.key, _plan.sqrtPriceX96);
        _provider = new OutsideLiquidityProvider(_manager);
        // The approval covers the position's rounded-up USDC and nothing more.
        IERC20(_usdc).approve(address(_provider), _plan.amount1);
        // A tenth of a percent extra ETH covers rounding if the pool moved since the plan; the provider refunds the rest.
        _provider.modify{value: _plan.amount0 + _plan.amount0 / 1000 + 1}(
            _plan.key,
            ModifyLiquidityParams({
                tickLower: _plan.tickLower,
                tickUpper: _plan.tickUpper,
                liquidityDelta: int256(uint256(_plan.liquidity)),
                salt: 0
            })
        );
        _zapper = new PoolsmithZapper(_vault, _plan.key);
    }

    /// @notice Works out the pool, its price, its range and the amounts, without sending anything
    /// @param _manager The PoolManager
    /// @param _usdc USDC
    /// @param _oracleSqrtPriceX96 The oracle price as a sqrt price
    /// @param _fee Pool fee in millionths
    /// @param _spacing Tick spacing
    /// @param _rangeTicks Ticks either side of the price the position spans
    /// @param _seedUsdc USDC to seed the position with (raw units)
    function plan(
        IPoolManager _manager,
        address _usdc,
        uint160 _oracleSqrtPriceX96,
        uint24 _fee,
        int24 _spacing,
        int24 _rangeTicks,
        uint256 _seedUsdc
    ) public view returns (Plan memory _p) {
        _p.key = PoolKey({
            currency0: Currency.wrap(address(0)),
            currency1: Currency.wrap(_usdc),
            fee: _fee,
            tickSpacing: _spacing,
            hooks: IHooks(address(0))
        });
        (uint160 _current,,,) = _manager.getSlot0(_p.key.toId());
        _p.exists = _current != 0;
        if (_p.exists) {
            uint256 _gap =
                _current > _oracleSqrtPriceX96 ? _current - _oracleSqrtPriceX96 : _oracleSqrtPriceX96 - _current;
            // A price gap of g is a sqrt gap of about g / 2.
            if (_gap * ONE_E6 > uint256(_oracleSqrtPriceX96) * REUSE_TOLERANCE_E6 / 2) {
                revert DeployOutsidePool_ExistingPoolMispriced(_current, _oracleSqrtPriceX96);
            }
            _p.sqrtPriceX96 = _current;
        } else {
            _p.sqrtPriceX96 = _oracleSqrtPriceX96;
        }

        int24 _tick = TickMath.getTickAtSqrtPrice(_p.sqrtPriceX96);
        int24 _minUsable = (TickMath.MIN_TICK / _spacing) * _spacing;
        int24 _maxUsable = (TickMath.MAX_TICK / _spacing) * _spacing;
        _p.tickLower = _max(_floorToSpacing(_tick - _rangeTicks, _spacing), _minUsable);
        _p.tickUpper = _min(_floorToSpacing(_tick + _rangeTicks, _spacing) + _spacing, _maxUsable);

        uint160 _sqrtA = TickMath.getSqrtPriceAtTick(_p.tickLower);
        uint160 _sqrtB = TickMath.getSqrtPriceAtTick(_p.tickUpper);
        // USDC is the scarcer side, so it sets the size and the ETH follows from the price.
        _p.liquidity = LiquidityAmounts.getLiquidityForAmount1(_sqrtA, _p.sqrtPriceX96, _seedUsdc);
        if (_p.liquidity == 0) revert DeployOutsidePool_NoLiquidity();
        _p.amount0 = SqrtPriceMath.getAmount0Delta(_p.sqrtPriceX96, _sqrtB, _p.liquidity, true);
        _p.amount1 = SqrtPriceMath.getAmount1Delta(_sqrtA, _p.sqrtPriceX96, _p.liquidity, true);
    }

    /// @notice A sqrt price (Q64.96) from a price (Q64.96) of USDC raw units per wei
    function sqrtPriceFromX96(uint256 _priceX96) public pure returns (uint160) {
        return uint160(FixedPointMathLib.sqrt(_priceX96 << 96));
    }

    function _floorToSpacing(int24 _tick, int24 _spacing) internal pure returns (int24 _r) {
        _r = (_tick / _spacing) * _spacing;
        if (_tick < 0 && _r != _tick) _r -= _spacing;
    }

    function _min(int24 _a, int24 _b) internal pure returns (int24) {
        return _a < _b ? _a : _b;
    }

    function _max(int24 _a, int24 _b) internal pure returns (int24) {
        return _a > _b ? _a : _b;
    }
}
