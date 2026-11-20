// SPDX-License-Identifier: MIT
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
        uint256 _id = ids[_strategy % ids.length];
        _advance(1 hours);
        try this.arbExternal() {} catch {}
        vm.roll(block.number + 1);
        vm.prank(keeper);
        try vault.poke(_id) {
            okPokes++;
        } catch {}
    }

    function h_claim(uint256 _smith) external {
        address _who = _smith % 2 == 0 ? smith : carol;
        vm.prank(_who);
        vault.claimRoyalties(_who);
    }

    /// @notice Reports how much of each action actually happened in the run
    function afterInvariant() external view {
        console.log("deposits", okDeposits);
        console.log("withdrawals", okWithdrawals);
        console.log("swaps", okSwaps);
        console.log("pokes", okPokes);
    }

    /*//////////////////////////////////////////////////////////////
                              INVARIANTS
    //////////////////////////////////////////////////////////////*/

    /// @notice Claims held always equal the sum of idle balances, keeper budgets and royalties
    function invariant_claimsMatchBooks() public view {
        _assertClaimsMatchBooks();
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
