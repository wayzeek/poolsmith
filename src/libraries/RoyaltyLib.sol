// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {FixedPoint96} from "@uniswap/v4-core/src/libraries/FixedPoint96.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";

import {IPoolsmithVault} from "../interfaces/IPoolsmithVault.sol";

/// @title RoyaltyLib
/// @notice The smith's royalty: a share of each depositor's realised gain over holding what they deposited, charged
///         only above that depositor's high-water mark
/// @dev Deployed as an external library to keep the vault under the contract size limit
library RoyaltyLib {
    /// @notice 100% in millionths
    uint256 internal constant ONE_E6 = 1e6;

    /// @notice Updates a depositor's result against holding and computes the smith's royalty on this withdrawal
    /// @dev H is the value of holding the withdrawn basis slice, A the value of the gross payout, both at the
    ///      reference price. The realised result R grows by A - H; the royalty is rate x max(0, R - C) where C is
    ///      the high-water mark already charged, plus any carry from earlier rounding. With no usable price the
    ///      withdrawal charges nothing and leaves R untouched.
    /// @param _account Depositor's account
    /// @param _shares Shares being withdrawn
    /// @param _gross0 ETH paid out before the royalty
    /// @param _gross1 USDC paid out before the royalty
    /// @param _priceX96 Reference price, or 0 when none is usable
    /// @param _rateE6 Royalty rate in millionths
    /// @return _royalty0 ETH royalty
    /// @return _royalty1 USDC royalty
    /// @return _resultVsHold A - H for this withdrawal (0 when unpriced)
    function settle(
        IPoolsmithVault.Account storage _account,
        uint256 _shares,
        uint256 _gross0,
        uint256 _gross1,
        uint256 _priceX96,
        uint24 _rateE6
    ) external returns (uint256 _royalty0, uint256 _royalty1, int256 _resultVsHold) {
        // Basis slice rounds up, in the depositor's favour; the final exit consumes all of it.
        uint256 _slice0 = _account.basis0;
        uint256 _slice1 = _account.basis1;
        if (_shares < _account.shares) {
            _slice0 = FullMath.mulDivRoundingUp(_slice0, _shares, _account.shares);
            _slice1 = FullMath.mulDivRoundingUp(_slice1, _shares, _account.shares);
        }
        _account.basis0 -= _slice0;
        _account.basis1 -= _slice1;

        if (_priceX96 == 0) return (0, 0, 0);

        uint256 _held = FullMath.mulDivRoundingUp(_slice0, _priceX96, FixedPoint96.Q96) + _slice1;
        uint256 _actual = FullMath.mulDiv(_gross0, _priceX96, FixedPoint96.Q96) + _gross1;
        _resultVsHold = int256(_actual) - int256(_held);
        int256 _realised = _account.realised + _resultVsHold;
        _account.realised = _realised;

        uint256 _due = _account.carry;
        if (_realised > _account.charged) {
            _due += FullMath.mulDiv(uint256(_realised - _account.charged), _rateE6, ONE_E6);
            _account.charged = _realised;
        }
        if (_due == 0 || _actual == 0) {
            _account.carry = _due;
            return (0, 0, _resultVsHold);
        }
        if (_due > _actual) _due = _actual;

        _royalty0 = FullMath.mulDiv(_gross0, _due, _actual);
        _royalty1 = FullMath.mulDiv(_gross1, _due, _actual);
        uint256 _paid = FullMath.mulDiv(_royalty0, _priceX96, FixedPoint96.Q96) + _royalty1;
        _account.carry = _due > _paid ? _due - _paid : 0;
    }
}
