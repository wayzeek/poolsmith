// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {SafeCast} from "@uniswap/v4-core/src/libraries/SafeCast.sol";

import {IPoolsmithVault} from "../interfaces/IPoolsmithVault.sol";

/// @title SliceLib
/// @notice Sizes and books the proportional slice of a strategy that a deposit adds or a withdrawal removes: each
///         position's liquidity, the idle balance and the keeper budget all scale with the shares
/// @dev Deployed as an external library to keep the vault under the contract size limit. Runs by delegatecall, so
///      it reads and writes the vault's own strategy storage
library SliceLib {
    using SafeCast for uint256;

    /// @notice One slice of a strategy
    struct Slice {
        uint128 floorLiquidity;
        uint128 baseLiquidity;
        uint128 limitLiquidity;
        uint256 idle0;
        uint256 idle1;
        uint256 budget0;
        uint256 budget1;
    }

    /// @notice The slice that `_shares` of `_supply` add, every part rounded up so the depositor pays in full
    /// @param _s The strategy
    /// @param _shares Shares minted
    /// @param _supply Share supply before the mint
    /// @return _slice The slice to add
    function sliceUp(IPoolsmithVault.Strategy storage _s, uint256 _shares, uint256 _supply)
        external
        view
        returns (Slice memory _slice)
    {
        _slice.floorLiquidity = FullMath.mulDivRoundingUp(_s.floorLiquidity, _shares, _supply).toUint128();
        _slice.baseLiquidity = FullMath.mulDivRoundingUp(_s.baseLiquidity, _shares, _supply).toUint128();
        _slice.limitLiquidity = FullMath.mulDivRoundingUp(_s.limitLiquidity, _shares, _supply).toUint128();
        _slice.idle0 = FullMath.mulDivRoundingUp(_s.idle0, _shares, _supply);
        _slice.idle1 = FullMath.mulDivRoundingUp(_s.idle1, _shares, _supply);
        _slice.budget0 = FullMath.mulDivRoundingUp(_s.budget0, _shares, _supply);
        _slice.budget1 = FullMath.mulDivRoundingUp(_s.budget1, _shares, _supply);
    }

    /// @notice The slice that `_shares` of `_supply` remove, every part rounded down
    /// @dev Shares never exceed the supply, so each part is at most the position's own uint128 liquidity
    /// @param _s The strategy
    /// @param _shares Shares burned
    /// @param _supply Share supply before the burn
    /// @return _slice The slice to remove
    function sliceDown(IPoolsmithVault.Strategy storage _s, uint256 _shares, uint256 _supply)
        external
        view
        returns (Slice memory _slice)
    {
        _slice.floorLiquidity = uint128(FullMath.mulDiv(_s.floorLiquidity, _shares, _supply));
        _slice.baseLiquidity = uint128(FullMath.mulDiv(_s.baseLiquidity, _shares, _supply));
        _slice.limitLiquidity = uint128(FullMath.mulDiv(_s.limitLiquidity, _shares, _supply));
        _slice.idle0 = FullMath.mulDiv(_s.idle0, _shares, _supply);
        _slice.idle1 = FullMath.mulDiv(_s.idle1, _shares, _supply);
        _slice.budget0 = FullMath.mulDiv(_s.budget0, _shares, _supply);
        _slice.budget1 = FullMath.mulDiv(_s.budget1, _shares, _supply);
    }

    /// @notice Adds a slice to the strategy's books and mints its shares to the account, recording what it cost
    /// @param _s The strategy
    /// @param _account The depositor's account in the strategy
    /// @param _slice The slice to add
    /// @param _shares Shares minted
    /// @param _amount0 ETH the deposit costs
    /// @param _amount1 USDC the deposit costs
    function credit(
        IPoolsmithVault.Strategy storage _s,
        IPoolsmithVault.Account storage _account,
        Slice memory _slice,
        uint256 _shares,
        uint256 _amount0,
        uint256 _amount1
    ) external {
        _s.floorLiquidity += _slice.floorLiquidity;
        _s.baseLiquidity += _slice.baseLiquidity;
        _s.limitLiquidity += _slice.limitLiquidity;
        _s.idle0 += _slice.idle0;
        _s.idle1 += _slice.idle1;
        _s.budget0 += _slice.budget0;
        _s.budget1 += _slice.budget1;
        _s.totalShares += _shares;

        _account.shares += _shares;
        _account.basis0 += _amount0;
        _account.basis1 += _amount1;
        _account.lastDepositBlock = uint64(block.number);
    }

    /// @notice Removes a slice from the strategy's books
    /// @param _s The strategy
    /// @param _slice The slice to remove
    function debit(IPoolsmithVault.Strategy storage _s, Slice memory _slice) external {
        _s.floorLiquidity -= _slice.floorLiquidity;
        _s.baseLiquidity -= _slice.baseLiquidity;
        _s.limitLiquidity -= _slice.limitLiquidity;
        _s.idle0 -= _slice.idle0;
        _s.idle1 -= _slice.idle1;
        _s.budget0 -= _slice.budget0;
        _s.budget1 -= _slice.budget1;
    }
}
