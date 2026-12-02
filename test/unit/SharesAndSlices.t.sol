// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {SqrtPriceMath} from "@uniswap/v4-core/src/libraries/SqrtPriceMath.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

import {IPoolsmithVault} from "../../src/interfaces/IPoolsmithVault.sol";
import {SharesLib} from "../../src/libraries/SharesLib.sol";
import {SliceLib} from "../../src/libraries/SliceLib.sol";
import {PoolsmithParams} from "../../script/PoolsmithParams.sol";

/// @notice Holds one strategy and one account so SharesLib and SliceLib can be driven directly
contract SliceHarness {
    IPoolsmithVault.Strategy internal strategy;
    IPoolsmithVault.Account internal account;

    function setBooks(
        uint128 _floor,
        uint128 _base,
        uint128 _limit,
        uint256 _idle0,
        uint256 _idle1,
        uint256 _budget0,
        uint256 _budget1,
        uint256 _supply
    ) external {
        strategy.floorLiquidity = _floor;
        strategy.baseLiquidity = _base;
        strategy.limitLiquidity = _limit;
        strategy.idle0 = _idle0;
        strategy.idle1 = _idle1;
        strategy.budget0 = _budget0;
        strategy.budget1 = _budget1;
        strategy.totalShares = _supply;
    }

    function sliceUp(uint256 _shares, uint256 _supply) external view returns (SliceLib.Slice memory) {
        return SliceLib.sliceUp(strategy, _shares, _supply);
    }

    function sliceDown(uint256 _shares, uint256 _supply) external view returns (SliceLib.Slice memory) {
        return SliceLib.sliceDown(strategy, _shares, _supply);
    }

    function credit(SliceLib.Slice memory _slice, uint256 _shares) external {
        SliceLib.credit(strategy, account, _slice, _shares, 0, 0);
    }

    function debit(SliceLib.Slice memory _slice) external {
        SliceLib.debit(strategy, _slice);
    }

    function sharesFor(uint160 _sqrtPriceX96, uint256 _in0, uint256 _in1) external view returns (uint256) {
        return SharesLib.sharesFor(
            strategy,
            _sqrtPriceX96,
            _in0,
            _in1,
            TickMath.minUsableTick(PoolsmithParams.TICK_SPACING),
            TickMath.maxUsableTick(PoolsmithParams.TICK_SPACING)
        );
    }

    function get() external view returns (IPoolsmithVault.Strategy memory) {
        return strategy;
    }
}

contract SharesAndSlicesTest is Test {
    SliceHarness internal h;

    function setUp() public {
        h = new SliceHarness();
    }

    /// @notice Every part of a deposit's slice (floor, base, limit, idle, budget) rounds up and every part of a
    ///         withdrawal's rounds down, each by less than one unit, so a deposit always pays at least its exact share
    ///         and a withdrawal takes at most it
    function testFuzz_sliceRoundingDirection(
        uint128 _floor,
        uint128 _base,
        uint128 _limit,
        uint128 _idle0,
        uint128 _budget1,
        uint256 _supply,
        uint256 _shares
    ) public {
        // Supply from one wei to 1e30 covers the seed (1e18-ish) and a fully grown strategy.
        _supply = bound(_supply, 1, 1e30);
        // Liquidity below 1e24 keeps a 10,000x deposit slice (1e28) inside uint128.
        _floor = uint128(bound(_floor, 0, 1e24));
        _base = uint128(bound(_base, 0, 1e24));
        _limit = uint128(bound(_limit, 0, 1e24));
        h.setBooks(_floor, _base, _limit, _idle0, 0, 0, _budget1, _supply);

        // A deposit can mint up to 10,000x the supply (BigDeposit's range); a withdrawal can burn at most the supply.
        uint256 _minted = bound(_shares, 0, _supply * 10_000);
        uint256 _burned = _minted > _supply ? _supply : _minted;
        SliceLib.Slice memory _up = h.sliceUp(_minted, _supply);
        SliceLib.Slice memory _down = h.sliceDown(_burned, _supply);

        _assertCeil(_floor, _minted, _supply, _up.floorLiquidity);
        _assertCeil(_base, _minted, _supply, _up.baseLiquidity);
        _assertCeil(_limit, _minted, _supply, _up.limitLiquidity);
        _assertCeil(_idle0, _minted, _supply, _up.idle0);
        _assertCeil(_budget1, _minted, _supply, _up.budget1);
        assertEq(_down.floorLiquidity, FullMath.mulDiv(_floor, _burned, _supply), "floor down");
        assertEq(_down.baseLiquidity, FullMath.mulDiv(_base, _burned, _supply), "base down");
        assertEq(_down.limitLiquidity, FullMath.mulDiv(_limit, _burned, _supply), "limit down");
        assertEq(_down.idle0, FullMath.mulDiv(_idle0, _burned, _supply), "idle0 down");
        assertEq(_down.budget1, FullMath.mulDiv(_budget1, _burned, _supply), "budget1 down");
        assertEq(_up.idle1, 0);
        assertEq(_down.idle1, 0);
    }

    /// @notice Burning the whole supply removes everything, and a deposit then a withdrawal of the same shares never
    ///         takes out more than the deposit put in, for any part of the slice
    function testFuzz_depositThenWithdrawNeverTakesMore(
        uint128 _floor,
        uint128 _base,
        uint128 _idle0,
        uint128 _idle1,
        uint128 _budget0,
        uint256 _supply,
        uint256 _shares
    ) public {
        _supply = bound(_supply, 1, 1e30);
        // Up to 10,000x the supply, as a deposit that dwarfs the strategy would mint.
        _shares = bound(_shares, 1, _supply * 10_000);
        _floor = uint128(bound(_floor, 0, 1e24));
        _base = uint128(bound(_base, 0, 1e24));
        h.setBooks(_floor, _base, 0, _idle0, _idle1, _budget0, 0, _supply);

        SliceLib.Slice memory _in = h.sliceUp(_shares, _supply);
        h.credit(_in, _shares);
        assertEq(h.get().totalShares, _supply + _shares, "credit mints exactly the shares");

        SliceLib.Slice memory _out = h.sliceDown(_shares, _supply + _shares);
        assertLe(_out.floorLiquidity, _in.floorLiquidity, "floor");
        assertLe(_out.baseLiquidity, _in.baseLiquidity, "base");
        assertLe(_out.idle0, _in.idle0, "idle0");
        assertLe(_out.idle1, _in.idle1, "idle1");
        assertLe(_out.budget0, _in.budget0, "budget0");

        // Burning everything leaves nothing behind in the slice.
        SliceLib.Slice memory _all = h.sliceDown(_supply + _shares, _supply + _shares);
        IPoolsmithVault.Strategy memory _s = h.get();
        assertEq(_all.floorLiquidity, _s.floorLiquidity);
        assertEq(_all.idle0, _s.idle0);
        assertEq(_all.idle1, _s.idle1);
    }

    /// @notice Withdrawing in two steps never takes more than withdrawing the same shares at once
    function testFuzz_splitWithdrawalNeverTakesMore(
        uint128 _floor,
        uint128 _idle0,
        uint256 _supply,
        uint256 _a,
        uint256 _b
    ) public {
        _supply = bound(_supply, 2, 1e30);
        _a = bound(_a, 1, _supply - 1);
        _b = bound(_b, 1, _supply - _a);
        h.setBooks(_floor, 0, 0, _idle0, 0, 0, 0, _supply);
        SliceLib.Slice memory _first = h.sliceDown(_a, _supply);
        SliceLib.Slice memory _whole = h.sliceDown(_a + _b, _supply);
        // The second step runs against the books after the first one left, as the vault does.
        h.debit(_first);
        SliceLib.Slice memory _second = h.sliceDown(_b, _supply - _a);
        assertLe(uint256(_first.floorLiquidity) + _second.floorLiquidity, _whole.floorLiquidity, "floor");
        assertLe(_first.idle0 + _second.idle0, _whole.idle0, "idle0");
    }

    /// @notice More offered never buys fewer shares
    function testFuzz_sharesForIsMonotone(
        uint128 _floor,
        uint128 _idle0,
        uint128 _idle1,
        uint256 _sqrtPrice,
        uint256 _in0,
        uint256 _in1,
        uint256 _extra0,
        uint256 _extra1
    ) public {
        _setSharesBooks(_floor, _idle0, _idle1);
        uint160 _p = _sqrtPriceBetweenTicks(_sqrtPrice);
        _in0 = bound(_in0, 0, 1e30);
        _in1 = bound(_in1, 0, 1e30);
        _extra0 = bound(_extra0, 0, 1e30);
        _extra1 = bound(_extra1, 0, 1e30);
        assertGe(h.sharesFor(_p, _in0 + _extra0, _in1 + _extra1), h.sharesFor(_p, _in0, _in1));
    }

    /// @notice The shares an amount buys never cost more than the amount, once priced as the vault prices them: the
    ///         floor position rounded up at the pool price, plus the idle slice rounded up
    function testFuzz_sharesForNeverUndercharges(
        uint128 _floor,
        uint128 _idle0,
        uint128 _idle1,
        uint256 _sqrtPrice,
        uint256 _in0,
        uint256 _in1
    ) public {
        _setSharesBooks(_floor, _idle0, _idle1);
        uint160 _p = _sqrtPriceBetweenTicks(_sqrtPrice);
        // From dust to 1e30 raw units: the BigDeposit range (up to 10,000x a strategy) stays well inside.
        _in0 = bound(_in0, 0, 1e30);
        _in1 = bound(_in1, 0, 1e30);
        uint256 _supply = h.get().totalShares;
        uint256 _shares = h.sharesFor(_p, _in0, _in1);
        if (_shares == 0) return;

        SliceLib.Slice memory _slice = h.sliceUp(_shares, _supply);
        (uint256 _cost0, uint256 _cost1) = _floorCost(_p, _slice.floorLiquidity);
        _cost0 += _slice.idle0;
        _cost1 += _slice.idle1;
        assertLe(_cost0, _in0, "ETH cost within the offer");
        assertLe(_cost1, _in1, "USDC cost within the offer");
    }

    function _assertCeil(uint256 _x, uint256 _shares, uint256 _supply, uint256 _up) internal pure {
        uint256 _exact = FullMath.mulDiv(_x, _shares, _supply);
        assertEq(_up, _exact + (mulmod(_x, _shares, _supply) == 0 ? 0 : 1), "up is the exact ceiling");
    }

    /// @dev Books for the SharesLib tests: a floor position and idle balances only, so the cost is computable
    ///      here from v4's own maths. Base and limit slices' rounding is covered by the rounding test above, which
    ///      sets them
    function _setSharesBooks(uint128 _floor, uint128 _idle0, uint128 _idle1) internal {
        // A real floor position, from dust to 1e24 liquidity; a strategy always has one.
        _floor = uint128(bound(_floor, 1, 1e24));
        h.setBooks(_floor, 0, 0, bound(_idle0, 0, 1e30), bound(_idle1, 0, 1e30), 0, 0, 1e18);
    }

    /// @dev A pool price between ticks -200,000 and 200,000 (about 2e-9 to 5e8 USDC per ETH wei-for-wei), inside the
    ///      floor range so both tokens of the position are live
    function _sqrtPriceBetweenTicks(uint256 _seed) internal pure returns (uint160) {
        return TickMath.getSqrtPriceAtTick(int24(int256(bound(_seed, 0, 400_000)) - 200_000));
    }

    function _floorCost(uint160 _sqrtPriceX96, uint128 _liquidity) internal pure returns (uint256 _c0, uint256 _c1) {
        uint160 _lo = TickMath.getSqrtPriceAtTick(TickMath.minUsableTick(PoolsmithParams.TICK_SPACING));
        uint160 _hi = TickMath.getSqrtPriceAtTick(TickMath.maxUsableTick(PoolsmithParams.TICK_SPACING));
        _c0 = SqrtPriceMath.getAmount0Delta(_sqrtPriceX96, _hi, _liquidity, true);
        _c1 = SqrtPriceMath.getAmount1Delta(_lo, _sqrtPriceX96, _liquidity, true);
    }
}
