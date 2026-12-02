// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";

import {IPoolsmithVault} from "../../src/interfaces/IPoolsmithVault.sol";
import {AlignPool} from "../../script/AlignPool.s.sol";
import {PoolAligner} from "../../script/PoolAligner.sol";
import {IntegrationBase} from "./IntegrationBase.sol";

/// @notice Runs the script's align() as an EOA, the way a broadcast does: the script contract itself holds nothing
contract AlignPoolHarness is AlignPool {
    function alignAs(address _eoa, IPoolManager _manager, IPoolsmithVault _vault, PoolAligner _aligner, uint256 _maxIn)
        external
        returns (bool _swapped)
    {
        vm.startPrank(_eoa);
        _swapped = align(_manager, _vault, _aligner, _eoa, _maxIn);
        vm.stopPrank();
    }
}

/// @notice The realign script: pushes the pool off the oracle in each direction and checks the helper trades it back
contract AlignPoolTest is IntegrationBase {
    using StateLibrary for IPoolManager;

    uint256 internal constant TOLERANCE_E6 = 1_000;
    /// @notice Landing gap bound: 1e-5 of the oracle price (10 millionths)
    uint256 internal constant LANDING_E6 = 10;

    AlignPoolHarness internal script;
    PoolAligner internal aligner;
    address internal broadcaster = makeAddr("broadcaster");

    function setUp() public override {
        super.setUp();
        _forge(smith, _config(700, 200_000), 10 ether, 30_000e6);
        script = new AlignPoolHarness();
        aligner = new PoolAligner(IPoolManager(address(manager)));
        // The broadcaster is an EOA that holds the funds; the script contract holds nothing.
        vm.deal(broadcaster, 1_000 ether);
        usdc.mint(broadcaster, 10_000_000e6);
    }

    function _gap() internal view returns (uint256 _gapE6, bool _poolAbove) {
        (_gapE6, _poolAbove) = script.gap(IPoolManager(address(manager)), IPoolsmithVault(address(vault)));
    }

    function _alignAs(address _eoa, uint256 _maxIn) internal returns (bool) {
        return script.alignAs(_eoa, IPoolManager(address(manager)), IPoolsmithVault(address(vault)), aligner, _maxIn);
    }

    function _pushUp() internal {
        (uint160 _start,,,) = IPoolManager(address(manager)).getSlot0(poolId);
        _swap(false, 8_000e6, _start + _start / 50);
    }

    function _pushDown() internal {
        (uint160 _start,,,) = IPoolManager(address(manager)).getSlot0(poolId);
        _swap(true, 4 ether, _start - _start / 50);
    }

    function test_align_poolAboveOracle_sellsEthFromThePayerAndLandsOnTheOracle() public {
        _pushUp();
        (uint256 _before, bool _above) = _gap();
        assertTrue(_above, "pool above the oracle");
        assertGt(_before, TOLERANCE_E6, "off by more than tolerance");

        uint256 _ethBefore = broadcaster.balance;
        uint256 _usdcBefore = usdc.balanceOf(broadcaster);
        assertTrue(_alignAs(broadcaster, 500 ether));

        (uint256 _after,) = _gap();
        assertLt(_after, LANDING_E6, "lands within 1e-5");
        assertLt(broadcaster.balance, _ethBefore, "payer sold ETH");
        assertGt(usdc.balanceOf(broadcaster), _usdcBefore, "payer received USDC");
        assertEq(address(script).balance, 0, "script holds no ETH");
        assertEq(usdc.balanceOf(address(script)), 0, "script holds no USDC");
        assertEq(address(aligner).balance, 0, "aligner holds no ETH");
        assertEq(usdc.balanceOf(address(aligner)), 0, "aligner holds no USDC");
    }

    function test_align_poolBelowOracle_sellsUsdcFromThePayerAndLandsOnTheOracle() public {
        _pushDown();
        (uint256 _before, bool _above) = _gap();
        assertFalse(_above, "pool below the oracle");
        assertGt(_before, TOLERANCE_E6, "off by more than tolerance");

        uint256 _ethBefore = broadcaster.balance;
        uint256 _usdcBefore = usdc.balanceOf(broadcaster);
        assertTrue(_alignAs(broadcaster, 1_000_000e6));

        (uint256 _after,) = _gap();
        assertLt(_after, LANDING_E6, "lands within 1e-5");
        assertGt(broadcaster.balance, _ethBefore, "payer received ETH");
        assertLt(usdc.balanceOf(broadcaster), _usdcBefore, "payer sold USDC");
        assertEq(usdc.allowance(broadcaster, address(aligner)), 0, "allowance reset");
        assertEq(address(aligner).balance, 0, "aligner holds no ETH");
    }

    function test_aligner_ethRefund_isExactlyTheUnspentPart() public {
        _pushUp();
        uint160 _target = script.sqrtPriceFromX96(_oracle());
        uint256 _ethBefore = broadcaster.balance;
        vm.prank(broadcaster);
        (uint256 _in,) = aligner.align{value: 500 ether}(key, true, 500 ether, _target);
        assertGt(_in, 0);
        assertLt(_in, 500 ether, "the cap was not reached");
        assertEq(_ethBefore - broadcaster.balance, _in, "payer is down by exactly the input");
        assertEq(address(aligner).balance, 0, "aligner holds no ETH");
    }

    function test_align_alreadyAligned_doesNothing() public {
        uint256 _ethBefore = broadcaster.balance;
        assertFalse(_alignAs(broadcaster, 100 ether));
        assertEq(broadcaster.balance, _ethBefore, "nothing spent");
    }

    function test_align_maxInCapsTheSwap() public {
        _pushUp();
        (uint256 _before,) = _gap();
        uint256 _ethBefore = broadcaster.balance;
        assertTrue(_alignAs(broadcaster, 0.01 ether));
        (uint256 _after,) = _gap();
        assertLt(_after, _before, "moved toward the oracle");
        assertGt(_after, TOLERANCE_E6, "a small cap does not finish the job");
        assertEq(_ethBefore - broadcaster.balance, 0.01 ether, "spent exactly the cap");
    }

    function test_align_payerWithNothingToSell_reverts() public {
        _pushUp();
        vm.expectRevert(AlignPool.AlignPool_NothingToSell.selector);
        _alignAs(makeAddr("broke"), 1 ether);
    }

    function test_align_staleOracle_reverts() public {
        vm.warp(block.timestamp + 3 days);
        vm.expectRevert(AlignPool.AlignPool_StaleOracle.selector);
        _alignAs(broadcaster, 1 ether);
    }

    function test_align_alignerOfAnotherManager_reverts() public {
        PoolAligner _other = new PoolAligner(IPoolManager(makeAddr("otherManager")));
        vm.expectRevert(
            abi.encodeWithSelector(AlignPool.AlignPool_WrongManager.selector, address(_other), address(manager))
        );
        script.alignAs(broadcaster, IPoolManager(address(manager)), IPoolsmithVault(address(vault)), _other, 1 ether);
    }

    function test_aligner_anotherCallerCannotSpendMyAllowance() public {
        _pushDown();
        vm.prank(broadcaster);
        usdc.approve(address(aligner), type(uint256).max);
        uint160 _target = script.sqrtPriceFromX96(_oracle());
        uint256 _usdcBefore = usdc.balanceOf(broadcaster);

        // Carol holds no USDC and gave no allowance: the pull from her fails, the broadcaster's funds are not touched.
        vm.prank(carol);
        vm.expectPartialRevert(IERC20Errors.ERC20InsufficientAllowance.selector);
        aligner.align(key, false, 1_000e6, _target);

        assertEq(usdc.balanceOf(broadcaster), _usdcBefore, "broadcaster balance unchanged");
        assertEq(usdc.allowance(broadcaster, address(aligner)), type(uint256).max, "allowance unchanged");
    }

    function test_align_oneTransactionFixesThePriceAndRecentresDueStrategies() public {
        uint256 _id = 1;
        // Earn some fees so the keeper budget has something to pay with, then let the oracle run away from the pool.
        for (uint256 _i; _i < 10; _i++) {
            vm.roll(block.number + 1);
            _swap(true, 3 ether, 0);
            vm.roll(block.number + 1);
            _arbToOracle();
        }
        _advance(2 hours);
        _setEthPrice(3300e8);
        vm.roll(block.number + 1);
        assertEq(script.dueStrategies(IPoolsmithVault(address(vault))).length, 1, "the script sees it due");

        int24 _lowerBefore = vault.getStrategy(_id).baseLower;
        assertTrue(_alignAs(broadcaster, 1_000_000e6));

        (uint256 _after,) = _gap();
        assertLt(_after, LANDING_E6, "price fixed");
        assertGt(vault.getStrategy(_id).baseLower, _lowerBefore, "and the strategy re-centred in the same swap");
        assertEq(vault.getStrategy(_id).lastRebalance, block.timestamp);
        assertEq(script.dueStrategies(IPoolsmithVault(address(vault))).length, 0, "nothing left due");
        assertEq(address(aligner).balance, 0, "aligner holds no ETH");
        assertEq(manager.balanceOf(address(hook), 0), 0, "the hook keeps no claims");
        _assertClaimsMatchBooks();
    }

    function test_aligner_moreThanTwoStrategies_reverts() public {
        uint256[] memory _ids = new uint256[](3);
        vm.expectRevert(PoolAligner.PoolAligner_TooManyStrategies.selector);
        aligner.alignAndRebalance(key, true, 1, 0, _ids);
    }

    function test_aligner_unlockCallbackRefusesAnyoneButThePoolManager() public {
        vm.expectRevert(PoolAligner.PoolAligner_NotPoolManager.selector);
        aligner.unlockCallback("");
    }

    function _oracle() internal view returns (uint256 _p) {
        (_p,) = vault.oraclePrice();
    }
}
