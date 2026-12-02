// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {IPoolsmithVault} from "../../src/interfaces/IPoolsmithVault.sol";
import {IntegrationBase} from "./IntegrationBase.sol";

contract OracleAndRulesTest is IntegrationBase {
    uint256 internal id;

    function setUp() public override {
        super.setUp();
        IPoolsmithVault.StrategyConfig memory _c = _config(700, 200_000);
        _c.maxRebalancesPerDay = 2;
        id = _forge(smith, _c, 10 ether, 30_000e6);
    }

    /*//////////////////////////////////////////////////////////////
                                ORACLE
    //////////////////////////////////////////////////////////////*/

    function test_withdraw_worksWhenFeedReverts_andChargesNoRoyalty() public {
        (uint256 _shares,,) = _deposit(bob, id, 2 ether, 6000e6);
        _earnFees(10);
        ethUsd.setReverting(true);
        vm.roll(block.number + 1);
        vm.prank(bob);
        IPoolsmithVault.WithdrawResult memory _r = vault.withdraw(id, _shares, 0, 0, bob);
        assertGt(_r.payout0 + _r.payout1, 0);
        assertEq(_r.royalty0 + _r.royalty1, 0, "no price, no royalty");
        assertEq(vault.getAccount(id, bob).realised, 0, "result untouched");
        _assertClaimsMatchBooks();
    }

    function test_withdraw_staleWithinTwoHeartbeats_usesLastPrice() public {
        (uint256 _shares,,) = _deposit(bob, id, 2 ether, 6000e6);
        _earnFees(10);
        // 1.5 heartbeats since the last update: stale for pokes, still usable to price the royalty.
        vm.warp(block.timestamp + 129_600);
        vm.roll(block.number + 1);
        vm.prank(bob);
        IPoolsmithVault.WithdrawResult memory _r = vault.withdraw(id, _shares, 0, 0, bob);
        assertGt(_r.royalty0 + _r.royalty1, 0, "royalty priced at last valid price");
    }

    function test_withdraw_staleBeyondTwoHeartbeats_chargesNoRoyalty() public {
        (uint256 _shares,,) = _deposit(bob, id, 2 ether, 6000e6);
        _earnFees(10);
        vm.warp(block.timestamp + 2 * 86_400 + 1);
        vm.roll(block.number + 1);
        vm.prank(bob);
        IPoolsmithVault.WithdrawResult memory _r = vault.withdraw(id, _shares, 0, 0, bob);
        assertEq(_r.royalty0 + _r.royalty1, 0);
    }

    function test_poke_refusesStaleOracle() public {
        vm.warp(block.timestamp + 86_401);
        vm.expectRevert(IPoolsmithVault.PoolsmithVault_StaleOracle.selector);
        vault.poke(id);
    }

    /*//////////////////////////////////////////////////////////////
                           REBALANCE RULES
    //////////////////////////////////////////////////////////////*/

    function test_poke_dailyLimitAndCooldown() public {
        uint256 _price = 3000e8;
        // The forge counts as the first rebalance of the day; one more fits in the 24-hour window.
        _price = _moveAndPoke(_price, true);
        _price = _moveAndPoke(_price, false); // 2 hours later: third in 24 h
        // After the forge's slot ages out of the window, rebalancing resumes.
        vm.warp(block.timestamp + 20 hours);
        _price = _moveAndPoke(_price, true);
        _assertClaimsMatchBooks();
    }

    function test_poke_rewardCappedByBudget_andBudgetPaidOutOnExit() public {
        (uint256 _shares,,) = _deposit(bob, id, 2 ether, 6000e6);
        _earnFees(10);
        // A base fee high enough that the gas cost exceeds the whole budget.
        vm.fee(1000 gwei);
        _advance(2 hours);
        _setEthPrice(3300e8);
        _arbToOracle();
        vm.roll(block.number + 1);
        vm.deal(keeper, 1 ether);
        uint256 _before = keeper.balance;
        vm.prank(keeper);
        vault.poke(id);
        IPoolsmithVault.Strategy memory _s = vault.getStrategy(id);
        assertGt(keeper.balance - _before, 0, "paid in ETH");
        assertEq(_s.budget0, 0, "ETH budget used first");
        assertGt(usdc.balanceOf(keeper), 0, "USDC budget covers the rest");
        _assertClaimsMatchBooks();

        // Earn a fresh budget, then show that a full exit takes its pro-rata share of it.
        vm.fee(1 gwei);
        _earnFees(10);
        vm.roll(block.number + 1);
        vm.prank(bob);
        vault.withdraw(id, _shares, 0, 0, bob);
        IPoolsmithVault.Strategy memory _after = vault.getStrategy(id);
        assertGt(_after.budget0 + _after.budget1, 0, "remaining holders keep theirs");
        _assertClaimsMatchBooks();
    }

    /*//////////////////////////////////////////////////////////////
                                CONFIG
    //////////////////////////////////////////////////////////////*/

    function test_forge_rejectsInvalidConfigs() public {
        IPoolsmithVault.StrategyConfig memory _c = _config(700, 200_000);
        _c.trigger = 1; // below one tick spacing: a rebalance might not move the range
        _expectInvalid(_c);
        _c = _config(701, 200_000); // not a multiple of the spacing
        _expectInvalid(_c);
        _c = _config(700, 200_000);
        _c.floorShareE6 = 0;
        _expectInvalid(_c);
        _c = _config(700, 200_000);
        _c.keeperShareE6 = 1e6;
        _expectInvalid(_c);
        _c = _config(700, 1e6 + 1);
        _expectInvalid(_c);
        _c = _config(700, 200_000);
        _c.maxRebalancesPerDay = 0;
        _expectInvalid(_c);
    }

    function test_withdraw_toAnotherRecipient() public {
        (uint256 _shares,,) = _deposit(bob, id, 1 ether, 3000e6);
        vm.roll(block.number + 1);
        vm.prank(bob);
        IPoolsmithVault.WithdrawResult memory _r = vault.withdraw(id, _shares, 0, 0, carol);
        assertEq(carol.balance, _r.payout0);
        assertEq(usdc.balanceOf(carol), _r.payout1);
    }

    function test_cancelNonce() public {
        vm.prank(bob);
        vault.cancelNonce(42);
        assertTrue(vault.nonceUsed(bob, 42));
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function _expectInvalid(IPoolsmithVault.StrategyConfig memory _c) internal {
        vm.deal(carol, 1 ether);
        vm.prank(carol);
        vm.expectRevert(IPoolsmithVault.PoolsmithVault_InvalidConfig.selector);
        vault.forge{value: 1 ether}(_c, 3000e6, 0, "Test");
    }

    function _earnFees(uint256 _rounds) internal {
        for (uint256 _i; _i < _rounds; _i++) {
            vm.roll(block.number + 1);
            _swap(true, 3 ether, 0);
            vm.roll(block.number + 1);
            _arbToOracle();
        }
    }

    /// @notice Waits out the cooldown, moves the oracle about 10% and pokes, expecting success or the daily limit
    function _moveAndPoke(uint256 _price, bool _expectOk) internal returns (uint256) {
        _advance(2 hours);
        _price = _price * 110 / 100;
        _setEthPrice(_price);
        _arbToOracle();
        vm.roll(block.number + 1);
        if (!_expectOk) vm.expectRevert(IPoolsmithVault.PoolsmithVault_RebalanceNotAllowed.selector);
        vault.poke(id);
        return _price;
    }
}
