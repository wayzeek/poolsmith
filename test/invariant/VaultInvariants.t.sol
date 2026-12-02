// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {console} from "forge-std/console.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Position} from "@uniswap/v4-core/src/libraries/Position.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

import {IPoolsmithVault} from "../../src/interfaces/IPoolsmithVault.sol";
import {IntegrationBase} from "../integration/IntegrationBase.sol";

/// @notice Drives random activity against the vault; exposed functions are the fuzzer's actions
contract VaultHandler {
    VaultInvariantsTest internal immutable T;

    constructor(VaultInvariantsTest _t) {
        T = _t;
    }

    function deposit(uint256 _actor, uint256 _strategy, uint256 _eth, uint256 _usdc) external {
        T.h_deposit(_actor, _strategy, _eth, _usdc);
    }

    function withdraw(uint256 _actor, uint256 _strategy, uint256 _fraction) external {
        T.h_withdraw(_actor, _strategy, _fraction);
    }

    function swap(bool _zeroForOne, uint256 _amount) external {
        T.h_swap(_zeroForOne, _amount);
    }

    function moveOracle(int256 _bps) external {
        T.h_moveOracle(_bps);
    }

    function poke(uint256 _strategy) external {
        T.h_poke(_strategy);
    }

    function claim(uint256 _smith) external {
        T.h_claim(_smith);
    }

    function arbWithAutopilot(uint256 _pick) external {
        T.h_arbWithAutopilot(_pick);
    }
}

/// forge-config: default.invariant.fail-on-revert = true
contract VaultInvariantsTest is IntegrationBase {
    using StateLibrary for IPoolManager;

    VaultHandler internal handler;
    /// @notice Ghost counters of actions that succeeded, to check the run exercised the vault
    uint256 public okDeposits;
    uint256 public okWithdrawals;
    uint256 public okPokes;
    uint256 public okSwaps;
    uint256 public okAutopilot;
    /// @notice Autopilot swaps made while the first strategy was due by its own rules
    uint256 public dueAttempts;
    /// @notice Autopilot swaps made before anything else touched the pool, and how many of them re-centred
    uint256 public cleanAttempts;
    uint256 public cleanRecentred;
    /// @notice Set by every other action: after it the strategies may be out of range or unfunded, and autopilot
    ///         rightly skips them, so only the first, clean attempt of a run is held to account
    bool internal dirty;
    address[] internal actors;
    uint256[] internal ids;

    function setUp() public override {
        super.setUp();
        ids.push(_forge(smith, _config(700, 200_000), 10 ether, 30_000e6));
        ids.push(_forge(carol, _config(4000, 100_000), 5 ether, 20_000e6));
        actors.push(bob);
        actors.push(makeAddr("dave"));
        actors.push(smith);

        vm.roll(block.number + 1);
        handler = new VaultHandler(this);
        targetContract(address(handler));
    }

    /*//////////////////////////////////////////////////////////////
                                ACTIONS
    //////////////////////////////////////////////////////////////*/

    function h_deposit(uint256 _actor, uint256 _strategy, uint256 _eth, uint256 _usdc) external {
        dirty = true;
        address _who = actors[_actor % actors.length];
        uint256 _id = ids[_strategy % ids.length];
        _eth = bound(_eth, 1e12, 50 ether);
        _usdc = bound(_usdc, 1e4, 150_000e6);
        vm.deal(_who, _who.balance + _eth);
        usdc.mint(_who, _usdc);
        vm.startPrank(_who);
        usdc.approve(address(vault), _usdc);
        try vault.deposit{value: _eth}(_id, _usdc, 0) {
            okDeposits++;
        } catch {}
        vm.stopPrank();
        vm.roll(block.number + 1);
    }

    function h_withdraw(uint256 _actor, uint256 _strategy, uint256 _fraction) external {
        dirty = true;
        address _who = actors[_actor % actors.length];
        uint256 _id = ids[_strategy % ids.length];
        IPoolsmithVault.Account memory _account = vault.getAccount(_id, _who);
        uint256 _shares = _account.shares;
        // Same-block withdrawals are refused by design (tested in Lifecycle); skip them here.
        if (_shares == 0 || _account.lastDepositBlock >= block.number) return;
        _shares = _shares * bound(_fraction, 1, 100) / 100;
        if (_shares == 0) return;
        vm.prank(_who);
        vault.withdraw(_id, _shares, 0, 0, _who);
        okWithdrawals++;
    }

    function h_swap(bool _zeroForOne, uint256 _amount) external {
        dirty = true;
        _amount = _zeroForOne ? bound(_amount, 1e12, 20 ether) : bound(_amount, 1e4, 60_000e6);
        try this.swapExternal(_zeroForOne, _amount) {
            okSwaps++;
        } catch {}
        vm.roll(block.number + 1);
    }

    function swapExternal(bool _zeroForOne, uint256 _amount) external {
        _swap(_zeroForOne, _amount, 0);
    }

    function h_moveOracle(int256 _bps) external {
        dirty = true;
        _bps = bound(_bps, -1500, 1500);
        uint256 _price = uint256(ethUsd.answer());
        _price = uint256(int256(_price) + int256(_price) * _bps / 10_000);
        if (_price < 500e8 || _price > 20_000e8) return;
        vm.warp(block.timestamp + 30 minutes);
        vm.roll(block.number + 1);
        _setEthPrice(_price);
        try this.arbExternal() {} catch {}
        vm.roll(block.number + 1);
    }

    function arbExternal() external {
        _arbToOracle();
    }

    function h_poke(uint256 _strategy) external {
        dirty = true;
        uint256 _id = ids[_strategy % ids.length];
        _advance(1 hours);
        try this.arbExternal() {} catch {}
        vm.roll(block.number + 1);
        vm.prank(keeper);
        try vault.poke(_id) {
            okPokes++;
        } catch {}
    }

    /// @notice Sets up a due strategy on purpose and then lands the pool on the oracle with a swap that offers the
    ///         strategies to the pool, with one, two or reversed ids. Trading first earns fees on both sides, so a
    ///         keeper budget exists in either reward currency; the oracle then runs 10% away and two hours pass.
    ///         Whatever autopilot does, the swap must still succeed and the books must balance. `afterInvariant` insists
    ///         that the first such swap of a run, on a state nothing else has disturbed, re-centred its strategy, so
    ///         the run cannot pass without the autopilot having worked
    function h_arbWithAutopilot(uint256 _pick) external {
        try this.swapExternal(true, 2 ether) {} catch {}
        vm.roll(block.number + 1);
        try this.swapExternal(false, 6000e6) {} catch {}
        vm.roll(block.number + 1);

        uint256 _price = uint256(ethUsd.answer());
        _price = _pick % 2 == 0 ? _price * 110 / 100 : _price * 90 / 100;
        if (_price < 500e8 || _price > 20_000e8) _price = 3000e8;
        _advance(2 hours);
        _setEthPrice(_price);
        vm.roll(block.number + 1);

        (uint256 _priceX96,) = vault.oraclePrice();
        uint160 _target = _sqrtFromPrice(_priceX96);
        (uint160 _current,,,) = IPoolManager(address(manager)).getSlot0(poolId);
        if (_target == _current) return;
        bytes memory _data = _pick % 3 == 0
            ? abi.encodePacked(ids[0])
            : _pick % 3 == 1 ? abi.encodePacked(ids[0], ids[1]) : abi.encodePacked(ids[1], ids[0]);
        bool _due = vault.isDue(ids[0]);
        bool _clean = !dirty;
        dirty = true;
        uint256 _before = vault.getStrategy(ids[0]).lastRebalance + vault.getStrategy(ids[1]).lastRebalance;
        uint256 _snap = vm.snapshotState();
        try this.autopilotArbExternal(_target < _current, _target, _data) {
            okSwaps++;
            uint256 _after = vault.getStrategy(ids[0]).lastRebalance + vault.getStrategy(ids[1]).lastRebalance;
            if (_after != _before) okAutopilot++;
            if (_due) dueAttempts++;
            if (_clean && _due) {
                cleanAttempts++;
                if (_after != _before) cleanRecentred++;
            }
        } catch {
            // A swap may fail for its own reasons (the trader's funds, the price limit). Autopilot must not be one:
            // the same swap without ids has to fail too.
            vm.revertToState(_snap);
            try this.autopilotArbExternal(_target < _current, _target, "") {
                revert("autopilot reverted a swap that works without it");
            } catch {}
        }
        vm.roll(block.number + 1);
    }

    function autopilotArbExternal(bool _zeroForOne, uint160 _target, bytes memory _data) external {
        _swapExact(_zeroForOne, -int256(_zeroForOne ? uint256(1_000 ether) : 3_000_000e6), _target, _data, 6_000_000);
    }

    function h_claim(uint256 _smith) external {
        dirty = true;
        address _who = _smith % 2 == 0 ? smith : carol;
        vm.prank(_who);
        vault.claimRoyalties(_who);
    }

    /// @notice The handler's autopilot action, run first on a clean state, does re-centre: the check in
    ///         `afterInvariant` is not vacuous
    function test_handlerAutopilotAction_recentresOnACleanState() public {
        this.h_arbWithAutopilot(0);
        assertEq(cleanAttempts, 1, "the attempt was clean and due");
        assertEq(cleanRecentred, 1, "and it re-centred");
        this.afterInvariant();
    }

    /// @notice Reports how much of each action actually happened in the run
    function afterInvariant() external view {
        console.log("deposits", okDeposits);
        console.log("withdrawals", okWithdrawals);
        console.log("swaps", okSwaps);
        console.log("pokes", okPokes);
        console.log("swaps that re-centred a strategy", okAutopilot);
        console.log("autopilot swaps with a strategy due", dueAttempts);
        console.log("clean autopilot swaps / re-centred", cleanAttempts, cleanRecentred);
        // Guards against a regression: whenever a run's first autopilot swap lands on a state nothing else has
        // disturbed, it must have re-centred the strategy it was offered. A run that never reaches that state passes
        // this check trivially; test_handlerAutopilotAction_recentresOnACleanState covers the action directly.
        assertEq(cleanRecentred, cleanAttempts, "a clean, due strategy offered to the pool was not re-centred");
    }

    /*//////////////////////////////////////////////////////////////
                              INVARIANTS
    //////////////////////////////////////////////////////////////*/

    /// @notice Claims held always equal the sum of idle balances, keeper budgets and royalties
    function invariant_claimsMatchBooks() public view {
        _assertClaimsMatchBooks();
    }

    /// @notice The reward claims pass through the hook within a swap and never rest there
    function invariant_hookHoldsNoClaims() public view {
        assertEq(manager.balanceOf(address(hook), 0), 0, "hook ETH claims");
        assertEq(manager.balanceOf(address(hook), uint256(uint160(address(usdc)))), 0, "hook USDC claims");
        assertEq(address(hook).balance, 0, "hook ETH");
    }

    /// @notice The vault never holds loose tokens between transactions
    function invariant_noLooseTokens() public view {
        assertEq(address(vault).balance, 0, "loose ETH");
        assertEq(usdc.balanceOf(address(vault)), 0, "loose USDC");
    }

    /// @notice Each strategy's recorded liquidity matches the PoolManager's, so no strategy's liquidity leaks to
    ///         another, and every floor stays positive
    function invariant_positionsMatchPoolManager() public view {
        for (uint256 _i; _i < ids.length; _i++) {
            uint256 _id = ids[_i];
            IPoolsmithVault.Strategy memory _s = vault.getStrategy(_id);
            assertGt(_s.floorLiquidity, 0, "floor positive");
            int24 _min = TickMath.minUsableTick(2);
            int24 _max = TickMath.maxUsableTick(2);
            assertEq(_liquidityOf(_id, 0, _min, _max), _s.floorLiquidity, "floor");
            assertEq(_liquidityOf(_id, 1, _s.baseLower, _s.baseUpper), _s.baseLiquidity, "base");
            if (_s.limitLiquidity != 0) {
                assertEq(_liquidityOf(_id, 2, _s.limitLower, _s.limitUpper), _s.limitLiquidity, "limit");
            }
        }
    }

    /// @notice Shares outstanding are the locked seed shares plus what accounts hold
    function invariant_sharesAddUp() public view {
        for (uint256 _i; _i < ids.length; _i++) {
            uint256 _id = ids[_i];
            uint256 _sum = vault.LOCKED_SHARES();
            for (uint256 _j; _j < actors.length; _j++) {
                _sum += vault.getAccount(_id, actors[_j]).shares;
            }
            _sum += vault.getAccount(_id, carol).shares;
            assertEq(vault.getStrategy(_id).totalShares, _sum, "shares");
        }
    }

    function _liquidityOf(uint256 _id, uint8 _kind, int24 _lower, int24 _upper) internal view returns (uint128) {
        bytes32 _positionKey =
            Position.calculatePositionKey(address(vault), _lower, _upper, keccak256(abi.encode(_id, _kind)));
        return IPoolManager(address(manager)).getPositionLiquidity(poolId, _positionKey);
    }
}
