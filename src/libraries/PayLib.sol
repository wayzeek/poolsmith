// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";

/// @title PayLib
/// @notice Settles a deposit's debt to the PoolManager
/// @dev Deployed as an external library to keep the vault under the contract size limit. Runs by delegatecall, so
///      the vault is the one that pays and the one the PoolManager sees
library PayLib {
    using SafeERC20 for IERC20;

    /// @notice Pays tokens into the PoolManager: ETH from the vault's balance (the caller's msg.value), USDC from
    ///         the payer's allowance
    /// @param _poolManager Uniswap v4 PoolManager
    /// @param _usdc The USDC token
    /// @param _payer Who pays the USDC
    /// @param _amount0 ETH to pay
    /// @param _amount1 USDC to pay
    function payIn(IPoolManager _poolManager, address _usdc, address _payer, uint256 _amount0, uint256 _amount1)
        external
    {
        if (_amount0 != 0) _poolManager.settle{value: _amount0}();
        if (_amount1 != 0) {
            _poolManager.sync(Currency.wrap(_usdc));
            IERC20(_usdc).safeTransferFrom(_payer, address(_poolManager), _amount1);
            _poolManager.settle();
        }
    }
}
