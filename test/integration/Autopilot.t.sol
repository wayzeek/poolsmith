// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {console} from "forge-std/console.sol";
import {Vm} from "forge-std/Vm.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {IPoolsmithHook} from "../../src/interfaces/IPoolsmithHook.sol";
import {IPoolsmithVault} from "../../src/interfaces/IPoolsmithVault.sol";
import {IPoolsmithZapCallback} from "../../src/interfaces/IPoolsmithZapCallback.sol";
import {AutopilotLib} from "../../src/libraries/AutopilotLib.sol";
import {IntegrationBase} from "./IntegrationBase.sol";

/// @notice Stands in for a zapper whose withdrawal callback swaps with strategy ids in its hookData, from inside the
///         vault's own operation
contract ReentrantSwapper is IPoolsmithZapCallback {
    AutopilotTest internal immutable T;
    bytes internal hookData;

    constructor(AutopilotTest _t, bytes memory _hookData) {
        T = _t;
        hookData = _hookData;
    }

    function onPoolsmithWithdraw(uint256, uint256, address, address _recipient, bytes calldata) external {
        T.swapForReentrancy{value: 0.0001 ether}(hookData);
        (bool _ok,) = _recipient.call{value: address(this).balance}("");
        require(_ok);
    }

    receive() external payable {}
}

/// @notice The pool runs the strategies: a swap that carries strategy ids re-centres the due ones and pays the swapper
contract AutopilotTest is IntegrationBase {
    using StateLibrary for IPoolManager;

    /// @notice A swap far smaller than the pool, so it stays inside the no-arbitrage band
    uint256 internal constant DUST_ETH = 0.0001 ether;
    uint256 internal constant DUST_USDC = 0.3e6;
    uint256 internal constant ROOMY_GAS = 6_000_000;

    uint256 internal id1;
    uint256 internal id2;

    function setUp() public override {
        super.setUp();
        // A cheap base fee keeps the reward below a dust swap's output; the cap has its own test.
        vm.fee(1e6);
        id1 = _forge(smith, _config(700, 200_000), 10 ether, 30_000e6);
        id2 = _forge(carol, _config(800, 100_000), 5 ether, 20_000e6);
        vm.roll(block.number + 1);
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function _ids(uint256 _a, uint256 _b) internal pure returns (bytes memory) {
        return abi.encodePacked(_a, _b);
    }

    function _ids(uint256 _a) internal pure returns (bytes memory) {
        return abi.encodePacked(_a);
    }

    /// @notice Fees in the books so keeper budgets can pay a reward
    function _earnFees() internal {
        for (uint256 _i; _i < 20; _i++) {
            vm.roll(block.number + 1);
            _swap(true, 3 ether, 0);
            vm.roll(block.number + 1);
            _arbToOracle();
        }
    }

    /// @notice Moves the oracle far enough to put both strategies past their trigger and the pool back on it
    function _makeDue() internal {
        _earnFees();
        _advance(2 hours);
        _setEthPrice(3300e8);
        _arbToOracle();
        vm.roll(block.number + 1);
    }

    function _dustSwap(bool _zeroForOne, bool _exactIn, bytes memory _hookData, uint256 _gas)
        internal
        returns (BalanceDelta)
    {
        uint256 _amount = _zeroForOne == _exactIn ? DUST_ETH : DUST_USDC;
        return _swapExact(_zeroForOne, _exactIn ? -int256(_amount) : int256(_amount), 0, _hookData, _gas);
    }

    function _unspecifiedIsCurrency0(bool _zeroForOne, bool _exactIn) internal pure returns (bool) {
        return _exactIn != _zeroForOne;
    }

    /// @notice Rebalanced events in a log set: how many, and the rewards they report
    function _rebalances(Vm.Log[] memory _logs)
        internal
        view
        returns (uint256 _count, uint256 _reward0, uint256 _reward1)
    {
        for (uint256 _i; _i < _logs.length; _i++) {
            if (_logs[_i].emitter != address(vault) || _logs[_i].topics[0] != IPoolsmithVault.Rebalanced.selector) {
                continue;
            }
            (,,,,, uint256 _r0, uint256 _r1) =
                abi.decode(_logs[_i].data, (int24, int24, int24, int24, int24, uint256, uint256));
            _count++;
            _reward0 += _r0;
            _reward1 += _r1;
        }
    }

    function _hookEvents(Vm.Log[] memory _logs) internal view returns (uint256 _settled, uint256 _failed) {
        for (uint256 _i; _i < _logs.length; _i++) {
            if (_logs[_i].emitter != address(hook)) continue;
            if (_logs[_i].topics[0] == IPoolsmithHook.AutopilotSettled.selector) _settled++;
            if (_logs[_i].topics[0] == IPoolsmithHook.AutopilotFailed.selector) _failed++;
        }
    }

    function _assertNoStrandedClaims() internal view {
        assertEq(manager.balanceOf(address(hook), 0), 0, "hook holds no ETH claims");
        assertEq(manager.balanceOf(address(hook), uint256(uint160(address(usdc)))), 0, "hook holds no USDC claims");
        _assertClaimsMatchBooks();
    }

    /// @notice Runs the same swap with and without ids from the same state and compares the two
    /// @return _rewardPaid What the swapper gained in its unspecified currency
    function _checkKind(bool _zeroForOne, bool _exactIn) internal returns (uint256 _rewardPaid) {
        _makeDue();
        int24 _before1 = vault.getStrategy(id1).baseLower;
        uint256 _snap = vm.snapshotState();
        BalanceDelta _plain = _dustSwap(_zeroForOne, _exactIn, "", 0);
        vm.revertToState(_snap);

        vm.recordLogs();
        BalanceDelta _auto = _dustSwap(_zeroForOne, _exactIn, _ids(id1, id2), ROOMY_GAS);
        Vm.Log[] memory _logs = vm.getRecordedLogs();

        bool _in0 = _unspecifiedIsCurrency0(_zeroForOne, _exactIn);
        (uint256 _count, uint256 _r0, uint256 _r1) = _rebalances(_logs);
        assertEq(_count, 2, "both strategies re-centred");
        assertTrue(vault.getStrategy(id1).baseLower != _before1, "id1 moved");
        assertEq(vault.getStrategy(id1).lastRebalance, block.timestamp, "id1 logged");
        assertEq(vault.getStrategy(id2).lastRebalance, block.timestamp, "id2 logged");

        // The reward is paid in the unspecified currency only.
        assertEq(_in0 ? _r1 : _r0, 0, "no reward in the specified currency");
        _rewardPaid = _in0 ? _r0 : _r1;
        assertGt(_rewardPaid, 0, "a reward was paid");

        int256 _uPlain = _in0 ? _plain.amount0() : _plain.amount1();
        int256 _uAuto = _in0 ? _auto.amount0() : _auto.amount1();
        int256 _sPlain = _in0 ? _plain.amount1() : _plain.amount0();
        int256 _sAuto = _in0 ? _auto.amount1() : _auto.amount0();
        assertEq(_sAuto, _sPlain, "the specified side is untouched");
        // Positive delta is a receipt: the swapper receives more output, or pays less input, by exactly the reward.
        assertEq(_uAuto - _uPlain, int256(_rewardPaid), "swapper is paid the reward in its own swap");
        if (_exactIn) assertGt(_uAuto, 0, "output side stays an output");
        else assertLt(_uAuto, 0, "input side stays an input");

        (uint256 _settled, uint256 _failed) = _hookEvents(_logs);
        assertEq(_settled, 1);
        assertEq(_failed, 0);
        _assertNoStrandedClaims();
    }

    /// @notice A swap with ids is skipped: it succeeds, pays the same as without ids and moves nothing
    function _assertSkipped(bool _zeroForOne, bytes memory _hookData, uint256 _gas) internal {
        (int24 _lower1, int24 _lower2) = (vault.getStrategy(id1).baseLower, vault.getStrategy(id2).baseLower);
        uint256 _snap = vm.snapshotState();
        BalanceDelta _plain = _dustSwap(_zeroForOne, true, "", 0);
        vm.revertToState(_snap);

        vm.recordLogs();
        BalanceDelta _auto = _dustSwap(_zeroForOne, true, _hookData, _gas);
        Vm.Log[] memory _logs = vm.getRecordedLogs();

        (uint256 _count,,) = _rebalances(_logs);
        assertEq(_count, 0, "nothing rebalanced");
        assertEq(BalanceDelta.unwrap(_auto), BalanceDelta.unwrap(_plain), "same swap result as without ids");
        assertEq(vault.getStrategy(id1).baseLower, _lower1, "id1 untouched");
        assertEq(vault.getStrategy(id2).baseLower, _lower2, "id2 untouched");
        (uint256 _settled,) = _hookEvents(_logs);
        assertEq(_settled, 0);
        _assertNoStrandedClaims();
    }

    /*//////////////////////////////////////////////////////////////
                         REWARD CURRENCY AND SIGN
    //////////////////////////////////////////////////////////////*/

    function test_exactIn_zeroForOne_paysRewardInUsdcOutput() public {
        _checkKind(true, true);
    }

    function test_exactIn_oneForZero_paysRewardInEthOutput() public {
        _checkKind(false, true);
    }

    function test_exactOut_zeroForOne_cutsTheEthInput() public {
        _checkKind(true, false);
    }

    function test_exactOut_oneForZero_cutsTheUsdcInput() public {
        _checkKind(false, false);
    }

    function test_oneId_rebalancesOnlyThatStrategy() public {
        _makeDue();
        vm.recordLogs();
        _dustSwap(true, true, _ids(id2), ROOMY_GAS);
        (uint256 _count,,) = _rebalances(vm.getRecordedLogs());
        assertEq(_count, 1);
        assertEq(vault.getStrategy(id2).lastRebalance, block.timestamp);
        assertLt(vault.getStrategy(id1).lastRebalance, block.timestamp, "id1 not offered, not moved");
        _assertNoStrandedClaims();
    }

    /// @notice A reward far above the swap's own output is cut to that output: the swapper's output doubles, the
    ///         output side stays an output, and the second candidate finds nothing left to be paid from
    function test_rewardNeverExceedsTheSwappersUnspecifiedAmount() public {
        _makeDue();
        vm.fee(1 gwei); // the owed reward is far above a dust swap's output
        assertGt(vault.getStrategy(id1).budget1 + vault.getStrategy(id1).idle1, 0);
        uint256 _snap = vm.snapshotState();
        BalanceDelta _plain = _swapExact(true, -int256(1e12), 0, "", 0);
        vm.revertToState(_snap);
        vm.recordLogs();
        BalanceDelta _auto = _swapExact(true, -int256(1e12), 0, _ids(id1, id2), ROOMY_GAS);
        (uint256 _count,, uint256 _r1) = _rebalances(vm.getRecordedLogs());
        assertEq(_count, 1, "one rebalance happened, and it used up the output the swapper could be paid from");
        assertEq(_r1, uint256(int256(_plain.amount1())), "paid exactly the swapper's own output, no more");
        assertEq(_auto.amount1(), 2 * _plain.amount1(), "output doubled, not more");
        assertEq(_auto.amount0(), _plain.amount0(), "input untouched");
        _assertNoStrandedClaims();
    }

    /*//////////////////////////////////////////////////////////////
                                 SKIPS
    //////////////////////////////////////////////////////////////*/

    function test_noHookData_isAnOrdinarySwap() public {
        _makeDue();
        _assertSkipped(true, "", 0);
    }

    function test_lowGas_skipsAutopilot() public {
        _makeDue();
        // The swap succeeds on 900k gas, which is below AUTOPILOT_MIN_GAS, and leaves the strategies alone.
        _assertSkipped(true, _ids(id1, id2), 900_000);
    }

    function test_malformedHookData_skips() public {
        _makeDue();
        _assertSkipped(true, abi.encodePacked(id1, uint8(1)), ROOMY_GAS);
        _assertSkipped(true, abi.encodePacked(id1, id2, id1), ROOMY_GAS);
    }

    function test_unknownAndDuplicateIds_areSkippedWithoutHarm() public {
        _makeDue();
        _assertSkipped(true, _ids(999, 0), ROOMY_GAS);
        vm.recordLogs();
        _dustSwap(true, true, _ids(id1, id1), ROOMY_GAS);
        (uint256 _count,,) = _rebalances(vm.getRecordedLogs());
        assertEq(_count, 1, "a repeated id runs once");
    }

    function test_staleOracle_skips() public {
        _makeDue();
        vm.warp(block.timestamp + 2 days); // past the heartbeat, with no feed update
        _assertSkipped(true, _ids(id1, id2), ROOMY_GAS);
    }

    function test_poolOutsideBand_skips() public {
        _earnFees();
        _advance(2 hours);
        _setEthPrice(3300e8); // no arbitrage: the pool still sits at the old price
        vm.roll(block.number + 1);
        _assertSkipped(false, _ids(id1, id2), ROOMY_GAS);
    }

    function test_noDrift_skips() public {
        _earnFees();
        _advance(2 hours);
        vm.roll(block.number + 1);
        _assertSkipped(true, _ids(id1, id2), ROOMY_GAS);
    }

    function test_cooldown_skips() public {
        _makeDue();
        _dustSwap(true, true, _ids(id1, id2), ROOMY_GAS);
        // Drift again, but only a minute later: the one-hour cooldown holds.
        _advance(1 minutes);
        _setEthPrice(3700e8);
        _arbToOracle();
        vm.roll(block.number + 1);
        _assertSkipped(true, _ids(id1, id2), ROOMY_GAS);
    }

    function test_dailyCap_skips() public {
        IPoolsmithVault.StrategyConfig memory _c = _config(700, 200_000);
        _c.maxRebalancesPerDay = 1;
        uint256 _capped = _forge(bob, _c, 5 ether, 15_000e6);
        vm.roll(block.number + 1);
        // The forge counts as the day's one rebalance, so wait it out before drifting.
        _advance(1 days);
        _makeDue();
        vm.recordLogs();
        _dustSwap(true, true, _ids(_capped), ROOMY_GAS);
        (uint256 _count,,) = _rebalances(vm.getRecordedLogs());
        assertEq(_count, 1, "the first one runs");

        // Past the cooldown and drifting again, but the day's one rebalance is spent.
        _advance(2 hours);
        _setEthPrice(3800e8);
        _arbToOracle();
        vm.roll(block.number + 1);
        int24 _lower = vault.getStrategy(_capped).baseLower;
        vm.recordLogs();
        _dustSwap(true, true, _ids(_capped), ROOMY_GAS);
        (_count,,) = _rebalances(vm.getRecordedLogs());
        assertEq(_count, 0, "daily cap holds");
        assertEq(vault.getStrategy(_capped).baseLower, _lower);
        _assertNoStrandedClaims();
    }

    /// @notice A swap that lands the pool on the oracle, the way an arbitrageur's does, with room for a big reward
    function test_rewardIsCappedByTheStrategiesBudget() public {
        _earnFees();
        _advance(2 hours);
        _setEthPrice(3300e8);
        vm.roll(block.number + 1);
        vm.fee(100 gwei); // a reward far above the keeper budgets
        (uint256 _priceX96,) = vault.oraclePrice();
        BalanceDelta _plain;
        uint256 _snap = vm.snapshotState();
        _plain = _swapExact(false, -int256(3_000_000e6), _sqrtFromPrice(_priceX96), "", 0);
        vm.revertToState(_snap);
        vm.recordLogs();
        BalanceDelta _auto =
            _swapExact(false, -int256(3_000_000e6), _sqrtFromPrice(_priceX96), _ids(id1, id2), ROOMY_GAS);
        (uint256 _count, uint256 _r0, uint256 _r1) = _rebalances(vm.getRecordedLogs());
        assertEq(_count, 2);
        assertEq(_r1, 0);
        assertEq(vault.getStrategy(id1).budget0, 0, "id1 budget spent to the cap");
        assertEq(vault.getStrategy(id2).budget0, 0, "id2 budget spent to the cap");
        assertEq(int256(_auto.amount0()) - int256(_plain.amount0()), int256(_r0), "paid exactly the budgets");
        _assertNoStrandedClaims();
    }

    /*//////////////////////////////////////////////////////////////
                           FAILURES NEVER REVERT
    //////////////////////////////////////////////////////////////*/

    function test_revertingRebalance_neverRevertsTheSwap() public {
        _makeDue();
        // Every liquidity change of the vault asks the hook for the pool key; make that fail.
        vm.mockCallRevert(address(hook), abi.encodeWithSelector(IPoolsmithHook.poolKey.selector), "boom");
        (int24 _lower1, int24 _lower2) = (vault.getStrategy(id1).baseLower, vault.getStrategy(id2).baseLower);
        uint256 _snap = vm.snapshotState();
        BalanceDelta _plain = _dustSwap(true, true, "", 0);
        vm.revertToState(_snap);
        vm.recordLogs();
        BalanceDelta _auto = _dustSwap(true, true, _ids(id1, id2), ROOMY_GAS);
        (uint256 _count,,) = _rebalances(vm.getRecordedLogs());
        assertEq(_count, 0);
        assertEq(BalanceDelta.unwrap(_auto), BalanceDelta.unwrap(_plain));
        assertEq(vault.getStrategy(id1).baseLower, _lower1);
        assertEq(vault.getStrategy(id2).baseLower, _lower2);
        vm.clearMockedCalls();
        _assertNoStrandedClaims();
    }

    function test_vaultReverting_hookEmitsFailureAndSwapGoesThrough() public {
        _makeDue();
        vm.mockCallRevert(address(vault), IPoolsmithVault.onSwap.selector, "boom");
        uint256 _snap = vm.snapshotState();
        BalanceDelta _plain = _dustSwap(true, true, "", 0);
        vm.revertToState(_snap);
        vm.recordLogs();
        BalanceDelta _auto = _dustSwap(true, true, _ids(id1), ROOMY_GAS);
        (, uint256 _failed) = _hookEvents(vm.getRecordedLogs());
        assertEq(_failed, 1, "failure announced");
        assertEq(BalanceDelta.unwrap(_auto), BalanceDelta.unwrap(_plain));
    }

    function test_openVaultDelta_isRefusedInsideTheTryAndTheSwapGoesThrough() public {
        _makeDue();
        // Make the vault read an open ETH delta after netting: it must abandon the whole in-swap rebalance.
        bytes32 _slot = keccak256(abi.encode(address(vault), address(0)));
        vm.mockCall(
            address(manager), abi.encodeWithSignature("exttload(bytes32)", _slot), abi.encode(bytes32(uint256(1)))
        );
        uint256 _last1 = vault.getStrategy(id1).lastRebalance;
        (int24 _lower1, int24 _lower2) = (vault.getStrategy(id1).baseLower, vault.getStrategy(id2).baseLower);
        uint256 _snap = vm.snapshotState();
        BalanceDelta _plain = _dustSwap(true, true, "", 0);
        vm.revertToState(_snap);
        vm.recordLogs();
        BalanceDelta _auto = _dustSwap(true, true, _ids(id1, id2), ROOMY_GAS);
        (, uint256 _failed) = _hookEvents(vm.getRecordedLogs());
        assertEq(_failed, 1, "autopilot abandoned");
        // (Foundry still records logs of reverted frames, so the proof that the rebalances were rolled back is state.)
        assertEq(vault.getStrategy(id1).lastRebalance, _last1, "its rebalances were rolled back with it");
        assertEq(BalanceDelta.unwrap(_auto), BalanceDelta.unwrap(_plain));
        assertEq(vault.getStrategy(id1).baseLower, _lower1);
        assertEq(vault.getStrategy(id2).baseLower, _lower2);
        vm.clearMockedCalls();
        _assertNoStrandedClaims();
    }

    /*//////////////////////////////////////////////////////////////
                                REENTRANCY
    //////////////////////////////////////////////////////////////*/

    function swapForReentrancy(bytes memory _hookData) external payable {
        // Called by ReentrantSwapper from inside withdrawFor: swap through the router as that caller.
        swapRouter.swap{value: msg.value}(
            key,
            SwapParams({
                zeroForOne: true, amountSpecified: -int256(msg.value), sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            _hookData
        );
    }

    function test_zapperReentry_skipsBecauseTheVaultIsMidOperation() public {
        (address _alice, uint256 _alicePk) = makeAddrAndKey("alice");
        _deposit(_alice, id1, 2 ether, 6000e6);
        vm.roll(block.number + 1);
        _makeDue();

        ReentrantSwapper _zap = new ReentrantSwapper(this, _ids(id1, id2));
        IPoolsmithVault.WithdrawAuthorization memory _auth = IPoolsmithVault.WithdrawAuthorization({
            strategyId: id1,
            shares: vault.getAccount(id1, _alice).shares / 2,
            outputToken: address(0),
            minOut: 0,
            recipient: _alice,
            zapper: address(_zap),
            nonce: 1,
            deadline: block.timestamp + 1 hours
        });
        bytes32 _structHash = keccak256(
            abi.encode(
                keccak256(
                    "WithdrawAuthorization(uint256 strategyId,uint256 shares,address outputToken,uint256 minOut,address recipient,address zapper,uint256 nonce,uint256 deadline)"
                ),
                _auth.strategyId,
                _auth.shares,
                _auth.outputToken,
                _auth.minOut,
                _auth.recipient,
                _auth.zapper,
                _auth.nonce,
                _auth.deadline
            )
        );
        bytes32 _digest = keccak256(abi.encodePacked("\x19\x01", vault.DOMAIN_SEPARATOR(), _structHash));
        (uint8 _v, bytes32 _r, bytes32 _s) = vm.sign(_alicePk, _digest);

        int24 _lower1 = vault.getStrategy(id1).baseLower;
        vm.recordLogs();
        vm.prank(address(_zap));
        vault.withdrawFor(_auth, _alice, abi.encodePacked(_r, _s, _v), "");
        (uint256 _count,,) = _rebalances(vm.getRecordedLogs());
        assertEq(_count, 0, "the swap inside the withdrawal skipped autopilot");
        assertEq(vault.getStrategy(id1).baseLower, _lower1);
        _assertNoStrandedClaims();
    }

    /*//////////////////////////////////////////////////////////////
                                 ACCESS
    //////////////////////////////////////////////////////////////*/

    function test_onSwap_onlyTheHook() public {
        uint256[] memory _none = new uint256[](0);
        vm.expectRevert(IPoolsmithVault.PoolsmithVault_NotHook.selector);
        vault.onSwap(address(this), _none, true, 1);
    }

    function test_rebalanceOne_onlyTheVaultItself() public {
        vm.expectRevert(IPoolsmithVault.PoolsmithVault_NotSelf.selector);
        vault.rebalanceOne(id1, address(this), 1, true, 1, true);
    }

    function test_afterSwap_onlyThePoolManager() public {
        vm.expectRevert(IPoolsmithHook.PoolsmithHook_NotPoolManager.selector);
        hook.afterSwap(
            address(this),
            key,
            SwapParams({zeroForOne: true, amountSpecified: -1, sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1}),
            BalanceDelta.wrap(0),
            ""
        );
    }

    /// @notice The vault, the hook and the zapper expose no owner, admin, pause, upgrade or keeper-list path, in three
    ///         layers. First, selectors for such functions hit nothing (a call with no match reverts with empty data,
    ///         since none of the contracts has a fallback). Second, no function in the compiled interface is named for
    ///         a privileged role. Third, the compiled interface of each contract is exactly the list below: any new
    ///         function, state-changing or not, fails this test until a person adds it on purpose, which is the
    ///         moment to ask whether it is a privileged path. The lists are split by mutability so the reviewer
    ///         reads the state-changing entry points first
    function test_noPrivilegedPaths() public {
        string[24] memory _forbidden = [
            "owner()",
            "pendingOwner()",
            "admin()",
            "governance()",
            "guardian()",
            "operator()",
            "paused()",
            "pause()",
            "unpause()",
            "transferOwnership(address)",
            "renounceOwnership()",
            "acceptOwnership()",
            "setOwner(address)",
            "setAdmin(address)",
            "grantRole(bytes32,address)",
            "revokeRole(bytes32,address)",
            "hasRole(bytes32,address)",
            "upgradeTo(address)",
            "upgradeToAndCall(address,bytes)",
            "implementation()",
            "proxiableUUID()",
            "setFee(uint24)",
            "setKeeper(address)",
            "sweep(address)"
        ];
        for (uint256 _i; _i < _forbidden.length; _i++) {
            bytes memory _call = abi.encodePacked(bytes4(keccak256(bytes(_forbidden[_i]))), new bytes(96));
            (bool _ok, bytes memory _data) = address(vault).staticcall(_call);
            assertTrue(!_ok && _data.length == 0, string.concat("vault exposes ", _forbidden[_i]));
            (_ok, _data) = address(hook).staticcall(_call);
            assertTrue(!_ok && _data.length == 0, string.concat("hook exposes ", _forbidden[_i]));
        }

        string[] memory _changing;
        string[] memory _reading;
        _changing = new string[](12);
        _changing[0] = "cancelNonce(uint256)";
        _changing[1] = "claimRoyalties(address)";
        _changing[2] = "deposit(uint256,uint256,uint256)";
        _changing[3] =
        "depositFor((uint256,address,address,uint256,uint256,uint256,uint256,uint256),address,bytes,uint256)";
        _changing[4] = "forge((int24,int24,uint32,uint16,uint24,uint24,uint24),uint256,uint256,string)";
        _changing[5] = "onSwap(address,uint256[],bool,uint256)";
        _changing[6] = "poke(uint256)";
        _changing[7] = "rebalanceOne(uint256,address,uint256,bool,uint256,bool)";
        _changing[8] = "retire(uint256)";
        _changing[9] = "unlockCallback(bytes)";
        _changing[10] = "withdraw(uint256,uint256,uint256,uint256,address)";
        _changing[11] =
        "withdrawFor((uint256,uint256,address,uint256,address,address,uint256,uint256),address,bytes,bytes)";
        _reading = new string[](26);
        _reading[0] = "DOMAIN_SEPARATOR()";
        _reading[1] = "ETH_USD_FEED()";
        _reading[2] = "ETH_USD_HEARTBEAT()";
        _reading[3] = "HOOK()";
        _reading[4] = "LOCKED_SHARES()";
        _reading[5] = "MAX_SWAP_CANDIDATES()";
        _reading[6] = "POKE_GAS_OVERHEAD()";
        _reading[7] = "POOL_MANAGER()";
        _reading[8] = "REBALANCE_GAS_CAP()";
        _reading[9] = "SEED_SHARES()";
        _reading[10] = "SWAP_CANDIDATE_GAS_OVERHEAD()";
        _reading[11] = "SWAP_SHARED_GAS_OVERHEAD()";
        _reading[12] = "USDC()";
        _reading[13] = "USDC_USD_FEED()";
        _reading[14] = "USDC_USD_HEARTBEAT()";
        _reading[15] = "eip712Domain()";
        _reading[16] = "firstWithHallmark(bytes32)";
        _reading[17] = "getAccount(uint256,address)";
        _reading[18] = "getStrategy(uint256)";
        _reading[19] = "hallmarkOf((int24,int24,uint32,uint16,uint24,uint24,uint24))";
        _reading[20] = "isDue(uint256)";
        _reading[21] = "nonceUsed(address,uint256)";
        _reading[22] = "oraclePrice()";
        _reading[23] = "poolKey()";
        _reading[24] = "royaltiesOf(address)";
        _reading[25] = "strategyCount()";
        _assertExactInterface("out/PoolsmithVault.sol/PoolsmithVault.json", _changing, _reading);

        _changing = new string[](2);
        _changing[0] = "afterSwap(address,(address,address,uint24,int24,address),(bool,int256,uint160),int256,bytes)";
        _changing[1] = "beforeSwap(address,(address,address,uint24,int24,address),(bool,int256,uint160),bytes)";
        _reading = new string[](21);
        _reading[0] = "AUTOPILOT_MIN_GAS()";
        _reading[1] = "AUTOPILOT_POST_RESERVE()";
        _reading[2] = "MAX_TEMP_FEE_BLOCK_GAP()";
        _reading[3] = "POOL_MANAGER()";
        _reading[4] = "TICK_SPACING()";
        _reading[5] = "USDC()";
        _reading[6] = "VAULT()";
        _reading[7] =
            "afterAddLiquidity(address,(address,address,uint24,int24,address),(int24,int24,int256,bytes32),int256,int256,bytes)";
        _reading[8] = "afterDonate(address,(address,address,uint24,int24,address),uint256,uint256,bytes)";
        _reading[9] = "afterInitialize(address,(address,address,uint24,int24,address),uint160,int24)";
        _reading[10] =
            "afterRemoveLiquidity(address,(address,address,uint24,int24,address),(int24,int24,int256,bytes32),int256,int256,bytes)";
        _reading[11] =
        "beforeAddLiquidity(address,(address,address,uint24,int24,address),(int24,int24,int256,bytes32),bytes)";
        _reading[12] = "beforeDonate(address,(address,address,uint24,int24,address),uint256,uint256,bytes)";
        _reading[13] = "beforeInitialize(address,(address,address,uint24,int24,address),uint160)";
        _reading[14] =
        "beforeRemoveLiquidity(address,(address,address,uint24,int24,address),(int24,int24,int256,bytes32),bytes)";
        _reading[15] = "feeConfig()";
        _reading[16] = "feeState()";
        _reading[17] = "getFee()";
        _reading[18] = "getHookPermissions()";
        _reading[19] = "poolId()";
        _reading[20] = "poolKey()";
        _assertExactInterface("out/PoolsmithHook.sol/PoolsmithHook.json", _changing, _reading);

        _changing = new string[](7);
        _changing[0] = "onPoolsmithWithdraw(uint256,uint256,address,address,bytes)";
        _changing[1] = "swapExactIn(address,uint256,uint256)";
        _changing[2] = "swapExactInWithPermit(uint256,uint256,(uint256,uint256,uint8,bytes32,bytes32))";
        _changing[3] = "unlockCallback(bytes)";
        _changing[4] =
            "zapDeposit((uint256,address,address,uint256,uint256,uint256,uint256,uint256),bytes,uint256,(uint256,uint160,uint256,uint160))";
        _changing[5] =
            "zapDepositWithPermit((uint256,address,address,uint256,uint256,uint256,uint256,uint256),bytes,uint256,(uint256,uint160,uint256,uint160),(uint256,uint256,uint8,bytes32,bytes32))";
        _changing[6] =
            "zapWithdraw((uint256,uint256,address,uint256,address,address,uint256,uint256),bytes,(uint256,uint160,uint256,uint160))";
        _reading = new string[](2);
        _reading[0] = "VAULT()";
        _reading[1] = "outsideKey()";
        _assertExactInterface("out/PoolsmithZapper.sol/PoolsmithZapper.json", _changing, _reading);
    }

    /// @notice The artifact's functions are exactly the two lists, and none is named for a privileged role
    function _assertExactInterface(string memory _artifact, string[] memory _changing, string[] memory _reading)
        internal
    {
        string[] memory _fragments = new string[](13);
        _fragments[0] = "owner";
        _fragments[1] = "admin";
        _fragments[2] = "pause";
        _fragments[3] = "upgrade";
        _fragments[4] = "implementation";
        _fragments[5] = "role";
        _fragments[6] = "guardian";
        _fragments[7] = "govern";
        _fragments[8] = "sweep";
        _fragments[9] = "rescue";
        _fragments[10] = "keeper";
        _fragments[11] = "curator";
        _fragments[12] = "operator";

        string[] memory _signatures = vm.parseJsonKeys(vm.readFile(_artifact), ".methodIdentifiers");
        assertEq(_signatures.length, _changing.length + _reading.length, string.concat("function count of ", _artifact));
        for (uint256 _i; _i < _signatures.length; _i++) {
            bool _known;
            for (uint256 _j; _j < _changing.length && !_known; _j++) {
                _known = keccak256(bytes(_signatures[_i])) == keccak256(bytes(_changing[_j]));
            }
            for (uint256 _j; _j < _reading.length && !_known; _j++) {
                _known = keccak256(bytes(_signatures[_i])) == keccak256(bytes(_reading[_j]));
            }
            assertTrue(_known, string.concat("a function the list does not know: ", _signatures[_i]));
            string memory _lower = vm.toLowercase(_signatures[_i]);
            for (uint256 _j; _j < _fragments.length; _j++) {
                assertFalse(vm.contains(_lower, _fragments[_j]), string.concat("privileged-looking: ", _signatures[_i]));
            }
        }
    }

    /*//////////////////////////////////////////////////////////////
                              NO REWARD, NO RUN
    //////////////////////////////////////////////////////////////*/

    /// @notice A strategy with nothing to pay the swapper in the swap's currency is not rebalanced inside the swap,
    ///         so the swapper never spends about 600k gas for nothing. It is left for a poke
    function test_noRewardAvailable_skipsBeforeTheExpensiveWork() public {
        _earnFees();
        // Forged after the fees were earned, so it holds none; the one arbitrage swap pays USDC fees only.
        uint256 _fresh = _forge(bob, _config(700, 200_000), 5 ether, 15_000e6);
        vm.roll(block.number + 1);
        _advance(2 hours);
        _setEthPrice(3300e8);
        _arbToOracle();
        vm.roll(block.number + 1);
        assertTrue(vault.isDue(_fresh), "due by its own rules");
        assertEq(vault.getStrategy(_fresh).budget0, 0);

        // Selling USDC pays in ETH, and this strategy has no ETH fees: skipped, and it costs the swapper little.
        int24 _lower = vault.getStrategy(_fresh).baseLower;
        uint256 _snap = vm.snapshotState();
        _dustSwap(false, true, "", 0);
        uint256 _plainGas = vm.lastCallGas().gasTotalUsed;
        vm.revertToState(_snap);
        _assertSkipped(false, _ids(_fresh), ROOMY_GAS);
        _dustSwap(false, true, _ids(_fresh), ROOMY_GAS);
        uint256 _skipGas = vm.lastCallGas().gasTotalUsed;
        assertEq(vault.getStrategy(_fresh).baseLower, _lower);
        console.log("swap that skips a strategy with no reward, extra gas", _skipGas - _plainGas);
        assertLt(_skipGas - _plainGas, 300_000, "skipping is far cheaper than rebalancing");

        // The same strategy does pay in USDC: its arbitrage fees are there, so selling ETH rebalances it.
        vm.recordLogs();
        _dustSwap(true, true, _ids(_fresh), ROOMY_GAS);
        (uint256 _count,,) = _rebalances(vm.getRecordedLogs());
        assertEq(_count, 1, "paid in the currency it holds");
    }

    /*//////////////////////////////////////////////////////////////
                              ADVERSARIAL SETTLE
    //////////////////////////////////////////////////////////////*/

    /// @notice Anyone can `settleFor` the vault inside a swap's unlock. The vault nets it into claims it does not
    ///         book. The swap goes through, the books stay covered and nothing is lost, and the same donation
    ///         without ids is refused by the PoolManager at the end of the unlock
    function test_settleForTheVaultMidSwap_leavesHarmlessSurplus() public {
        _makeDue();
        DonatingRouter _router = new DonatingRouter(manager, address(vault), address(usdc));
        usdc.mint(trader, 100e6);
        vm.prank(trader);
        usdc.approve(address(_router), type(uint256).max);
        vm.deal(trader, 10 ether);

        // Without ids, the open delta on the vault makes the PoolManager refuse the unlock: the donor wastes it.
        uint256 _snap = vm.snapshotState();
        vm.prank(trader);
        vm.expectRevert();
        _router.swap{value: 1 ether}(key, 0.3e6, "");
        vm.revertToState(_snap);

        (uint256 _s0Before,) = _assertClaimsCoverBooks();
        assertEq(_s0Before, 0, "no surplus to begin with");
        vm.recordLogs();
        vm.prank(trader);
        _router.swap{value: 1 ether}(key, 0.3e6, _ids(id1, id2));
        (uint256 _count,,) = _rebalances(vm.getRecordedLogs());
        assertEq(_count, 2, "autopilot ran through the donation");
        (uint256 _s0,) = _assertClaimsCoverBooks();
        assertEq(_s0, 1 ether, "the donation is surplus claims no ledger owns");
        assertEq(manager.balanceOf(address(hook), 0), 0, "the hook keeps nothing");

        // Everyone can still leave, and the surplus stays put, owned by no one.
        _deposit(bob, id1, 1 ether, 3000e6);
        vm.roll(block.number + 1);
        uint256 _shares = vault.getAccount(id1, bob).shares;
        vm.prank(bob);
        vault.withdraw(id1, _shares, 0, 0, bob);
        (_s0,) = _assertClaimsCoverBooks();
        assertEq(_s0, 1 ether, "still the same surplus");
    }

    /*//////////////////////////////////////////////////////////////
                                  GAS
    //////////////////////////////////////////////////////////////*/

    /// @notice One measurement: gas a swap spends on top of a plain one, what the swap's reward repaid in gas, and the
    ///         reward's metered part
    struct Measure {
        uint256 plain;
        uint256 extra;
        uint256 repaid;
        uint256 rebalances;
    }

    /// @notice Runs the dust swap plain and with `_n` strategies from one state, at a base fee of 1e5 wei so the
    ///         reward converts back to gas to within rounding
    function _measure(bool _zeroForOne, uint256 _n) internal returns (Measure memory _m) {
        uint256 _fee = 1e5;
        vm.fee(_fee);
        uint256 _snap = vm.snapshotState();
        _dustSwap(_zeroForOne, true, "", 0);
        _m.plain = vm.lastCallGas().gasTotalUsed;
        vm.revertToState(_snap);
        vm.recordLogs();
        _dustSwap(_zeroForOne, true, _n == 1 ? _ids(id1) : _ids(id1, id2), ROOMY_GAS);
        uint256 _auto = vm.lastCallGas().gasTotalUsed;
        (uint256 _count, uint256 _r0, uint256 _r1) = _rebalances(vm.getRecordedLogs());
        vm.revertToState(_snap);
        _m.rebalances = _count;
        _m.extra = _auto - _m.plain;
        (uint256 _priceX96,) = vault.oraclePrice();
        // The ETH reward is wei; the USDC reward is converted back to wei at the oracle price (rounds down).
        _m.repaid = _zeroForOne ? _r1 * (1 << 96) / _priceX96 / _fee : _r0 / _fee;
    }

    /// @notice Plain swap against swaps that re-centre one and two strategies, paid in ETH and in USDC. The reward
    ///         must repay the gas the autopilot added (to within the rounding of converting USDC back) and not
    ///         overpay by more than 10%, with the per-candidate and the per-swap overheads charged once each
    function test_gasOverheads_repayWhatTheAutopilotAdds() public {
        _makeDue();
        uint256 _snap = vm.snapshotState();
        for (uint256 _dir; _dir < 2; _dir++) {
            bool _zeroForOne = _dir == 1; // 0: ETH reward, 1: USDC reward
            for (uint256 _n = 1; _n <= 2; _n++) {
                Measure memory _m = _measure(_zeroForOne, _n);
                console.log(_zeroForOne ? "USDC reward, candidates" : "ETH reward, candidates", _n);
                console.log("  plain swap             ", _m.plain);
                console.log("  added by the autopilot ", _m.extra);
                console.log("  repaid (gas)           ", _m.repaid);
                assertEq(_m.rebalances, _n, "all rebalanced");
                assertGe(_m.repaid * 1005 / 1000, _m.extra, "repays at least what it added");
                assertLe(_m.repaid, _m.extra * 110 / 100, "and overpays by at most 10%");
                vm.revertToState(_snap);
                _snap = vm.snapshotState();
            }
        }
    }

    /// @notice Re-derives the overhead constants from two measurements (one and two candidates, ETH reward): with
    ///         u1 = what one candidate adds beyond its own meter and u2 the same for two, the per-candidate overhead
    ///         is u2 - u1 and the shared one 2 u1 - u2. The constants must be at least that
    function test_gasOverheadConstants_areAtLeastTheirMeasurements() public {
        _makeDue();
        uint256 _snap = vm.snapshotState();
        Measure memory _one = _measure(false, 1);
        vm.revertToState(_snap);
        Measure memory _two = _measure(false, 2);
        // repaid = metered + charged overheads, so unmetered = extra - (repaid - charged overheads)
        uint256 _charged1 = AutopilotLib.CANDIDATE_GAS_OVERHEAD + AutopilotLib.SHARED_GAS_OVERHEAD;
        uint256 _charged2 = 2 * AutopilotLib.CANDIDATE_GAS_OVERHEAD + AutopilotLib.SHARED_GAS_OVERHEAD;
        int256 _u1 = int256(_one.extra) - (int256(_one.repaid) - int256(_charged1));
        int256 _u2 = int256(_two.extra) - (int256(_two.repaid) - int256(_charged2));
        int256 _perCandidate = _u2 - _u1;
        int256 _shared = 2 * _u1 - _u2;
        console.log("measured per-candidate overhead", uint256(_perCandidate));
        console.log("measured shared overhead       ", uint256(_shared));
        assertLe(_perCandidate, int256(AutopilotLib.CANDIDATE_GAS_OVERHEAD), "per-candidate constant covers it");
        assertLe(_shared, int256(AutopilotLib.SHARED_GAS_OVERHEAD), "shared constant covers it");
        // The metered part of the first rebalance is the largest case measured: it initialises fresh ticks and
        // collects three positions. The cap must leave 30% headroom over it.
        uint256 _metered = _one.repaid - _charged1;
        console.log("metered gas of the first rebalance", _metered);
        assertLe(_metered * 130 / 100, AutopilotLib.REBALANCE_GAS_CAP, "the cap has 30% headroom");
        // The settle reserve covers the whole per-swap work, which is a bound on its post-loop part.
        assertLe(uint256(_shared) * 130 / 100, AutopilotLib.SETTLE_RESERVE, "the settle reserve has 30% headroom");
        // The post reserve is about three times a whole plain swap through the reference router.
        assertLe(_one.plain * 2, AutopilotLib.POST_RESERVE, "the post reserve is at least twice a plain swap");
    }

    /// @notice onSwap's work before its first candidate, measured with every account cold
    function test_gasPreLoop_fitsItsReserve() public {
        _makeDue();
        uint256[] memory _unknown = new uint256[](1);
        _unknown[0] = 999;
        vm.prank(address(hook));
        vault.onSwap(address(this), _unknown, true, 1);
        uint256 _gas = vm.lastCallGas().gasTotalUsed;
        console.log("onSwap before its first candidate", _gas);
        assertLe(_gas * 140 / 100, AutopilotLib.PRELOOP_GAS, "the pre-loop reserve has 40% headroom");
    }

    function swapExternal(bytes memory _hookData, uint256 _gas) external {
        _dustSwap(false, true, _hookData, _gas);
    }

    /// @notice No gas limit makes autopilot break a swap that works without it: wherever the plain swap succeeds,
    ///         the same swap with ids succeeds (it either runs the autopilot or skips it)
    function test_gasSweep_autopilotNeverBreaksASwapThatWorksWithoutIt() public {
        _makeDue();
        uint256 _snap = vm.snapshotState();
        uint256 _plainWorks;
        uint256 _autoRan;
        for (uint256 _gas = 120_000; _gas <= 2_800_000; _gas += 40_000) {
            bool _plainOk;
            try this.swapExternal("", _gas) {
                _plainOk = true;
            } catch {}
            vm.revertToState(_snap);
            _snap = vm.snapshotState();
            vm.recordLogs();
            bool _autoOk;
            try this.swapExternal(_ids(id1, id2), _gas) {
                _autoOk = true;
            } catch {}
            (uint256 _count,,) = _rebalances(vm.getRecordedLogs());
            vm.revertToState(_snap);
            _snap = vm.snapshotState();
            if (_plainOk) {
                _plainWorks++;
                assertTrue(_autoOk, string.concat("autopilot broke a swap at gas ", vm.toString(_gas)));
            }
            if (_count != 0) _autoRan++;
        }
        assertGt(_plainWorks, 10, "the sweep covers plain swaps that work");
        assertGt(_autoRan, 10, "and gas limits at which the autopilot ran");
    }
}

/// @notice A router that, in the swapper's unlock, first pays ETH into the vault's PoolManager balance with
///         `settleFor` (anyone may), then swaps USDC for ETH
contract DonatingRouter is IUnlockCallback {
    IPoolManager internal immutable M;
    address internal immutable VAULT;
    address internal immutable USDC_TOKEN;

    constructor(IPoolManager _m, address _vault, address _usdc) {
        (M, VAULT, USDC_TOKEN) = (_m, _vault, _usdc);
    }

    /// @notice msg.value is the donation to the vault; `_usdcIn` is sold exact-input for ETH
    function swap(PoolKey calldata _key, uint256 _usdcIn, bytes calldata _hookData) external payable {
        M.unlock(abi.encode(msg.sender, _key, _usdcIn, msg.value, _hookData));
    }

    function unlockCallback(bytes calldata _data) external returns (bytes memory) {
        (address _payer, PoolKey memory _key, uint256 _usdcIn, uint256 _donation, bytes memory _hookData) =
            abi.decode(_data, (address, PoolKey, uint256, uint256, bytes));
        M.settleFor{value: _donation}(VAULT);
        BalanceDelta _delta = M.swap(
            _key,
            SwapParams({
                zeroForOne: false, amountSpecified: -int256(_usdcIn), sqrtPriceLimitX96: TickMath.MAX_SQRT_PRICE - 1
            }),
            _hookData
        );
        M.sync(Currency.wrap(USDC_TOKEN));
        IERC20(USDC_TOKEN).transferFrom(_payer, address(M), uint256(uint128(-_delta.amount1())));
        M.settle();
        M.take(Currency.wrap(address(0)), _payer, uint256(uint128(_delta.amount0())));
        return "";
    }
}
