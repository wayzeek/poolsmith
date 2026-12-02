// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";

/// @title OutsideLiquidityProvider
/// @notice Holds the liquidity of the plain ETH/USDC pool the zapper routes its outside leg through. Only the deployer
///         can add or remove it, so unlike Uniswap's open test router nobody else can pull the position out
/// @dev Pays from the owner's wallet (ETH sent with the call, USDC through an approval) and returns whatever a removal
///      or an over-sent amount frees. Holds nothing between calls
contract OutsideLiquidityProvider is IUnlockCallback {
    using SafeERC20 for IERC20;

    /// @notice The PoolManager
    IPoolManager public immutable POOL_MANAGER;
    /// @notice The only address that can change the position
    address public immutable OWNER;

    /// @notice The caller is not the owner
    error OutsideLiquidityProvider_NotOwner();
    /// @notice The caller is not the PoolManager
    error OutsideLiquidityProvider_NotPoolManager();
    /// @notice A native ETH transfer failed
    error OutsideLiquidityProvider_EthTransferFailed();

    constructor(IPoolManager _poolManager) {
        POOL_MANAGER = _poolManager;
        OWNER = msg.sender;
    }

    /// @notice Accepts ETH from the PoolManager (removals) and nobody else
    receive() external payable {
        if (msg.sender != address(POOL_MANAGER)) revert OutsideLiquidityProvider_NotPoolManager();
    }

    /// @notice Adds (positive delta) or removes (negative delta) liquidity; the owner pays or is paid
    /// @param _key The pool
    /// @param _params Range, liquidity change and salt
    function modify(PoolKey calldata _key, ModifyLiquidityParams calldata _params) external payable {
        if (msg.sender != OWNER) revert OutsideLiquidityProvider_NotOwner();
        POOL_MANAGER.unlock(abi.encode(_key, _params));
        // Whatever ETH the position did not need goes back.
        uint256 _left = address(this).balance;
        if (_left != 0) {
            (bool _ok,) = OWNER.call{value: _left}("");
            if (!_ok) revert OutsideLiquidityProvider_EthTransferFailed();
        }
    }

    /// @inheritdoc IUnlockCallback
    function unlockCallback(bytes calldata _data) external returns (bytes memory) {
        if (msg.sender != address(POOL_MANAGER)) revert OutsideLiquidityProvider_NotPoolManager();
        (PoolKey memory _key, ModifyLiquidityParams memory _params) =
            abi.decode(_data, (PoolKey, ModifyLiquidityParams));
        (BalanceDelta _delta,) = POOL_MANAGER.modifyLiquidity(_key, _params, "");
        _settle(_key.currency0, _delta.amount0());
        _settle(_key.currency1, _delta.amount1());
        return "";
    }

    /// @notice Pays a debt from the owner or sends a credit to the owner
    function _settle(Currency _currency, int128 _amount) internal {
        if (_amount < 0) {
            uint256 _owed = uint256(uint128(-_amount));
            if (_currency.isAddressZero()) {
                POOL_MANAGER.settle{value: _owed}();
            } else {
                POOL_MANAGER.sync(_currency);
                IERC20(Currency.unwrap(_currency)).safeTransferFrom(OWNER, address(POOL_MANAGER), _owed);
                POOL_MANAGER.settle();
            }
        } else if (_amount > 0) {
            POOL_MANAGER.take(_currency, OWNER, uint256(uint128(_amount)));
        }
    }
}
