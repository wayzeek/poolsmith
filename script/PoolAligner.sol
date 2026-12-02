// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {SafeCast} from "@uniswap/v4-core/src/libraries/SafeCast.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";

import {AutopilotLib} from "../src/libraries/AutopilotLib.sol";

/// @title PoolAligner
/// @notice Swaps against a pool until its price reaches a target, so a testnet pool that no arbitrageur watches can be
///         pulled back to the oracle. The swap is exact-input, capped by the caller's maximum, and stops at the target
///         price, so it never overshoots
/// @dev Stateless and open: every call pays from, and pays out to, its own caller, so nobody can spend anyone else's
///      funds. Holds nothing between calls. `alignAndRebalance` also offers strategies to the pool's autopilot in the
///      swap, so one transaction fixes the price and re-centres the strategies that are due; the reward the pool pays
///      for that comes back in the swap's output
contract PoolAligner is IUnlockCallback {
    using SafeERC20 for IERC20;
    using SafeCast for uint256;

    /// @notice The PoolManager
    IPoolManager public immutable POOL_MANAGER;

    /// @notice The caller is not the PoolManager
    error PoolAligner_NotPoolManager();
    /// @notice A native ETH transfer failed
    error PoolAligner_EthTransferFailed();
    /// @notice More strategies were offered than one swap can carry
    error PoolAligner_TooManyStrategies();

    /// @notice What the unlock callback needs to run the swap
    /// @param payer Who pays the input and receives the output and any refund
    /// @param key The pool
    /// @param zeroForOne Whether the swap sells currency0 (ETH) for currency1 (USDC)
    /// @param maxIn Most input to spend
    /// @param sqrtPriceLimitX96 Price the swap stops at
    /// @param hookData The swap's hookData: nothing, or the strategy ids the pool's autopilot may re-centre
    struct Request {
        address payer;
        PoolKey key;
        bool zeroForOne;
        uint256 maxIn;
        uint160 sqrtPriceLimitX96;
        bytes hookData;
    }

    /// @param _poolManager The PoolManager whose pools this helper swaps in
    constructor(IPoolManager _poolManager) {
        POOL_MANAGER = _poolManager;
    }

    /// @notice Sells up to `_maxIn` of one side until the pool price reaches `_sqrtPriceLimitX96`
    /// @dev Selling ETH sends it as msg.value (the unspent part comes back); selling USDC pulls it from the caller
    ///      through an allowance. The output goes to the caller
    /// @param _key The pool
    /// @param _zeroForOne Whether to sell ETH for USDC (pushes the price down) or the reverse
    /// @param _maxIn Most input to spend, in the input currency's raw units
    /// @param _sqrtPriceLimitX96 Price at which the swap stops
    /// @return _amountIn Input spent
    /// @return _amountOut Output received
    function align(PoolKey calldata _key, bool _zeroForOne, uint256 _maxIn, uint160 _sqrtPriceLimitX96)
        external
        payable
        returns (uint256 _amountIn, uint256 _amountOut)
    {
        (_amountIn, _amountOut) = _align(_key, _zeroForOne, _maxIn, _sqrtPriceLimitX96, "");
    }

    /// @notice Like `align`, and offers up to two strategies to the pool's autopilot in the same swap
    /// @dev The pool re-centres those that are due once the swap has put the price back on the oracle, and pays the
    ///      caller for the gas in the swap's own output. Nothing here can make the swap fail: a strategy that is not
    ///      due, or too little gas, only means it is skipped. The transaction must set its gas limit for the work
    ///      (`AutopilotLib.gasFor`): an estimate made on a pool with nothing due does not cover it
    /// @param _key The pool
    /// @param _zeroForOne Whether to sell ETH for USDC (pushes the price down) or the reverse
    /// @param _maxIn Most input to spend, in the input currency's raw units
    /// @param _sqrtPriceLimitX96 Price at which the swap stops
    /// @param _strategyIds The strategies to offer, at most two
    /// @return _amountIn Input spent
    /// @return _amountOut Output received, including the autopilot's reward
    function alignAndRebalance(
        PoolKey calldata _key,
        bool _zeroForOne,
        uint256 _maxIn,
        uint160 _sqrtPriceLimitX96,
        uint256[] calldata _strategyIds
    ) external payable returns (uint256 _amountIn, uint256 _amountOut) {
        if (_strategyIds.length > AutopilotLib.MAX_CANDIDATES) {
            revert PoolAligner_TooManyStrategies();
        }
        bytes memory _hookData;
        for (uint256 _i; _i < _strategyIds.length; _i++) {
            _hookData = bytes.concat(_hookData, bytes32(_strategyIds[_i]));
        }
        (_amountIn, _amountOut) = _align(_key, _zeroForOne, _maxIn, _sqrtPriceLimitX96, _hookData);
    }

    /// @inheritdoc IUnlockCallback
    function unlockCallback(bytes calldata _data) external returns (bytes memory) {
        if (msg.sender != address(POOL_MANAGER)) revert PoolAligner_NotPoolManager();
        Request memory _r = abi.decode(_data, (Request));

        BalanceDelta _delta = POOL_MANAGER.swap(
            _r.key,
            SwapParams({
                zeroForOne: _r.zeroForOne,
                amountSpecified: -_r.maxIn.toInt256(),
                sqrtPriceLimitX96: _r.sqrtPriceLimitX96
            }),
            _r.hookData
        );

        (Currency _in, Currency _out) =
            _r.zeroForOne ? (_r.key.currency0, _r.key.currency1) : (_r.key.currency1, _r.key.currency0);
        int128 _inDelta = _r.zeroForOne ? _delta.amount0() : _delta.amount1();
        int128 _outDelta = _r.zeroForOne ? _delta.amount1() : _delta.amount0();

        uint256 _spent = uint256(uint128(-_inDelta));
        uint256 _received = uint256(uint128(_outDelta));
        _pay(_in, _r.payer, _spent);
        if (_received != 0) POOL_MANAGER.take(_out, _r.payer, _received);
        return abi.encode(_spent, _received);
    }

    /// @notice Runs the swap in an unlock and refunds the ETH left over
    function _align(
        PoolKey calldata _key,
        bool _zeroForOne,
        uint256 _maxIn,
        uint160 _sqrtPriceLimitX96,
        bytes memory _hookData
    ) internal returns (uint256 _amountIn, uint256 _amountOut) {
        bytes memory _result = POOL_MANAGER.unlock(
            abi.encode(
                Request({
                    payer: msg.sender,
                    key: _key,
                    zeroForOne: _zeroForOne,
                    maxIn: _maxIn,
                    sqrtPriceLimitX96: _sqrtPriceLimitX96,
                    hookData: _hookData
                })
            )
        );
        (_amountIn, _amountOut) = abi.decode(_result, (uint256, uint256));

        uint256 _left = address(this).balance;
        if (_left != 0) {
            (bool _ok,) = msg.sender.call{value: _left}("");
            if (!_ok) revert PoolAligner_EthTransferFailed();
        }
    }

    /// @notice Pays the PoolManager what the swap owes
    function _pay(Currency _currency, address _payer, uint256 _owed) internal {
        if (_owed == 0) return;
        if (_currency.isAddressZero()) {
            POOL_MANAGER.settle{value: _owed}();
        } else {
            POOL_MANAGER.sync(_currency);
            IERC20(Currency.unwrap(_currency)).safeTransferFrom(_payer, address(POOL_MANAGER), _owed);
            POOL_MANAGER.settle();
        }
    }
}
