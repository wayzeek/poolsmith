// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {Vm} from "forge-std/Vm.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";

import {PoolsmithZapper} from "../../src/contracts/PoolsmithZapper.sol";
import {IPoolsmithVault} from "../../src/interfaces/IPoolsmithVault.sol";
import {IPoolsmithZapper} from "../../src/interfaces/IPoolsmithZapper.sol";
import {IntegrationBase} from "./IntegrationBase.sol";

contract ZapperTest is IntegrationBase {
    using StateLibrary for IPoolManager;
    using PoolIdLibrary for PoolKey;

    bytes32 internal constant DEPOSIT_TYPEHASH = keccak256(
        "DepositAuthorization(uint256 strategyId,address zapper,address inputToken,uint256 maxSpend,uint256 minAmount0,uint256 minAmount1,uint256 nonce,uint256 deadline)"
    );
    bytes32 internal constant WITHDRAW_TYPEHASH = keccak256(
        "WithdrawAuthorization(uint256 strategyId,uint256 shares,address outputToken,uint256 minOut,address recipient,address zapper,uint256 nonce,uint256 deadline)"
    );

    PoolsmithZapper internal zapper;
    PoolKey internal outside;
    uint256 internal id;
    address internal alice;
    uint256 internal alicePk;

    function setUp() public override {
        super.setUp();
        (alice, alicePk) = makeAddrAndKey("alice");
        id = _forge(smith, _config(700, 200_000), 10 ether, 30_000e6);

        // A plain ETH/USDC pool standing in for outside liquidity, at the same price, much deeper.
        outside = PoolKey({
            currency0: Currency.wrap(address(0)),
            currency1: Currency.wrap(address(usdc)),
            fee: 500,
            tickSpacing: 10,
            hooks: IHooks(address(0))
        });
        (uint160 _sqrt,,,) = IPoolManager(address(manager)).getSlot0(poolId);
        manager.initialize(outside, _sqrt);
        PoolModifyLiquidityTest _lp = new PoolModifyLiquidityTest(manager);
        vm.deal(address(this), 1000 ether);
        usdc.mint(address(this), 10_000_000e6);
        usdc.approve(address(_lp), type(uint256).max);
        _lp.modifyLiquidity{value: 1000 ether}(
            outside, ModifyLiquidityParams({tickLower: -887270, tickUpper: 887270, liquidityDelta: 1e15, salt: 0}), ""
        );

        zapper = new PoolsmithZapper(vault, outside);
        vm.roll(block.number + 1);
    }

    function test_zapDeposit_usdcOnly_thenZapWithdraw_toUsdc() public {
        uint256 _in = 10_000e6;
        usdc.mint(alice, _in);
        vm.prank(alice);
        usdc.approve(address(zapper), _in);

        // Roughly half the USDC becomes ETH: a small slice through Poolsmith up to the band edge, the rest outside.
        IPoolsmithZapper.Route memory _route = IPoolsmithZapper.Route({
            inPoolAmount: 500e6, inPoolLimit: _bandEdge(false), outsideAmount: 4500e6, outsideLimit: 0
        });
        IPoolsmithVault.DepositAuthorization memory _auth = IPoolsmithVault.DepositAuthorization({
            strategyId: id,
            zapper: address(zapper),
            inputToken: address(usdc),
            maxSpend: _in,
            minAmount0: 1 ether,
            minAmount1: 3000e6,
            nonce: 1,
            deadline: block.timestamp + 1 hours
        });
        bytes memory _sig = _signDeposit(_auth);
        vm.prank(alice);
        zapper.zapDeposit(_auth, _sig, _in, _route);

        IPoolsmithVault.Account memory _account = vault.getAccount(id, alice);
        assertGt(_account.shares, 0, "shares to the signer");
        assertGe(_account.basis0, 1 ether, "basis is the accepted mix");
        assertEq(address(zapper).balance, 0, "zapper holds no ETH");
        assertEq(usdc.balanceOf(address(zapper)), 0, "zapper holds no USDC");
        // Leftovers came back to alice, so her spend is at most the input.
        assertLe(_in - usdc.balanceOf(alice), _in);
        _assertClaimsMatchBooks();

        // Replaying the same authorisation fails.
        usdc.mint(alice, _in);
        vm.prank(alice);
        usdc.approve(address(zapper), _in);
        vm.prank(alice);
        vm.expectRevert(IPoolsmithVault.PoolsmithVault_InvalidAuthorization.selector);
        zapper.zapDeposit(_auth, _sig, _in, _route);

        vm.roll(block.number + 1);
        uint256 _usdcBefore = usdc.balanceOf(alice);
        // Ask for at least 98% of what she actually put in, valued at the oracle price (swap fees both ways).
        uint256 _minOut = _value(_account.basis0, _account.basis1) * 98 / 100;
        IPoolsmithVault.WithdrawAuthorization memory _w = IPoolsmithVault.WithdrawAuthorization({
            strategyId: id,
            shares: _account.shares,
            outputToken: address(usdc),
            minOut: _minOut,
            recipient: alice,
            zapper: address(zapper),
            nonce: 2,
            deadline: block.timestamp + 1 hours
        });
        IPoolsmithZapper.Route memory _back = IPoolsmithZapper.Route({
            inPoolAmount: 0.1 ether, inPoolLimit: _bandEdge(true), outsideAmount: 0, outsideLimit: 0
        });
        bytes memory _wSig = _signWithdraw(_w);
        vm.prank(alice);
        zapper.zapWithdraw(_w, _wSig, _back);

        assertEq(vault.getAccount(id, alice).shares, 0);
        assertGe(usdc.balanceOf(alice) - _usdcBefore, _minOut, "got USDC back");
        assertEq(address(zapper).balance, 0);
        assertEq(usdc.balanceOf(address(zapper)), 0);
        _assertClaimsMatchBooks();
    }

    /// @notice A limit beyond the band is moved to the band edge, and what the Poolsmith leg leaves unswapped goes
    ///         through the outside pool, so a limit that has gone stale (the hook's fee moves every block) costs nothing
    function test_zapDeposit_limitBeyondBand_isClampedAndTheRestGoesOutside() public {
        usdc.mint(alice, 1000e6);
        vm.prank(alice);
        usdc.approve(address(zapper), 1000e6);
        IPoolsmithVault.DepositAuthorization memory _auth = _depositAuth(address(usdc), 1000e6, 7);
        // Buying ETH with no real limit would push the pool past the band; nothing is routed outside by hand.
        IPoolsmithZapper.Route memory _route = IPoolsmithZapper.Route({
            inPoolAmount: 500e6, inPoolLimit: TickMath.MAX_SQRT_PRICE - 1, outsideAmount: 0, outsideLimit: 0
        });
        bytes memory _sig = _signDeposit(_auth);
        (uint160 _outsideBefore,,,) = IPoolManager(address(manager)).getSlot0(outside.toId());
        uint160 _edge = _bandEdge(false);

        vm.prank(alice);
        zapper.zapDeposit(_auth, _sig, 1000e6, _route);

        (uint160 _poolAfter,,,) = IPoolManager(address(manager)).getSlot0(poolId);
        // One unit of the Q96 price is about 9,000 units of the sqrt price here, which is the test's rounding slack.
        assertLe(_poolAfter, _edge + 10_000, "the Poolsmith pool stayed inside the band");
        (uint160 _outsideAfter,,,) = IPoolManager(address(manager)).getSlot0(outside.toId());
        assertGt(_outsideAfter, _outsideBefore, "the unswapped rest went through the outside pool");
        assertGt(vault.getAccount(id, alice).shares, 0);
        assertEq(usdc.balanceOf(address(zapper)), 0);
        assertEq(address(zapper).balance, 0);
    }

    /// @notice Selling ETH: a limit far below the band is moved up to the edge and the rest goes outside
    function test_zapDeposit_ethIn_limitBeyondBand_isClamped() public {
        vm.deal(alice, 5 ether);
        IPoolsmithVault.DepositAuthorization memory _auth = _depositAuth(address(0), 5 ether, 9);
        IPoolsmithZapper.Route memory _route = IPoolsmithZapper.Route({
            inPoolAmount: 1 ether, inPoolLimit: TickMath.MIN_SQRT_PRICE + 1, outsideAmount: 0, outsideLimit: 0
        });
        bytes memory _sig = _signDeposit(_auth);
        uint160 _edge = _bandEdge(true);
        (uint160 _outsideBefore,,,) = IPoolManager(address(manager)).getSlot0(outside.toId());
        vm.prank(alice);
        zapper.zapDeposit{value: 5 ether}(_auth, _sig, 5 ether, _route);
        (uint160 _poolAfter,,,) = IPoolManager(address(manager)).getSlot0(poolId);
        assertGe(_poolAfter + 10_000, _edge, "the Poolsmith pool stayed inside the band");
        (uint160 _outsideAfter,,,) = IPoolManager(address(manager)).getSlot0(outside.toId());
        assertLt(_outsideAfter, _outsideBefore, "the rest went through the outside pool");
        assertEq(address(zapper).balance, 0);
        assertEq(usdc.balanceOf(address(zapper)), 0);
    }

    /// @notice No limit at all means the band edge
    function test_zapDeposit_zeroLimit_usesTheBandEdge() public {
        usdc.mint(alice, 1000e6);
        vm.prank(alice);
        usdc.approve(address(zapper), 1000e6);
        IPoolsmithVault.DepositAuthorization memory _auth = _depositAuth(address(usdc), 1000e6, 8);
        IPoolsmithZapper.Route memory _route =
            IPoolsmithZapper.Route({inPoolAmount: 500e6, inPoolLimit: 0, outsideAmount: 0, outsideLimit: 0});
        bytes memory _sig = _signDeposit(_auth);
        uint160 _edge = _bandEdge(false);
        vm.prank(alice);
        zapper.zapDeposit(_auth, _sig, 1000e6, _route);
        (uint160 _poolAfter,,,) = IPoolManager(address(manager)).getSlot0(poolId);
        assertLe(_poolAfter, _edge + 10_000);
        assertGt(_poolAfter, _edge - 1_000_000_000, "and it did move up to the edge");
    }

    function test_depositFor_rejectsWrongSignerOrCaller() public {
        IPoolsmithVault.DepositAuthorization memory _auth = IPoolsmithVault.DepositAuthorization({
            strategyId: id,
            zapper: address(this),
            inputToken: address(0),
            maxSpend: 1 ether,
            minAmount0: 0,
            minAmount1: 0,
            nonce: 3,
            deadline: block.timestamp + 1 hours
        });
        bytes memory _sig = _signDeposit(_auth);
        // Credited to someone who did not sign.
        vm.deal(address(this), 1 ether);
        vm.expectRevert(IPoolsmithVault.PoolsmithVault_InvalidAuthorization.selector);
        vault.depositFor{value: 1 ether}(_auth, bob, _sig, 0);
        // Used by a caller the authorisation does not name.
        vm.deal(bob, 1 ether);
        vm.prank(bob);
        vm.expectRevert(IPoolsmithVault.PoolsmithVault_InvalidAuthorization.selector);
        vault.depositFor{value: 1 ether}(_auth, alice, _sig, 0);
    }

    function test_withdrawFor_rejectsZapperAsRecipient() public {
        IPoolsmithVault.WithdrawAuthorization memory _w = IPoolsmithVault.WithdrawAuthorization({
            strategyId: id,
            shares: 1,
            outputToken: address(usdc),
            minOut: 0,
            recipient: address(zapper),
            zapper: address(zapper),
            nonce: 4,
            deadline: block.timestamp + 1 hours
        });
        IPoolsmithZapper.Route memory _route;
        bytes memory _sig = _signWithdraw(_w);
        vm.prank(alice);
        vm.expectRevert(IPoolsmithVault.PoolsmithVault_InvalidRecipient.selector);
        zapper.zapWithdraw(_w, _sig, _route);
    }

    function test_zapDeposit_ethOnly_thenZapWithdraw_toEth() public {
        uint256 _in = 3 ether;
        vm.deal(alice, _in);
        IPoolsmithVault.DepositAuthorization memory _auth = _depositAuth(address(0), _in, 11);
        IPoolsmithZapper.Route memory _route = IPoolsmithZapper.Route({
            inPoolAmount: 0.1 ether, inPoolLimit: _bandEdge(true), outsideAmount: 1.4 ether, outsideLimit: 0
        });
        bytes memory _sig = _signDeposit(_auth);
        vm.prank(alice);
        zapper.zapDeposit{value: _in}(_auth, _sig, _in, _route);
        IPoolsmithVault.Account memory _account = vault.getAccount(id, alice);
        assertGt(_account.shares, 0);
        assertEq(address(zapper).balance, 0);
        assertEq(usdc.balanceOf(address(zapper)), 0);

        vm.roll(block.number + 1);
        uint256 _ethBefore = alice.balance;
        uint256 _minOut = _value(_account.basis0, _account.basis1) * 98 / 100 * (1 << 96) / _oracleX96();
        IPoolsmithVault.WithdrawAuthorization memory _w = _withdrawAuth(_account.shares, address(0), _minOut, 12);
        IPoolsmithZapper.Route memory _back = IPoolsmithZapper.Route({
            inPoolAmount: 100e6, inPoolLimit: _bandEdge(false), outsideAmount: 0, outsideLimit: 0
        });
        bytes memory _wSig = _signWithdraw(_w);
        vm.prank(alice);
        zapper.zapWithdraw(_w, _wSig, _back);
        assertGe(alice.balance - _ethBefore, _minOut, "got ETH back");
        assertEq(usdc.balanceOf(address(zapper)), 0);
        _assertClaimsMatchBooks();
    }

    function test_swapExactIn_ethForUsdc_sendsOutputToCaller() public {
        vm.deal(alice, 2 ether);
        uint256 _usdcBefore = usdc.balanceOf(alice);
        vm.prank(alice);
        uint256 _out = zapper.swapExactIn{value: 1 ether}(address(0), 1 ether, 1);
        assertGt(_out, 0);
        assertEq(usdc.balanceOf(alice) - _usdcBefore, _out, "caller got the output");
        assertEq(alice.balance, 1 ether, "ETH spent");
        assertEq(usdc.balanceOf(address(zapper)), 0, "no USDC left");
        assertEq(address(zapper).balance, 0, "no ETH left");
    }

    function test_swapExactIn_usdcForEth_sendsOutputToCaller() public {
        usdc.mint(alice, 3000e6);
        vm.startPrank(alice);
        usdc.approve(address(zapper), 3000e6);
        uint256 _ethBefore = alice.balance;
        uint256 _out = zapper.swapExactIn(address(usdc), 3000e6, 1);
        vm.stopPrank();
        assertGt(_out, 0);
        assertEq(alice.balance - _ethBefore, _out, "caller got the output");
        assertEq(usdc.balanceOf(alice), 0, "USDC spent");
        assertEq(usdc.balanceOf(address(zapper)), 0, "no USDC left");
        assertEq(address(zapper).balance, 0, "no ETH left");
    }

    function test_swapExactIn_emitsSwapped_andPassesOnStrayFunds() public {
        // A donation is not part of the swap's output but is not kept either.
        usdc.mint(address(zapper), 5e6);
        vm.deal(alice, 1 ether);
        uint256 _before = usdc.balanceOf(alice);
        vm.recordLogs();
        vm.prank(alice);
        uint256 _out = zapper.swapExactIn{value: 1 ether}(address(0), 1 ether, 1);
        assertEq(usdc.balanceOf(alice) - _before, _out + 5e6, "output plus the stray balance");
        assertEq(usdc.balanceOf(address(zapper)), 0);
        Vm.Log[] memory _logs = vm.getRecordedLogs();
        bool _found;
        for (uint256 _i; _i < _logs.length; ++_i) {
            if (_logs[_i].topics[0] == IPoolsmithZapper.Swapped.selector) {
                (bool _zfo, uint256 _in, uint256 _o) = abi.decode(_logs[_i].data, (bool, uint256, uint256));
                assertTrue(_zfo);
                assertEq(_in, 1 ether);
                assertEq(_o, _out);
                _found = true;
            }
        }
        assertTrue(_found, "Swapped emitted");
    }

    function test_swapExactIn_belowMinOut_reverts() public {
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        vm.expectPartialRevert(IPoolsmithZapper.PoolsmithZapper_InsufficientOutput.selector);
        zapper.swapExactIn{value: 1 ether}(address(0), 1 ether, type(uint256).max);
    }

    function test_swapExactIn_rejectsBadInput() public {
        vm.deal(alice, 2 ether);
        vm.startPrank(alice);
        vm.expectRevert(IPoolsmithZapper.PoolsmithZapper_InvalidInput.selector);
        zapper.swapExactIn{value: 1 ether}(address(0), 2 ether, 0);
        vm.expectRevert(IPoolsmithZapper.PoolsmithZapper_InvalidInput.selector);
        zapper.swapExactIn(address(0), 0, 0);
        vm.expectRevert(IPoolsmithZapper.PoolsmithZapper_InvalidInput.selector);
        zapper.swapExactIn(address(0xdead), 1, 0);
        vm.expectRevert(IPoolsmithZapper.PoolsmithZapper_InvalidInput.selector);
        zapper.swapExactIn{value: 1}(address(usdc), 1, 0);
        vm.stopPrank();
    }

    function test_zapDeposit_rejectsSpendAboveSignedCapAndUnknownToken() public {
        usdc.mint(alice, 2000e6);
        vm.prank(alice);
        usdc.approve(address(zapper), 2000e6);
        IPoolsmithVault.DepositAuthorization memory _auth = _depositAuth(address(usdc), 1000e6, 13);
        IPoolsmithZapper.Route memory _route;
        bytes memory _sig = _signDeposit(_auth);
        vm.prank(alice);
        vm.expectRevert(IPoolsmithZapper.PoolsmithZapper_InvalidInput.selector);
        zapper.zapDeposit(_auth, _sig, 2000e6, _route);

        _auth = _depositAuth(address(0xdead), 1000e6, 14);
        _sig = _signDeposit(_auth);
        vm.prank(alice);
        vm.expectRevert(IPoolsmithZapper.PoolsmithZapper_InvalidInput.selector);
        zapper.zapDeposit(_auth, _sig, 1000e6, _route);
    }

    function test_zapDeposit_staleOracle_refusesInPoolLegButOutsideOnlyWorks() public {
        vm.warp(block.timestamp + 86_401);
        usdc.mint(alice, 4000e6);
        vm.prank(alice);
        usdc.approve(address(zapper), 4000e6);
        IPoolsmithVault.DepositAuthorization memory _auth = _depositAuth(address(usdc), 4000e6, 15);
        IPoolsmithZapper.Route memory _route =
            IPoolsmithZapper.Route({inPoolAmount: 100e6, inPoolLimit: 1, outsideAmount: 1900e6, outsideLimit: 0});
        bytes memory _sig = _signDeposit(_auth);
        vm.prank(alice);
        vm.expectRevert(IPoolsmithZapper.PoolsmithZapper_LimitOutsideBand.selector);
        zapper.zapDeposit(_auth, _sig, 4000e6, _route);

        _route.inPoolAmount = 0;
        _route.outsideAmount = 2000e6;
        vm.prank(alice);
        zapper.zapDeposit(_auth, _sig, 4000e6, _route);
        assertGt(vault.getAccount(id, alice).shares, 0);
    }

    function test_callback_onlyFromVault() public {
        vm.expectRevert(IPoolsmithZapper.PoolsmithZapper_Unauthorized.selector);
        zapper.onPoolsmithWithdraw(
            0, 0, address(usdc), alice, abi.encode(id, alice, IPoolsmithZapper.Route(0, 0, 0, 0))
        );
        vm.expectRevert(IPoolsmithZapper.PoolsmithZapper_Unauthorized.selector);
        zapper.unlockCallback("");
    }

    function test_constructor_rejectsHookedOutsidePool() public {
        PoolKey memory _hooked = outside;
        _hooked.hooks = IHooks(address(hook));
        vm.expectRevert(IPoolsmithZapper.PoolsmithZapper_InvalidOutsidePool.selector);
        new PoolsmithZapper(vault, _hooked);
    }

    /*//////////////////////////////////////////////////////////////
                                 PERMITS
    //////////////////////////////////////////////////////////////*/

    function test_zapDepositWithPermit_needsNoPriorApproval() public {
        uint256 _in = 1000e6;
        usdc.mint(alice, _in);
        IPoolsmithVault.DepositAuthorization memory _auth = _depositAuth(address(usdc), _in, 20);
        IPoolsmithZapper.Route memory _route =
            IPoolsmithZapper.Route({inPoolAmount: 100e6, inPoolLimit: 0, outsideAmount: 400e6, outsideLimit: 0});
        bytes memory _sig = _signDeposit(_auth);
        IPoolsmithZapper.Permit memory _permit = _signPermit(_in, alicePk);

        vm.prank(alice);
        zapper.zapDepositWithPermit(_auth, _sig, _in, _route, _permit);

        assertGt(vault.getAccount(id, alice).shares, 0, "shares to the signer");
        assertEq(usdc.allowance(alice, address(zapper)), 0, "the permit was spent exactly");
        assertEq(usdc.balanceOf(address(zapper)), 0, "zapper holds no USDC");
        assertEq(address(zapper).balance, 0, "zapper holds no ETH");
        _assertClaimsMatchBooks();
    }

    /// @notice Anyone can submit a permit from the mempool first; the zap must not depend on being the one to use it
    function test_zapDepositWithPermit_frontRunPermitStillSucceeds() public {
        uint256 _in = 1000e6;
        usdc.mint(alice, _in);
        IPoolsmithVault.DepositAuthorization memory _auth = _depositAuth(address(usdc), _in, 21);
        IPoolsmithZapper.Route memory _route =
            IPoolsmithZapper.Route({inPoolAmount: 100e6, inPoolLimit: 0, outsideAmount: 400e6, outsideLimit: 0});
        bytes memory _sig = _signDeposit(_auth);
        IPoolsmithZapper.Permit memory _permit = _signPermit(_in, alicePk);

        vm.prank(bob);
        usdc.permit(alice, address(zapper), _permit.value, _permit.deadline, _permit.v, _permit.r, _permit.s);
        assertEq(usdc.allowance(alice, address(zapper)), _in, "the front-runner set the allowance");

        vm.prank(alice);
        zapper.zapDepositWithPermit(_auth, _sig, _in, _route, _permit);
        assertGt(vault.getAccount(id, alice).shares, 0);
    }

    function test_zapDepositWithPermit_badPermitRevertsAtTheTransfer() public {
        uint256 _in = 1000e6;
        usdc.mint(alice, _in);
        IPoolsmithVault.DepositAuthorization memory _auth = _depositAuth(address(usdc), _in, 22);
        IPoolsmithZapper.Route memory _route;
        bytes memory _sig = _signDeposit(_auth);
        // Signed by someone else, so it does not apply to alice.
        IPoolsmithZapper.Permit memory _permit = _signPermit(_in, uint256(keccak256("mallory")));

        vm.prank(alice);
        vm.expectPartialRevert(IERC20Errors.ERC20InsufficientAllowance.selector);
        zapper.zapDepositWithPermit(_auth, _sig, _in, _route, _permit);
    }

    function test_zapDepositWithPermit_rejectsEthAuthorization() public {
        IPoolsmithVault.DepositAuthorization memory _auth = _depositAuth(address(0), 1 ether, 23);
        IPoolsmithZapper.Route memory _route;
        bytes memory _sig = _signDeposit(_auth);
        IPoolsmithZapper.Permit memory _permit = _signPermit(1, alicePk);
        vm.prank(alice);
        vm.expectRevert(IPoolsmithZapper.PoolsmithZapper_InvalidInput.selector);
        zapper.zapDepositWithPermit(_auth, _sig, 0, _route, _permit);
    }

    function test_swapExactInWithPermit_needsNoPriorApproval() public {
        usdc.mint(alice, 3000e6);
        IPoolsmithZapper.Permit memory _permit = _signPermit(3000e6, alicePk);
        uint256 _ethBefore = alice.balance;
        vm.prank(alice);
        uint256 _out = zapper.swapExactInWithPermit(3000e6, 1, _permit);
        assertGt(_out, 0);
        assertEq(alice.balance - _ethBefore, _out, "caller got the output");
        assertEq(usdc.balanceOf(alice), 0, "USDC spent");
        assertEq(usdc.allowance(alice, address(zapper)), 0, "the permit was spent exactly");
        assertEq(usdc.balanceOf(address(zapper)), 0, "no USDC left");
        assertEq(address(zapper).balance, 0, "no ETH left");
    }

    function test_swapExactInWithPermit_frontRunPermitStillSucceeds() public {
        usdc.mint(alice, 3000e6);
        IPoolsmithZapper.Permit memory _permit = _signPermit(3000e6, alicePk);
        vm.prank(bob);
        usdc.permit(alice, address(zapper), _permit.value, _permit.deadline, _permit.v, _permit.r, _permit.s);
        vm.prank(alice);
        uint256 _out = zapper.swapExactInWithPermit(3000e6, 1, _permit);
        assertGt(_out, 0);
    }

    function test_swapExactInWithPermit_badPermitRevertsAtTheTransfer() public {
        usdc.mint(alice, 3000e6);
        IPoolsmithZapper.Permit memory _permit = _signPermit(3000e6, uint256(keccak256("mallory")));
        vm.prank(alice);
        vm.expectPartialRevert(IERC20Errors.ERC20InsufficientAllowance.selector);
        zapper.swapExactInWithPermit(3000e6, 1, _permit);
    }

    function test_swapExactInWithPermit_expiredPermitRevertsAtTheTransfer() public {
        usdc.mint(alice, 3000e6);
        IPoolsmithZapper.Permit memory _permit = _signPermit(3000e6, alicePk);
        vm.warp(_permit.deadline + 1);
        vm.prank(alice);
        vm.expectPartialRevert(IERC20Errors.ERC20InsufficientAllowance.selector);
        zapper.swapExactInWithPermit(3000e6, 1, _permit);
    }

    function test_swapExactInWithPermit_belowMinOut_reverts() public {
        usdc.mint(alice, 3000e6);
        IPoolsmithZapper.Permit memory _permit = _signPermit(3000e6, alicePk);
        vm.prank(alice);
        vm.expectPartialRevert(IPoolsmithZapper.PoolsmithZapper_InsufficientOutput.selector);
        zapper.swapExactInWithPermit(3000e6, type(uint256).max, _permit);
    }

    function _depositAuth(address _token, uint256 _max, uint256 _nonce)
        internal
        view
        returns (IPoolsmithVault.DepositAuthorization memory)
    {
        return IPoolsmithVault.DepositAuthorization({
            strategyId: id,
            zapper: address(zapper),
            inputToken: _token,
            maxSpend: _max,
            minAmount0: 0,
            minAmount1: 0,
            nonce: _nonce,
            deadline: block.timestamp + 1 hours
        });
    }

    function _withdrawAuth(uint256 _shares, address _out, uint256 _minOut, uint256 _nonce)
        internal
        view
        returns (IPoolsmithVault.WithdrawAuthorization memory)
    {
        return IPoolsmithVault.WithdrawAuthorization({
            strategyId: id,
            shares: _shares,
            outputToken: _out,
            minOut: _minOut,
            recipient: alice,
            zapper: address(zapper),
            nonce: _nonce,
            deadline: block.timestamp + 1 hours
        });
    }

    function _oracleX96() internal view returns (uint256 _q) {
        (_q,) = vault.oraclePrice();
    }

    receive() external payable {}

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    /// @notice Sqrt price at the band edge for a direction, nudged inside
    function _bandEdge(bool _sellEth) internal view returns (uint160) {
        (uint256 _q,) = vault.oraclePrice();
        (uint24 _fSell, uint24 _fBuy) = hook.getFee();
        uint256 _edge = _sellEth ? _q * (1e6 - _fBuy) / 1e6 + 1 : _q * 1e6 / (1e6 - _fSell) - 1;
        uint160 _sqrt = _sqrtFromPrice(_edge);
        return _sellEth ? _sqrt + 1 : _sqrt - 1;
    }

    function _signDeposit(IPoolsmithVault.DepositAuthorization memory _a) internal view returns (bytes memory) {
        bytes32 _structHash = keccak256(
            abi.encode(
                DEPOSIT_TYPEHASH,
                _a.strategyId,
                _a.zapper,
                _a.inputToken,
                _a.maxSpend,
                _a.minAmount0,
                _a.minAmount1,
                _a.nonce,
                _a.deadline
            )
        );
        return _sign(_structHash);
    }

    function _signWithdraw(IPoolsmithVault.WithdrawAuthorization memory _a) internal view returns (bytes memory) {
        bytes32 _structHash = keccak256(
            abi.encode(
                WITHDRAW_TYPEHASH,
                _a.strategyId,
                _a.shares,
                _a.outputToken,
                _a.minOut,
                _a.recipient,
                _a.zapper,
                _a.nonce,
                _a.deadline
            )
        );
        return _sign(_structHash);
    }

    /// @notice A permit for the zapper to spend `_value` of the signer's USDC, valid for half an hour
    function _signPermit(uint256 _value, uint256 _pk) internal view returns (IPoolsmithZapper.Permit memory _p) {
        address _owner = vm.addr(_pk);
        uint256 _deadline = block.timestamp + 30 minutes;
        bytes32 _structHash = keccak256(
            abi.encode(
                keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"),
                _owner,
                address(zapper),
                _value,
                usdc.nonces(_owner),
                _deadline
            )
        );
        bytes32 _digest = keccak256(abi.encodePacked("\x19\x01", usdc.DOMAIN_SEPARATOR(), _structHash));
        (uint8 _v, bytes32 _r, bytes32 _s) = vm.sign(_pk, _digest);
        _p = IPoolsmithZapper.Permit({value: _value, deadline: _deadline, v: _v, r: _r, s: _s});
    }

    function _sign(bytes32 _structHash) internal view returns (bytes memory) {
        bytes32 _digest = keccak256(abi.encodePacked("\x19\x01", vault.DOMAIN_SEPARATOR(), _structHash));
        (uint8 _v, bytes32 _r, bytes32 _s) = vm.sign(alicePk, _digest);
        return abi.encodePacked(_r, _s, _v);
    }
}
