// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {TransientStateLibrary} from "@uniswap/v4-core/src/libraries/TransientStateLibrary.sol";
import {SafeCast} from "@uniswap/v4-core/src/libraries/SafeCast.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {FixedPointMathLib} from "solady/utils/FixedPointMathLib.sol";

import {IPoolsmithHook} from "../interfaces/IPoolsmithHook.sol";
import {IPoolsmithVault} from "../interfaces/IPoolsmithVault.sol";
import {IPoolsmithZapCallback} from "../interfaces/IPoolsmithZapCallback.sol";
import {IPoolsmithZapper} from "../interfaces/IPoolsmithZapper.sol";

/// @title PoolsmithZapper
/// @notice Single-token deposits and withdrawals for Poolsmith strategies. See IPoolsmithZapper
/// @dev Both swap legs run in one PoolManager unlock: the Poolsmith leg on Poolsmith's pool and the outside leg on a
///      pinned plain ETH/USDC v4 pool, so the path is fixed and never routes back through Poolsmith. The Poolsmith leg
///      goes first and stops at the no-arbitrage band edge; whatever it leaves unswapped goes through the outside pool
contract PoolsmithZapper is IPoolsmithZapper, IPoolsmithZapCallback, IUnlockCallback {
    using SafeERC20 for IERC20;
    using TransientStateLibrary for IPoolManager;
    using SafeCast for uint256;
    using StateLibrary for IPoolManager;
    using PoolIdLibrary for PoolKey;

    /// @notice 100% in millionths
    uint256 internal constant _ONE_E6 = 1e6;

    /// @inheritdoc IPoolsmithZapper
    IPoolsmithVault public immutable VAULT;
    /// @notice The PoolManager
    IPoolManager internal immutable _POOL_MANAGER;
    /// @notice Poolsmith's hook, for the current fees
    IPoolsmithHook internal immutable _HOOK;
    /// @notice USDC
    address internal immutable _USDC;

    /// @notice The pinned outside pool
    PoolKey internal _outsideKey;

    /// @notice Deploys a zapper bound to one vault and one outside pool
    /// @param _vault The Poolsmith vault
    /// @param _outside A plain ETH/USDC v4 pool other than Poolsmith's
    constructor(IPoolsmithVault _vault, PoolKey memory _outside) {
        VAULT = _vault;
        _POOL_MANAGER = _vault.POOL_MANAGER();
        _HOOK = _vault.HOOK();
        _USDC = _vault.USDC();
        if (
            Currency.unwrap(_outside.currency0) != address(0) || Currency.unwrap(_outside.currency1) != _USDC
                || address(_outside.hooks) != address(0)
        ) revert PoolsmithZapper_InvalidOutsidePool();
        _outsideKey = _outside;
    }

    /// @notice Accepts ETH only from the PoolManager (swap output, payouts) and the vault (deposit refunds)
    receive() external payable {
        if (msg.sender != address(_POOL_MANAGER) && msg.sender != address(VAULT)) {
            revert PoolsmithZapper_Unauthorized();
        }
    }

    /// @inheritdoc IPoolsmithZapper
    function outsideKey() external view returns (PoolKey memory _key) {
        _key = _outsideKey;
    }

    /// @inheritdoc IPoolsmithZapper
    function zapDeposit(
        IPoolsmithVault.DepositAuthorization calldata _auth,
        bytes calldata _signature,
        uint256 _amountIn,
        Route calldata _route
    ) external payable {
        _zapDeposit(_auth, _signature, _amountIn, _route);
    }

    /// @inheritdoc IPoolsmithZapper
    function zapDepositWithPermit(
        IPoolsmithVault.DepositAuthorization calldata _auth,
        bytes calldata _signature,
        uint256 _amountIn,
        Route calldata _route,
        Permit calldata _permit
    ) external {
        if (_auth.inputToken != _USDC) revert PoolsmithZapper_InvalidInput();
        _usePermit(_permit);
        _zapDeposit(_auth, _signature, _amountIn, _route);
    }

    /// @inheritdoc IPoolsmithZapper
    function zapWithdraw(
        IPoolsmithVault.WithdrawAuthorization calldata _auth,
        bytes calldata _signature,
        Route calldata _route
    ) external {
        VAULT.withdrawFor(_auth, msg.sender, _signature, abi.encode(_auth.strategyId, msg.sender, _route));
    }

    /// @inheritdoc IPoolsmithZapCallback
    function onPoolsmithWithdraw(
        uint256 _amount0,
        uint256 _amount1,
        address _outputToken,
        address _recipient,
        bytes calldata _zapData
    ) external {
        if (msg.sender != address(VAULT)) revert PoolsmithZapper_Unauthorized();
        (uint256 _strategyId, address _account, Route memory _route) = abi.decode(_zapData, (uint256, address, Route));

        // Sell whichever token is not the output: ETH when USDC is wanted, USDC when ETH is wanted.
        bool _sellEth = _outputToken == _USDC;
        if (!_sellEth && _outputToken != address(0)) revert PoolsmithZapper_InvalidInput();
        uint256 _toSell = _sellEth ? _amount0 : _amount1;
        uint256 _inPool = _route.inPoolAmount < _toSell ? _route.inPoolAmount : _toSell;
        (uint256 _inPoolUsed, uint256 _outsideUsed) =
            _swapLegs(_sellEth, _inPool, _route.inPoolLimit, _toSell - _inPool, _route.outsideLimit);

        // Everything goes to the recipient, including any input a price limit left unswapped.
        _sweep(_recipient);
        emit Zapped(_strategyId, _account, false, _sellEth, _inPoolUsed, _outsideUsed);
    }

    /// @inheritdoc IPoolsmithZapper
    function swapExactIn(address _tokenIn, uint256 _amountIn, uint256 _minOut)
        external
        payable
        returns (uint256 _amountOut)
    {
        _amountOut = _swapExactIn(_tokenIn, _amountIn, _minOut);
    }

    /// @inheritdoc IPoolsmithZapper
    function swapExactInWithPermit(uint256 _amountIn, uint256 _minOut, Permit calldata _permit)
        external
        returns (uint256 _amountOut)
    {
        _usePermit(_permit);
        _amountOut = _swapExactIn(_USDC, _amountIn, _minOut);
    }

    /// @inheritdoc IUnlockCallback
    function unlockCallback(bytes calldata _data) external returns (bytes memory) {
        if (msg.sender != address(_POOL_MANAGER)) revert PoolsmithZapper_Unauthorized();
        (bool _zeroForOne, uint256 _inPool, uint160 _inPoolLimit, uint256 _outside, uint160 _outsideLimit) =
            abi.decode(_data, (bool, uint256, uint160, uint256, uint160));

        uint256 _inPoolUsed;
        uint256 _outsideUsed;
        if (_inPool != 0) {
            _inPoolUsed = _swap(_HOOK.poolKey(), _zeroForOne, _inPool, _inPoolLimit);
            // The band edge moves with the hook's fee, so the Poolsmith leg may stop short of its amount: the rest goes
            // outside rather than staying unswapped.
            _outside += _inPool - _inPoolUsed;
        }
        if (_outside != 0) _outsideUsed = _swap(_outsideKey, _zeroForOne, _outside, _outsideLimit);

        _settle(Currency.wrap(address(0)));
        _settle(Currency.wrap(_USDC));
        return abi.encode(_inPoolUsed, _outsideUsed);
    }

    /*//////////////////////////////////////////////////////////////
                               INTERNALS
    //////////////////////////////////////////////////////////////*/

    /// @notice Takes the caller's USDC, swaps part along the route and deposits both tokens for the caller
    function _zapDeposit(
        IPoolsmithVault.DepositAuthorization calldata _auth,
        bytes calldata _signature,
        uint256 _amountIn,
        Route calldata _route
    ) internal {
        bool _ethIn = _auth.inputToken == address(0);
        if (
            (!_ethIn && _auth.inputToken != _USDC) || _amountIn > _auth.maxSpend
                || _route.inPoolAmount + _route.outsideAmount > _amountIn
                || (_ethIn ? msg.value != _amountIn : msg.value != 0)
        ) revert PoolsmithZapper_InvalidInput();
        if (!_ethIn) IERC20(_USDC).safeTransferFrom(msg.sender, address(this), _amountIn);

        (uint256 _inPoolUsed, uint256 _outsideUsed) =
            _swapLegs(_ethIn, _route.inPoolAmount, _route.inPoolLimit, _route.outsideAmount, _route.outsideLimit);

        uint256 _usdcHeld = IERC20(_USDC).balanceOf(address(this));
        IERC20(_USDC).forceApprove(address(VAULT), _usdcHeld);
        VAULT.depositFor{value: address(this).balance}(_auth, msg.sender, _signature, _usdcHeld);
        IERC20(_USDC).forceApprove(address(VAULT), 0);

        _sweep(msg.sender);
        emit Zapped(_auth.strategyId, msg.sender, true, _ethIn, _inPoolUsed, _outsideUsed);
    }

    /// @notice The swap behind swapExactIn and swapExactInWithPermit
    function _swapExactIn(address _tokenIn, uint256 _amountIn, uint256 _minOut) internal returns (uint256 _amountOut) {
        bool _ethIn = _tokenIn == address(0);
        if (_amountIn == 0 || (!_ethIn && _tokenIn != _USDC) || (_ethIn ? msg.value != _amountIn : msg.value != 0)) {
            revert PoolsmithZapper_InvalidInput();
        }
        // The zapper holds nothing between calls, so what it holds of the output token before the swap is not the
        // caller's; for an ETH output msg.value is zero, so the balance is unaffected by this call's value.
        uint256 _outBefore = _ethIn ? IERC20(_USDC).balanceOf(address(this)) : address(this).balance;
        if (!_ethIn) IERC20(_USDC).safeTransferFrom(msg.sender, address(this), _amountIn);

        (, uint256 _used) = _swapLegs(_ethIn, 0, 0, _amountIn, 0);

        uint256 _outAfter = _ethIn ? IERC20(_USDC).balanceOf(address(this)) : address(this).balance;
        _amountOut = _outAfter - _outBefore;
        if (_amountOut < _minOut) revert PoolsmithZapper_InsufficientOutput(_amountOut, _minOut);

        _sweep(msg.sender);
        emit Swapped(msg.sender, _ethIn, _used, _amountOut);
    }

    /// @notice Runs the caller's EIP-2612 permit for this zapper. A failure is swallowed on purpose: anyone can replay
    ///         a permit from the mempool, which would use up its nonce and make a plain call revert, so a permit that
    ///         no longer applies is not an error here. If the allowance is truly missing, the transfer that follows
    ///         reverts on its own
    function _usePermit(Permit calldata _permit) internal {
        try IERC20Permit(_USDC)
            .permit(msg.sender, address(this), _permit.value, _permit.deadline, _permit.v, _permit.r, _permit.s) {}
            catch {}
    }

    /// @notice Runs both legs in one unlock after checking the Poolsmith leg's limit against the band
    /// @return _inPoolUsed Input actually swapped through the Poolsmith pool
    /// @return _outsideUsed Input actually swapped through the outside pool
    function _swapLegs(bool _zeroForOne, uint256 _inPool, uint160 _inPoolLimit, uint256 _outside, uint160 _outsideLimit)
        internal
        returns (uint256 _inPoolUsed, uint256 _outsideUsed)
    {
        if (_inPool != 0) _inPoolLimit = _bandLimit(_zeroForOne, _inPoolLimit);
        if (_inPool + _outside == 0) return (0, 0);
        bytes memory _used =
            _POOL_MANAGER.unlock(abi.encode(_zeroForOne, _inPool, _inPoolLimit, _outside, _outsideLimit));
        (_inPoolUsed, _outsideUsed) = abi.decode(_used, (uint256, uint256));
    }

    /// @notice The Poolsmith leg may not push the pool beyond the no-arbitrage band edge on its side, which keeps it
    ///         from following an outside price the oracle disagrees with and leaves the pool where poke accepts it. A
    ///         limit beyond the edge (or none) is moved to the edge
    /// @dev Selling ETH lowers the price: the edge is (1 - f_buy) Q. Buying ETH raises it: Q / (1 - f_sell). Uses the
    ///      hook's current fees, which change from block to block, so a limit that was inside the band when signed can
    ///      be outside it when included; clamping keeps such a transaction from failing for that alone. The edge is
    ///      rounded toward the oracle price
    function _bandLimit(bool _zeroForOne, uint160 _limit) internal view returns (uint160 _clamped) {
        (uint256 _priceX96, uint256 _age) = VAULT.oraclePrice();
        if (_priceX96 == 0 || _age > _ONE_E6) revert PoolsmithZapper_LimitOutsideBand();
        (uint24 _feeSell, uint24 _feeBuy) = _HOOK.getFee();
        if (_zeroForOne) {
            uint256 _edgeX96 = FullMath.mulDiv(_priceX96, _ONE_E6 - _feeBuy, _ONE_E6);
            uint160 _edge = uint160(FixedPointMathLib.sqrt(_edgeX96 << 96)) + 1;
            _clamped = _limit > _edge ? _limit : _edge;
        } else {
            uint256 _edgeX96 = FullMath.mulDiv(_priceX96, _ONE_E6, _ONE_E6 - _feeSell);
            uint160 _edge = uint160(FixedPointMathLib.sqrt(_edgeX96 << 96));
            _clamped = _limit != 0 && _limit < _edge ? _limit : _edge;
        }
    }

    /// @notice One exact-input swap; skipped when the pool already sits at or beyond its limit, leaving that input
    ///         unswapped for the sweep to return
    /// @return _used Input actually swapped
    function _swap(PoolKey memory _key, bool _zeroForOne, uint256 _amountIn, uint160 _limit)
        internal
        returns (uint256 _used)
    {
        if (_limit == 0) _limit = _zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        (uint160 _sqrtPriceX96,,,) = _POOL_MANAGER.getSlot0(_key.toId());
        if (_zeroForOne ? _sqrtPriceX96 <= _limit : _sqrtPriceX96 >= _limit) return 0;
        // Empty hookData on purpose: a zap never offers strategies to the pool's autopilot, so what it pays stays
        // predictable and nothing is re-centred in the middle of a deposit or withdrawal.
        BalanceDelta _delta = _POOL_MANAGER.swap(
            _key,
            SwapParams({zeroForOne: _zeroForOne, amountSpecified: -_amountIn.toInt256(), sqrtPriceLimitX96: _limit}),
            ""
        );
        int128 _in = _zeroForOne ? _delta.amount0() : _delta.amount1();
        _used = uint256(int256(-_in));
    }

    /// @notice Pays what the zapper owes in a currency and takes what it is owed
    function _settle(Currency _currency) internal {
        int256 _delta = _POOL_MANAGER.currencyDelta(address(this), _currency);
        if (_delta < 0) {
            uint256 _owed = uint256(-_delta);
            if (_currency.isAddressZero()) {
                _POOL_MANAGER.settle{value: _owed}();
            } else {
                _POOL_MANAGER.sync(_currency);
                IERC20(Currency.unwrap(_currency)).safeTransfer(address(_POOL_MANAGER), _owed);
                _POOL_MANAGER.settle();
            }
        } else if (_delta > 0) {
            _POOL_MANAGER.take(_currency, address(this), uint256(_delta));
        }
    }

    /// @notice Sends everything the zapper holds to `_to`
    function _sweep(address _to) internal {
        uint256 _usdcHeld = IERC20(_USDC).balanceOf(address(this));
        if (_usdcHeld != 0) IERC20(_USDC).safeTransfer(_to, _usdcHeld);
        uint256 _ethHeld = address(this).balance;
        if (_ethHeld != 0) {
            (bool _ok,) = _to.call{value: _ethHeld}("");
            if (!_ok) revert PoolsmithZapper_EthTransferFailed();
        }
    }
}
