// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {console} from "forge-std/console.sol";

import {IPoolsmithVault} from "../../src/interfaces/IPoolsmithVault.sol";
import {IntegrationBase} from "./IntegrationBase.sol";

/// @notice Measures POKE_GAS_OVERHEAD: the gas a poke transaction spends that the in-contract meter cannot see
contract PokeGasTest is IntegrationBase {
    /// @notice Calldata gas of poke(uint256): 4-byte selector plus a 32-byte id that is mostly zero bytes
    uint256 internal constant POKE_CALLDATA_GAS = 4 * 16 + 31 * 4 + 16;
    uint256 internal constant INTRINSIC_GAS = 21_000;
    uint256 internal constant COLD_ACCOUNT_ACCESS = 2600;

    function test_rewardCoversWholeTransaction() public {
        uint256 _id = _forge(smith, _config(700, 200_000), 10 ether, 30_000e6);
        _deposit(bob, _id, 5 ether, 20_000e6);
        // Earn fees so the keeper budget can pay.
        for (uint256 _i; _i < 30; _i++) {
            vm.roll(block.number + 1);
            _swap(true, 5 ether, 0);
            vm.roll(block.number + 1);
            _arbToOracle();
        }
        _advance(2 hours);
        _setEthPrice(3300e8);
        _arbToOracle();
        vm.roll(block.number + 1);
        vm.fee(1);
        vm.deal(keeper, 1 ether); // a working keeper's account already exists

        uint256 _keeperBefore = keeper.balance;
        vm.prank(keeper);
        vault.poke(_id);
        Vm.Gas memory _gas = vm.lastCallGas();
        uint256 _reward = keeper.balance - _keeperBefore;

        // What the keeper is charged: intrinsic and calldata gas plus execution, less the capped refund. The test
        // contract's call to the vault pays a cold account access a real transaction's target does not.
        uint256 _gross = INTRINSIC_GAS + POKE_CALLDATA_GAS + _gas.gasTotalUsed - COLD_ACCOUNT_ACCESS;
        uint256 _refunded = _gas.gasRefunded > 0 ? uint256(int256(_gas.gasRefunded)) : 0;
        uint256 _refund = _refunded < _gross / 5 ? _refunded : _gross / 5;
        uint256 _charged = _gross - _refund;
        console.log("execution gas", _gas.gasTotalUsed);
        console.log("refund       ", _refunded);
        console.log("charged gas  ", _charged);
        console.log("reward (gas) ", _reward);
        assertGt(vault.getStrategy(_id).budget0, 0, "budget did not cap the reward");
        console.log("gross gas    ", _gross);
        // At a base fee of 1 wei the reward is the metered gas plus the overhead. It covers the transaction's gas
        // before refunds to within 1%; the refund, at most a fifth of the gas, is the caller's margin.
        assertGe(_reward, _charged, "reward covers the charged gas");
        assertApproxEqRel(_reward, _gross, 0.01e18, "reward matches gas before refunds");
        assertTrue(vault.getStrategy(_id).baseLower != 0);
    }
}
