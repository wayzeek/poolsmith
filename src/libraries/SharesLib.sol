// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {SqrtPriceMath} from "@uniswap/v4-core/src/libraries/SqrtPriceMath.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

import {IPoolsmithVault} from "../interfaces/IPoolsmithVault.sol";

/// @title SharesLib
/// @notice Prices a deposit in shares: a deposit buys a proportional slice of every position and idle balance, so
///         the shares an amount buys are set by whichever token runs out first
/// @dev Deployed as an external library to keep the vault under the contract size limit
library SharesLib {
    /// @notice Shares bought by up to these amounts, after reserving the most that rounding can add to the cost
    /// @dev Prices from holdings rounded up, so scaling them by the deposit's share of the strategy over-estimates
    ///      the cost at any deposit size. On top of that, each position slice rounds its liquidity up (at most one
    ///      liquidity unit's worth of each token) and v4 rounds the owed amounts up (at most two units per position,
    ///      from getAmount0Delta's two divisions); idle and budget slices round up by at most one unit each
    function sharesFor(
        IPoolsmithVault.Strategy storage _s,
        uint160 _sqrtPriceX96,
        uint256 _in0,
        uint256 _in1,
        int24 _minTick,
        int24 _maxTick
    ) external view returns (uint256 _shares) {
        uint256 _supply = _s.totalShares;
        if (_supply == 0) return 0;
        (uint256 _hold0, uint256 _hold1) = _holdings(_s, _sqrtPriceX96, _minTick, _maxTick);
        (uint256 _slack0, uint256 _slack1) = _roundingSlack(_s, _sqrtPriceX96, _minTick, _maxTick);
        // A token the strategy holds none of costs nothing, so it does not limit the shares.
        _shares = type(uint256).max;
        if (_hold0 != 0) {
            if (_in0 <= _slack0) return 0;
            _shares = FullMath.mulDiv(_in0 - _slack0, _supply, _hold0);
        }
        if (_hold1 != 0) {
            if (_in1 <= _slack1) return 0;
            uint256 _shares1 = FullMath.mulDiv(_in1 - _slack1, _supply, _hold1);
            if (_shares1 < _shares) _shares = _shares1;
        }
        if (_shares == type(uint256).max) _shares = 0;
    }

    /// @notice Worst-case extra cost of rounding a deposit's slices up
    function _roundingSlack(IPoolsmithVault.Strategy storage _s, uint160 _sqrtPriceX96, int24 _minTick, int24 _maxTick)
        internal
        view
        returns (uint256 _slack0, uint256 _slack1)
    {
        (uint256 _a0, uint256 _a1) = _amountsFor(_sqrtPriceX96, _minTick, _maxTick, 1, true);
        (_slack0, _slack1) = (_a0 + 4, _a1 + 4);
        if (_s.baseLiquidity != 0) {
            (_a0, _a1) = _amountsFor(_sqrtPriceX96, _s.baseLower, _s.baseUpper, 1, true);
            (_slack0, _slack1) = (_slack0 + _a0 + 2, _slack1 + _a1 + 2);
        }
        if (_s.limitLiquidity != 0) {
            (_a0, _a1) = _amountsFor(_sqrtPriceX96, _s.limitLower, _s.limitUpper, 1, true);
            (_slack0, _slack1) = (_slack0 + _a0 + 2, _slack1 + _a1 + 2);
        }
    }

    /// @notice What a strategy's positions, idle balances and keeper budget hold at a price, rounding up
    function _holdings(IPoolsmithVault.Strategy storage _s, uint160 _sqrtPriceX96, int24 _minTick, int24 _maxTick)
        internal
        view
        returns (uint256 _amount0, uint256 _amount1)
    {
        (uint256 _a0, uint256 _a1) = _amountsFor(_sqrtPriceX96, _minTick, _maxTick, _s.floorLiquidity, true);
        (uint256 _b0, uint256 _b1) = _amountsFor(_sqrtPriceX96, _s.baseLower, _s.baseUpper, _s.baseLiquidity, true);
        (uint256 _c0, uint256 _c1) = _amountsFor(_sqrtPriceX96, _s.limitLower, _s.limitUpper, _s.limitLiquidity, true);
        _amount0 = _a0 + _b0 + _c0 + _s.idle0 + _s.budget0;
        _amount1 = _a1 + _b1 + _c1 + _s.idle1 + _s.budget1;
    }

    /// @notice Token amounts of a liquidity amount over a range at a price
    function _amountsFor(uint160 _sqrtPriceX96, int24 _lower, int24 _upper, uint128 _liquidity, bool _roundUp)
        internal
        pure
        returns (uint256 _amount0, uint256 _amount1)
    {
        if (_liquidity == 0) return (0, 0);
        uint160 _sqrtLower = TickMath.getSqrtPriceAtTick(_lower);
        uint160 _sqrtUpper = TickMath.getSqrtPriceAtTick(_upper);
        if (_sqrtPriceX96 <= _sqrtLower) {
            _amount0 = SqrtPriceMath.getAmount0Delta(_sqrtLower, _sqrtUpper, _liquidity, _roundUp);
        } else if (_sqrtPriceX96 >= _sqrtUpper) {
            _amount1 = SqrtPriceMath.getAmount1Delta(_sqrtLower, _sqrtUpper, _liquidity, _roundUp);
        } else {
            _amount0 = SqrtPriceMath.getAmount0Delta(_sqrtPriceX96, _sqrtUpper, _liquidity, _roundUp);
            _amount1 = SqrtPriceMath.getAmount1Delta(_sqrtLower, _sqrtPriceX96, _liquidity, _roundUp);
        }
    }
}
