// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {PoolDonateTest} from "@uniswap/v4-core/src/test/PoolDonateTest.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";

import {IPoolsmithVault} from "../../src/interfaces/IPoolsmithVault.sol";
import {IntegrationBase} from "./IntegrationBase.sol";

contract LifecycleTest is IntegrationBase {
    using StateLibrary for IPoolManager;

    uint256 internal id;

    function setUp() public override {
        super.setUp();
        id = _forge(smith, _config(700, 200_000), 10 ether, 30_000e6);
    }

    function test_forge_placesFloorBaseAndLimit() public view {
        IPoolsmithVault.Strategy memory _s = vault.getStrategy(id);
        assertGt(_s.floorLiquidity, 0, "floor");
        assertGt(_s.baseLiquidity, 0, "base");
        assertEq(_s.totalShares, vault.SEED_SHARES());
        assertEq(vault.getAccount(id, smith).shares, vault.SEED_SHARES() - vault.LOCKED_SHARES());
        // Base range is centred on the oracle tick, rounded to the spacing.
        (uint256 _priceX96,) = vault.oraclePrice();
        int24 _oracleTick = TickMath.getTickAtSqrtPrice(_sqrtFromPrice(_priceX96));
        int24 _centre = (_s.baseLower + _s.baseUpper) / 2;
        assertLe(_abs(_centre - _oracleTick), 2, "centred");
        assertEq(_s.baseUpper - _s.baseLower, 1400, "width");
        assertFalse(_s.isCopy);
        assertEq(vault.firstWithHallmark(_s.hallmark), id);
        _assertClaimsMatchBooks();
    }

    function test_forge_identicalConfigIsLabelledCopy() public {
        uint256 _copy = _forge(carol, _config(700, 200_000), 1 ether, 3000e6);
        IPoolsmithVault.Strategy memory _s = vault.getStrategy(_copy);
        assertTrue(_s.isCopy);
        assertEq(vault.firstWithHallmark(_s.hallmark), id);
        _assertClaimsMatchBooks();
    }

    function test_forge_nameIsEmittedButNotPartOfTheHallmark() public {
        IPoolsmithVault.StrategyConfig memory _c = _config(700, 200_000);
        vm.deal(carol, 1 ether);
        usdc.mint(carol, 3000e6);
        vm.startPrank(carol);
        usdc.approve(address(vault), 3000e6);
        vm.recordLogs();
        uint256 _copy = vault.forge{value: 1 ether}(_c, 3000e6, 0, "Another name");
        vm.stopPrank();

        bytes32 _sig = IPoolsmithVault.StrategyForged.selector;
        Vm.Log[] memory _logs = vm.getRecordedLogs();
        bool _found;
        for (uint256 _i; _i < _logs.length; _i++) {
            if (_logs[_i].topics[0] != _sig) continue;
            _found = true;
            (bytes32 _hallmark, bool _isCopy,, string memory _name) =
                abi.decode(_logs[_i].data, (bytes32, bool, IPoolsmithVault.StrategyConfig, string));
            assertEq(_name, "Another name");
            assertEq(_hallmark, vault.getStrategy(id).hallmark);
            assertTrue(_isCopy);
        }
        assertTrue(_found, "event");
        // The first strategy was forged under another name, yet the same rules give the same hallmark.
        assertEq(vault.getStrategy(_copy).hallmark, vault.getStrategy(id).hallmark);
        assertTrue(vault.getStrategy(_copy).isCopy);
    }

    /// @notice The name is never stored: forging the same rules under an empty name and under a long one writes the
    ///         same storage slots, and both succeed
    function test_forge_nameIsNeverStored() public {
        IPoolsmithVault.StrategyConfig memory _c = _config(700, 200_000);
        bytes memory _long = new bytes(4096);
        for (uint256 _i; _i < _long.length; _i++) {
            _long[_i] = "a";
        }
        bytes32[] memory _emptyWrites = _forgeWrites(_c, "");
        bytes32[] memory _longWrites = _forgeWrites(_c, string(_long));
        assertEq(keccak256(abi.encode(_emptyWrites)), keccak256(abi.encode(_longWrites)));
    }

    function _forgeWrites(IPoolsmithVault.StrategyConfig memory _c, string memory _name)
        internal
        returns (bytes32[] memory _writes)
    {
        uint256 _snapshot = vm.snapshotState();
        vm.deal(carol, 1 ether);
        usdc.mint(carol, 3000e6);
        vm.startPrank(carol);
        usdc.approve(address(vault), 3000e6);
        vm.record();
        vault.forge{value: 1 ether}(_c, 3000e6, 0, _name);
        (, _writes) = vm.accesses(address(vault));
        vm.stopPrank();
        vm.revertToState(_snapshot);
    }

    function test_reforge_onlyBySmith() public {
        IPoolsmithVault.StrategyConfig memory _c = _config(1000, 100_000);
        vm.deal(carol, 1 ether);
        vm.prank(carol);
        vm.expectRevert(IPoolsmithVault.PoolsmithVault_NotSmith.selector);
        vault.forge{value: 1 ether}(_c, 3000e6, id, "Child");

        vm.deal(smith, 1 ether);
        usdc.mint(smith, 3000e6);
        vm.startPrank(smith);
        usdc.approve(address(vault), 3000e6);
        uint256 _child = vault.forge{value: 1 ether}(_c, 3000e6, id, "Child");
        vm.stopPrank();
        assertEq(vault.getStrategy(_child).parent, id);
    }

    function test_deposit_withdraw_roundTripNeverGainsAndChargesNoRoyalty() public {
        uint256 _ethBefore = bob.balance;
        (uint256 _shares, uint256 _a0, uint256 _a1) = _deposit(bob, id, 2 ether, 10_000e6);
        assertGt(_shares, 0);
        assertLe(_a0, 2 ether);
        assertEq(bob.balance, _ethBefore + 2 ether - _a0, "unused ETH refunded");
        _assertClaimsMatchBooks();

        vm.roll(block.number + 1);
        vm.prank(bob);
        IPoolsmithVault.WithdrawResult memory _r = vault.withdraw(id, _shares, 0, 0, bob);
        assertLe(_r.payout0, _a0, "no ETH gain from rounding");
        assertLe(_r.payout1, _a1, "no USDC gain from rounding");
        assertApproxEqAbs(_r.payout0, _a0, 1e6, "ETH back");
        assertApproxEqAbs(_r.payout1, _a1, 10, "USDC back");
        assertEq(_r.royalty0 + _r.royalty1, 0, "no royalty without gain");
        _assertClaimsMatchBooks();
    }

    function test_withdraw_sameBlockReverts() public {
        (uint256 _shares,,) = _deposit(bob, id, 1 ether, 5000e6);
        vm.prank(bob);
        vm.expectRevert(IPoolsmithVault.PoolsmithVault_SameBlock.selector);
        vault.withdraw(id, _shares, 0, 0, bob);
    }

    function test_poke_revertsWithoutDrift() public {
        _advance(2 hours);
        vm.expectRevert(IPoolsmithVault.PoolsmithVault_RebalanceNotAllowed.selector);
        vault.poke(id);
    }

    function test_poke_rebalancesAfterOracleMoveAndSettles() public {
        IPoolsmithVault.Strategy memory _before = vault.getStrategy(id);
        _advance(2 hours);
        _setEthPrice(3300e8); // about +953 ticks, beyond the 350-tick trigger
        _arbToOracle();
        vm.roll(block.number + 1);

        vm.prank(keeper);
        vault.poke(id);

        IPoolsmithVault.Strategy memory _after = vault.getStrategy(id);
        assertGt(_after.baseLower, _before.baseLower, "moved up");
        assertEq(_after.floorLiquidity, _before.floorLiquidity, "floor never moves");
        assertEq(_after.baseUpper - _after.baseLower, 1400, "same width");
        _assertClaimsMatchBooks();

        // Cooldown now forbids another rebalance.
        _setEthPrice(3600e8);
        _arbToOracle();
        vm.roll(block.number + 1);
        vm.expectRevert(IPoolsmithVault.PoolsmithVault_RebalanceNotAllowed.selector);
        vault.poke(id);
    }

    function test_poke_refusesWhenPoolPriceOutsideBand() public {
        _advance(2 hours);
        _setEthPrice(3300e8);
        // No arbitrage: the pool still sits at 3000 while the oracle says 3300.
        vm.expectRevert(IPoolsmithVault.PoolsmithVault_PriceOutsideBand.selector);
        vault.poke(id);
    }

    function test_royalty_chargedOnlyOnGainOverHolding() public {
        (uint256 _shares, uint256 _a0, uint256 _a1) = _deposit(bob, id, 2 ether, 6000e6);

        // Round-trip flow at a constant oracle price earns fees and leaves the price where it was.
        for (uint256 _i; _i < 20; _i++) {
            vm.roll(block.number + 1);
            _swap(true, 3 ether, 0);
            vm.roll(block.number + 1);
            _arbToOracle();
        }
        vm.roll(block.number + 1);

        vm.prank(bob);
        IPoolsmithVault.WithdrawResult memory _r = vault.withdraw(id, _shares, 0, 0, bob);

        uint256 _held = _value(_a0, _a1);
        uint256 _gross = _value(_r.payout0 + _r.royalty0, _r.payout1 + _r.royalty1);
        assertGt(_gross, _held, "fees beat holding");
        uint256 _royalty = _value(_r.royalty0, _r.royalty1);
        // 20% of the gain, within rounding of the token split.
        assertApproxEqAbs(_royalty, (_gross - _held) * 200_000 / 1e6, 2, "royalty is 20% of gain");

        (uint256 _r0, uint256 _r1) = vault.royaltiesOf(smith);
        assertEq(_r0, _r.royalty0);
        assertEq(_r1, _r.royalty1);
        _assertClaimsMatchBooks();

        uint256 _ethBefore = smith.balance;
        vm.prank(smith);
        vault.claimRoyalties(smith);
        assertEq(smith.balance, _ethBefore + _r0);
        assertEq(usdc.balanceOf(smith), _r1);
        _assertClaimsMatchBooks();
    }

    function test_retire_blocksDepositsNotWithdrawals() public {
        (uint256 _shares,,) = _deposit(bob, id, 1 ether, 5000e6);
        vm.prank(carol);
        vm.expectRevert(IPoolsmithVault.PoolsmithVault_NotSmith.selector);
        vault.retire(id);

        vm.prank(smith);
        vault.retire(id);
        vm.deal(carol, 1 ether);
        vm.prank(carol);
        vm.expectRevert(IPoolsmithVault.PoolsmithVault_Retired.selector);
        vault.deposit{value: 1 ether}(id, 0, 0);

        vm.roll(block.number + 1);
        vm.prank(bob);
        vault.withdraw(id, _shares, 0, 0, bob);
        _assertClaimsMatchBooks();
    }

    function test_hook_refusesOutsideLiquidityAndDonations() public {
        PoolModifyLiquidityTest _lp = new PoolModifyLiquidityTest(manager);
        vm.deal(address(this), 1 ether);
        vm.expectRevert();
        _lp.modifyLiquidity{value: 1 ether}(
            key, ModifyLiquidityParams({tickLower: -887270, tickUpper: 887270, liquidityDelta: 1e9, salt: 0}), ""
        );

        PoolDonateTest _donor = new PoolDonateTest(manager);
        vm.expectRevert();
        _donor.donate{value: 1 ether}(key, 1 ether, 0, "");
    }

    function test_hook_onlyVaultInitialises() public {
        vm.expectRevert();
        manager.initialize(key, TickMath.getSqrtPriceAtTick(0));
    }

    function _abs(int24 _x) internal pure returns (int24) {
        return _x < 0 ? -_x : _x;
    }
}
