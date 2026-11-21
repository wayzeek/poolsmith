// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";

import {PoolsmithZapper} from "../../src/contracts/PoolsmithZapper.sol";
import {IPoolsmithVault} from "../../src/interfaces/IPoolsmithVault.sol";
import {IPoolsmithZapper} from "../../src/interfaces/IPoolsmithZapper.sol";
import {DeployOutsidePool} from "../../script/DeployOutsidePool.s.sol";
import {OutsideLiquidityProvider} from "../../script/OutsideLiquidityProvider.sol";
import {IntegrationBase} from "./IntegrationBase.sol";

/// @notice The outside-pool script: sizing, reuse rules, the seeded pool, and a single-token deposit through it
contract OutsidePoolTest is IntegrationBase {
    using StateLibrary for IPoolManager;
    using PoolIdLibrary for PoolKey;

    bytes32 internal constant DEPOSIT_TYPEHASH = keccak256(
        "DepositAuthorization(uint256 strategyId,address zapper,address inputToken,uint256 maxSpend,uint256 minAmount0,uint256 minAmount1,uint256 nonce,uint256 deadline)"
    );
    uint256 internal constant SEED = 5_000e6;

    DeployOutsidePool internal script;
    uint160 internal oracleSqrt;

    function setUp() public override {
        super.setUp();
        script = new DeployOutsidePool();
        (uint256 _q,) = vault.oraclePrice();
        oracleSqrt = script.sqrtPriceFromX96(_q);
        // The script contract stands in for the broadcaster: it holds the funds and owns the provider.
        vm.deal(address(script), 100 ether);
        usdc.mint(address(script), 1_000_000e6);
    }

    function _plan() internal view returns (DeployOutsidePool.Plan memory) {
        return script.plan(IPoolManager(address(manager)), address(usdc), oracleSqrt, 450, 10, 2000, SEED);
    }

    function test_sqrtPriceFromX96_squaresBackToThePrice() public view {
        (uint256 _q,) = vault.oraclePrice();
        uint256 _back = uint256(oracleSqrt) * uint256(oracleSqrt) >> 96;
        assertApproxEqRel(_back, _q, 1e9, "within 1e-9");
    }

    function test_plan_newPool_usesOraclePriceAndFitsTheSeed() public view {
        DeployOutsidePool.Plan memory _p = _plan();
        assertFalse(_p.exists);
        assertEq(_p.sqrtPriceX96, oracleSqrt);
        assertLe(_p.amount1, SEED, "USDC within the seed");
        assertGt(_p.amount1, SEED - SEED / 100, "USDC nearly all used");
        assertLt(_p.tickLower, _p.tickUpper);
        assertEq(_p.tickLower % 10, 0);
        assertEq(_p.tickUpper % 10, 0);
        // At 3000 USD per ETH the ETH side is worth about the USDC side, give or take the range's skew.
        uint256 _ethValue = _value(_p.amount0, 0);
        assertApproxEqRel(_ethValue, _p.amount1, 0.05e18, "balanced sides");
    }

    function test_plan_existingPoolAtOraclePrice_isReused() public {
        DeployOutsidePool.Plan memory _p = _plan();
        manager.initialize(_p.key, oracleSqrt + oracleSqrt / 1000);
        DeployOutsidePool.Plan memory _again = _plan();
        assertTrue(_again.exists);
        assertEq(_again.sqrtPriceX96, oracleSqrt + oracleSqrt / 1000, "keeps the pool's own price");
    }

    function test_plan_existingPoolAtWrongPrice_reverts() public {
        DeployOutsidePool.Plan memory _p = _plan();
        // 4004 against 1618 on the live chain is the real case; here, half the price (a 29% lower sqrt).
        uint160 _wrong = oracleSqrt * 7 / 10;
        manager.initialize(_p.key, _wrong);
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployOutsidePool.DeployOutsidePool_ExistingPoolMispriced.selector, _wrong, oracleSqrt
            )
        );
        script.plan(IPoolManager(address(manager)), address(usdc), oracleSqrt, 450, 10, 2000, SEED);
    }

    function test_plan_zeroSeed_reverts() public {
        vm.expectRevert(DeployOutsidePool.DeployOutsidePool_NoLiquidity.selector);
        script.plan(IPoolManager(address(manager)), address(usdc), oracleSqrt, 450, 10, 2000, 0);
    }

    function test_seedAndDeploy_createsThePoolPinsTheZapperAndLeavesNothingBehind() public {
        DeployOutsidePool.Plan memory _p = _plan();
        uint256 _ethBefore = address(script).balance;
        uint256 _usdcBefore = usdc.balanceOf(address(script));
        (OutsideLiquidityProvider _provider, PoolsmithZapper _zapper) =
            script.seedAndDeploy(IPoolManager(address(manager)), vault, address(usdc), _p);

        (uint160 _sqrt,,,) = IPoolManager(address(manager)).getSlot0(_p.key.toId());
        assertEq(_sqrt, oracleSqrt, "initialised at the oracle price");
        assertEq(IPoolManager(address(manager)).getLiquidity(_p.key.toId()), _p.liquidity, "seeded");
        assertEq(_ethBefore - address(script).balance, _p.amount0, "spent the planned ETH, the pad came back");
        assertEq(_usdcBefore - usdc.balanceOf(address(script)), _p.amount1, "spent the planned USDC");
        assertEq(address(_provider).balance, 0);
        assertEq(usdc.balanceOf(address(_provider)), 0);
        assertEq(_provider.OWNER(), address(script));

        PoolKey memory _pinned = _zapper.outsideKey();
        assertEq(PoolId_unwrap(_pinned), PoolId_unwrap(_p.key), "zapper pinned to the new pool");
        assertEq(address(_zapper.VAULT()), address(vault));
    }

    function test_provider_onlyOwnerAndOwnerCanWithdraw() public {
        DeployOutsidePool.Plan memory _p = _plan();
        (OutsideLiquidityProvider _provider,) =
            script.seedAndDeploy(IPoolManager(address(manager)), vault, address(usdc), _p);
        ModifyLiquidityParams memory _out = ModifyLiquidityParams({
            tickLower: _p.tickLower,
            tickUpper: _p.tickUpper,
            liquidityDelta: -int256(uint256(_p.liquidity)),
            salt: 0
        });

        vm.prank(makeAddr("thief"));
        vm.expectRevert(OutsideLiquidityProvider.OutsideLiquidityProvider_NotOwner.selector);
        _provider.modify(_p.key, _out);

        uint256 _ethBefore = address(script).balance;
        uint256 _usdcBefore = usdc.balanceOf(address(script));
        vm.prank(address(script));
        _provider.modify(_p.key, _out);
        // Rounding favours the pool by a unit or two.
        assertApproxEqAbs(address(script).balance - _ethBefore, _p.amount0, 2);
        assertApproxEqAbs(usdc.balanceOf(address(script)) - _usdcBefore, _p.amount1, 2);
        assertEq(IPoolManager(address(manager)).getLiquidity(_p.key.toId()), 0);
    }

    /// @notice The whole point: a depositor with only USDC gets a fair mix through the pool the script built
    function test_singleTokenDeposit_throughTheScriptsPool() public {
        uint256 _id = _forge(smith, _config(700, 200_000), 10 ether, 30_000e6);
        DeployOutsidePool.Plan memory _p = script.plan(
            IPoolManager(address(manager)), address(usdc), oracleSqrt, 450, 10, 2000, 200_000e6
        );
        (, PoolsmithZapper _zapper) = script.seedAndDeploy(IPoolManager(address(manager)), vault, address(usdc), _p);
        vm.roll(block.number + 1);

        (address _alice, uint256 _alicePk) = makeAddrAndKey("alice");
        uint256 _in = 1_000e6;
        usdc.mint(_alice, _in);
        vm.prank(_alice);
        usdc.approve(address(_zapper), _in);

        // What a matched 1 ETH deposit costs in USDC gives the strategy's mix; the swap share follows from it.
        (,, uint256 _usdcPerEth) = _deposit(bob, _id, 1 ether, 1_000_000e6);
        (uint256 _q,) = vault.oraclePrice();
        uint256 _usdcPerEthAtOracle = 1 ether * _q / (1 << 96);
        uint256 _swap = _in * _usdcPerEthAtOracle / (_usdcPerEthAtOracle + _usdcPerEth);
        vm.roll(block.number + 1);

        IPoolsmithVault.DepositAuthorization memory _auth = IPoolsmithVault.DepositAuthorization({
            strategyId: _id,
            zapper: address(_zapper),
            inputToken: address(usdc),
            maxSpend: _in,
            minAmount0: 0,
            minAmount1: 0,
            nonce: 1,
            deadline: block.timestamp + 1 hours
        });
        bytes memory _sig = _sign(_alicePk, _auth);
        IPoolsmithZapper.Route memory _route =
            IPoolsmithZapper.Route({inPoolAmount: 0, inPoolLimit: 0, outsideAmount: _swap, outsideLimit: 0});
        vm.prank(_alice);
        _zapper.zapDeposit(_auth, _sig, _in, _route);

        IPoolsmithVault.Account memory _a = vault.getAccount(_id, _alice);
        assertGt(_a.shares, 0, "shares to the signer");
        // Never charged more than the amount typed, and the value in is close to the value out.
        assertLe(_in - usdc.balanceOf(_alice), _in, "spend within the cap");
        assertGe(_value(_a.basis0, _a.basis1), _in * 99 / 100, "lost under 1% to fees and price impact");
        assertEq(address(_zapper).balance, 0);
        assertEq(usdc.balanceOf(address(_zapper)), 0);
    }

    function PoolId_unwrap(PoolKey memory _k) internal pure returns (bytes32) {
        return keccak256(abi.encode(_k));
    }

    function _sign(uint256 _pk, IPoolsmithVault.DepositAuthorization memory _a) internal view returns (bytes memory) {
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
        bytes32 _digest = keccak256(abi.encodePacked("\x19\x01", vault.DOMAIN_SEPARATOR(), _structHash));
        (uint8 _v, bytes32 _r, bytes32 _s) = vm.sign(_pk, _digest);
        return abi.encodePacked(_r, _s, _v);
    }

    receive() external payable {}
}
