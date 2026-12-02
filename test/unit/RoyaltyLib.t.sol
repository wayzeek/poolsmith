// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";

import {IPoolsmithVault} from "../../src/interfaces/IPoolsmithVault.sol";
import {RoyaltyLib} from "../../src/libraries/RoyaltyLib.sol";

/// @notice Holds one account so RoyaltyLib can be driven directly
contract RoyaltyHarness {
    IPoolsmithVault.Account public account;

    function depositBasis(uint256 _shares, uint256 _b0, uint256 _b1) external {
        account.shares += _shares;
        account.basis0 += _b0;
        account.basis1 += _b1;
    }

    function settle(uint256 _shares, uint256 _gross0, uint256 _gross1, uint256 _priceX96, uint24 _rateE6)
        external
        returns (uint256 _r0, uint256 _r1, int256 _result)
    {
        (_r0, _r1, _result) = RoyaltyLib.settle(account, _shares, _gross0, _gross1, _priceX96, _rateE6);
        account.shares -= _shares;
    }

    function get() external view returns (IPoolsmithVault.Account memory) {
        return account;
    }
}

contract RoyaltyLibTest is Test {
    RoyaltyHarness internal h;
    /// @notice 1 token0 unit = 1 token1 unit, so values read directly
    uint256 internal constant PAR = 1 << 96;
    uint24 internal constant RATE = 200_000;

    function setUp() public {
        h = new RoyaltyHarness();
    }

    function test_noGainNoRoyalty() public {
        h.depositBasis(100, 500, 500);
        (uint256 _r0, uint256 _r1, int256 _result) = h.settle(100, 500, 500, PAR, RATE);
        assertEq(_r0 + _r1, 0);
        assertEq(_result, 0);
    }

    function test_gainChargesRateOfGain() public {
        h.depositBasis(100, 500, 500);
        (uint256 _r0, uint256 _r1, int256 _result) = h.settle(100, 600, 600, PAR, RATE);
        assertEq(_result, 200);
        assertEq(_r0 + _r1, 40, "20% of 200");
        assertEq(_r0, 20);
        assertEq(_r1, 20);
    }

    function test_lossThenRecoveryPaysOnlyAboveBreakEven() public {
        h.depositBasis(100, 1000, 0);
        // First half exits 100 below holding: nothing charged.
        (uint256 _r0,, int256 _res1) = h.settle(50, 400, 0, PAR, RATE);
        assertEq(_res1, -100);
        assertEq(_r0, 0);
        // Second half exits 150 above: lifetime result +50, so only 50 is charged at 20%.
        (_r0,,) = h.settle(50, 650, 0, PAR, RATE);
        assertEq(_r0, 10);
        assertEq(h.get().basis0, 0, "final exit consumes the basis");
    }

    function test_neverChargedTwiceOnSameGain() public {
        h.depositBasis(100, 1000, 0);
        (uint256 _a,,) = h.settle(50, 600, 0, PAR, RATE); // +100 -> 20
        assertEq(_a, 20);
        // Second half breaks even on its own slice: lifetime stays at +100, already charged.
        (uint256 _b,,) = h.settle(50, 500, 0, PAR, RATE);
        assertEq(_b, 0);
    }

    function test_unpricedWithdrawalChargesNothingAndKeepsResult() public {
        h.depositBasis(100, 1000, 0);
        (uint256 _r0,, int256 _result) = h.settle(50, 900, 0, 0, RATE);
        assertEq(_r0, 0);
        assertEq(_result, 0);
        assertEq(h.get().realised, 0);
        assertEq(h.get().basis0, 500, "basis still consumed");
    }

    function test_roundingCarriesForward() public {
        h.depositBasis(3, 3, 0);
        // Gain 3 at 50%: 1.5 is due; 1 is paid in tokens, the rest carries.
        (uint256 _r0,,) = h.settle(1, 4, 0, PAR, 500_000);
        assertEq(_r0, 1);
        uint256 _carry = h.get().carry;
        (uint256 _r0b,,) = h.settle(2, 2, 0, PAR, 500_000);
        assertEq(_r0b, _carry, "carry paid when value allows");
    }

    function testFuzz_royaltyNeverExceedsRateOfLifetimeGain(
        uint96 _b0,
        uint96 _b1,
        uint96 _g0,
        uint96 _g1,
        uint96 _h0,
        uint96 _h1,
        uint8 _splitPct
    ) public {
        uint256 _shares = 1e18;
        uint256 _first = _shares * (uint256(_splitPct) % 100 + 1) / 101;
        h.depositBasis(_shares, _b0, _b1);
        (uint256 _r0, uint256 _r1, int256 _res1) = h.settle(_first, _g0, _g1, PAR, RATE);
        (uint256 _s0, uint256 _s1, int256 _res2) = h.settle(_shares - _first, _h0, _h1, PAR, RATE);
        int256 _lifetime = _res1 + _res2;
        uint256 _paid = _r0 + _r1 + _s0 + _s1;
        uint256 _cap = _lifetime > 0 ? uint256(_lifetime) * RATE / 1e6 : 0;
        // Paid royalty is at most the rate of the lifetime gain, plus at most the high-water ratchet: a loss after a
        // charged gain is not refunded, so the first exit's charge can stand.
        uint256 _firstGain = _res1 > 0 ? uint256(_res1) * RATE / 1e6 : 0;
        assertLe(_paid, _cap > _firstGain ? _cap : _firstGain);
        assertLe(_r0, _g0);
        assertLe(_r1, _g1);
        assertLe(_s0, _h0);
        assertLe(_s1, _h1);
    }

    /// @notice A full exit that ends at or below holding pays nothing, and any royalty is the rate of the gain, split
    ///         exactly between tokens paid and value carried forward
    function testFuzz_singleExitRoyaltyIsRateOfGainAndConserved(
        uint96 _b0,
        uint96 _b1,
        uint96 _g0,
        uint96 _g1,
        uint256 _priceX96
    ) public {
        // 2^-40 to 2^14 token1 raw units per token0 raw unit: ETH/USDC (6 against 18 decimals) is about 2^-32 at $233
        // and 2^-40 is under $1, so every realistic ETH price sits inside; the top end covers other pairs.
        _priceX96 = bound(_priceX96, 1 << 56, 1 << 110);
        h.depositBasis(1e18, _b0, _b1);
        (uint256 _r0, uint256 _r1, int256 _result) = h.settle(1e18, _g0, _g1, _priceX96, RATE);
        uint256 _paid = _value(_r0, _r1, _priceX96);
        IPoolsmithVault.Account memory _a = h.get();
        // The gain worked out here from the inputs, not taken from the library: a full exit consumes the whole
        // basis, held is valued rounding up and the payout rounding down.
        int256 _gain = int256(_value(_g0, _g1, _priceX96)) - int256((uint256(_b0) * _priceX96 + PAR - 1) / PAR + _b1);
        assertEq(_result, _gain, "result is payout minus holding");
        if (_gain <= 0) {
            assertEq(_r0 + _r1, 0, "no gain, no royalty");
            assertEq(_a.carry, 0, "no gain, nothing carried");
        } else {
            uint256 _due = uint256(_gain) * RATE / 1e6;
            // Royalty tokens round down, so what is paid never exceeds the due amount (no unit of slack is needed).
            assertLe(_paid, _due, "never above rate x gain");
            assertLe(_r0, _g0);
            assertLe(_r1, _g1);
            uint256 _actual = _value(_g0, _g1, _priceX96);
            // Conservation: when the payout covers the due amount, paid plus carried is exactly the due amount.
            if (_due <= _actual) assertEq(_paid + _a.carry, _due, "paid + carry = due");
        }
        assertEq(_a.basis0, 0, "final exit consumes the basis");
        assertEq(_a.basis1, 0, "final exit consumes the basis");
    }

    /// @notice Two exits that each end at or above holding never owe more, in total, than one exit of the whole
    /// @dev Not true in general, by design: a gain charged on the first exit stands when a later exit loses (the
    ///      high-water ratchet), so the split can pay where the whole pays nothing. It does hold when neither exit
    ///      loses
    function testFuzz_splitExitNeverOwesMoreThanWholeWhenNoLegLoses(
        uint96 _b0,
        uint96 _b1,
        uint96 _ga0,
        uint96 _ga1,
        uint96 _gb0,
        uint96 _gb1,
        uint8 _splitPct,
        uint256 _priceX96
    ) public {
        _priceX96 = bound(_priceX96, 1 << 56, 1 << 110);
        uint256 _shares = 1e18;
        // Between 1% and 99% of the shares leave first, so both exits are partial.
        uint256 _first = _shares * bound(_splitPct, 1, 99) / 100;
        RoyaltyHarness _whole = new RoyaltyHarness();
        _whole.depositBasis(_shares, _b0, _b1);
        h.depositBasis(_shares, _b0, _b1);

        (uint256 _r0, uint256 _r1, int256 _res1) = h.settle(_first, _ga0, _ga1, _priceX96, RATE);
        (uint256 _s0, uint256 _s1, int256 _res2) = h.settle(_shares - _first, _gb0, _gb1, _priceX96, RATE);
        vm.assume(_res1 >= 0 && _res2 >= 0);

        // The whole exit pays out the same two gross amounts at once (token amounts add exactly).
        (uint256 _w0, uint256 _w1,) =
            _whole.settle(_shares, uint256(_ga0) + _gb0, uint256(_ga1) + _gb1, _priceX96, RATE);

        // Each exit's paid value is floored on its own, as the library does when it books the carry.
        uint256 _splitOwed = _value(_r0, _r1, _priceX96) + _value(_s0, _s1, _priceX96) + h.get().carry;
        uint256 _wholeOwed = _value(_w0, _w1, _priceX96) + _whole.get().carry;
        assertLe(_splitOwed, _wholeOwed, "split <= whole");
    }

    /// @notice However the exits are split, and at any price including none, the last one consumes the whole basis
    function testFuzz_finalExitConsumesBasis(
        uint96 _b0,
        uint96 _b1,
        uint96 _g0,
        uint96 _g1,
        uint8 _splitPct,
        uint256 _priceX96
    ) public {
        // Price 0 (no usable oracle) is part of the range on purpose; any other price is a realistic one.
        if (_priceX96 % 8 != 0) _priceX96 = bound(_priceX96, 1 << 56, 1 << 110);
        else _priceX96 = 0;
        uint256 _first = 1e18 * bound(_splitPct, 1, 99) / 100;
        h.depositBasis(1e18, _b0, _b1);
        h.settle(_first, _g0, _g1, _priceX96, RATE);
        h.settle(1e18 - _first, _g0, _g1, _priceX96, RATE);
        assertEq(h.get().basis0, 0);
        assertEq(h.get().basis1, 0);
    }

    /// @notice Value of token amounts at a price, rounded down like the library's payout side
    function _value(uint256 _a0, uint256 _a1, uint256 _priceX96) internal pure returns (uint256) {
        return _a0 * _priceX96 / PAR + _a1;
    }
}
