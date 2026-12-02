// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolManager} from "@uniswap/v4-core/src/PoolManager.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";

import {PoolsmithHook} from "../../src/contracts/PoolsmithHook.sol";
import {PoolsmithVault} from "../../src/contracts/PoolsmithVault.sol";
import {IPoolsmithHook} from "../../src/interfaces/IPoolsmithHook.sol";
import {IPoolsmithVault} from "../../src/interfaces/IPoolsmithVault.sol";
import {HookMiner} from "../../src/vendor/uniswap-hookminer/HookMiner.sol";
import {PoolsmithParams} from "../../script/PoolsmithParams.sol";
import {MockAggregator} from "../mocks/MockAggregator.sol";
import {MockUSDC} from "../mocks/MockUSDC.sol";

/// @notice Real PoolManager, hook and vault, with mock feeds and USDC
abstract contract IntegrationBase is Test {
    using StateLibrary for IPoolManager;

    PoolManager internal manager;
    PoolsmithHook internal hook;
    PoolsmithVault internal vault;
    MockUSDC internal usdc;
    MockAggregator internal ethUsd;
    MockAggregator internal usdcUsd;
    PoolSwapTest internal swapRouter;
    PoolKey internal key;
    PoolId internal poolId;

    address internal smith = makeAddr("smith");
    address internal carol = makeAddr("carol");
    address internal bob = makeAddr("bob");
    address internal trader = makeAddr("trader");
    address internal keeper = makeAddr("keeper");

    /// @notice Every smith that forged in this test, for the claims check
    address[] internal smiths;

    uint256 internal constant ETH_PRICE = 3000e8;

    function setUp() public virtual {
        vm.warp(1_750_000_000);
        vm.roll(1000);
        vm.fee(1 gwei);

        manager = new PoolManager(address(this));
        usdc = new MockUSDC();
        ethUsd = new MockAggregator(8, int256(_initialEthPrice()));
        usdcUsd = new MockAggregator(8, 1e8);
        swapRouter = new PoolSwapTest(manager);

        // The hook is deployed first at a mined address and names the vault deployed right after it.
        address _predictedVault = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 1);
        bytes memory _args = abi.encode(
            address(manager),
            _predictedVault,
            address(usdc),
            PoolsmithParams.TICK_SPACING,
            PoolsmithParams.MAX_TEMP_FEE_BLOCK_GAP,
            PoolsmithParams.feeConfig()
        );
        (address _hookAddress, bytes32 _salt) =
            HookMiner.find(address(this), PoolsmithParams.HOOK_FLAGS, type(PoolsmithHook).creationCode, _args);
        hook = new PoolsmithHook{salt: _salt}(
            manager,
            _predictedVault,
            address(usdc),
            PoolsmithParams.TICK_SPACING,
            PoolsmithParams.MAX_TEMP_FEE_BLOCK_GAP,
            PoolsmithParams.feeConfig()
        );
        assertEq(address(hook), _hookAddress, "hook address");
        vault = new PoolsmithVault(
            manager, hook, ethUsd, usdcUsd, PoolsmithParams.FEED_HEARTBEAT, PoolsmithParams.FEED_HEARTBEAT
        );
        assertEq(address(vault), _predictedVault, "vault address");

        key = hook.poolKey();
        poolId = hook.poolId();
    }

    /// @notice ETH/USD answer the feed starts at (8 decimals); the replay starts from real history instead
    function _initialEthPrice() internal view virtual returns (uint256) {
        return ETH_PRICE;
    }

    /*//////////////////////////////////////////////////////////////
                                ACTORS
    //////////////////////////////////////////////////////////////*/

    function _config(int24 _halfWidth, uint24 _royaltyE6)
        internal
        pure
        returns (IPoolsmithVault.StrategyConfig memory)
    {
        return IPoolsmithVault.StrategyConfig({
            halfWidth: _halfWidth,
            trigger: _halfWidth / 2,
            cooldown: 1 hours,
            maxRebalancesPerDay: 6,
            floorShareE6: 100_000,
            keeperShareE6: 100_000,
            royaltyE6: _royaltyE6
        });
    }

    function _forge(address _smith, IPoolsmithVault.StrategyConfig memory _c, uint256 _eth, uint256 _usdc)
        internal
        returns (uint256 _id)
    {
        vm.deal(_smith, _smith.balance + _eth);
        usdc.mint(_smith, _usdc);
        vm.startPrank(_smith);
        usdc.approve(address(vault), _usdc);
        _id = vault.forge{value: _eth}(_c, _usdc, 0, "Test");
        vm.stopPrank();
        bool _known;
        for (uint256 _i; _i < smiths.length; _i++) {
            if (smiths[_i] == _smith) _known = true;
        }
        if (!_known) smiths.push(_smith);
    }

    function _deposit(address _user, uint256 _id, uint256 _eth, uint256 _usdc)
        internal
        returns (uint256 _shares, uint256 _amount0, uint256 _amount1)
    {
        vm.deal(_user, _user.balance + _eth);
        usdc.mint(_user, _usdc);
        vm.startPrank(_user);
        usdc.approve(address(vault), _usdc);
        (_shares, _amount0, _amount1) = vault.deposit{value: _eth}(_id, _usdc, 0);
        vm.stopPrank();
    }

    /// @notice Exact-input swap by the trader, stopping at a price limit
    function _swap(bool _zeroForOne, uint256 _amountIn, uint160 _limit) internal returns (BalanceDelta _delta) {
        if (_limit == 0) _limit = _zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        uint256 _msgValue;
        if (_zeroForOne) {
            vm.deal(trader, trader.balance + _amountIn);
            _msgValue = _amountIn;
        } else {
            usdc.mint(trader, _amountIn);
            vm.prank(trader);
            usdc.approve(address(swapRouter), _amountIn);
        }
        vm.prank(trader);
        _delta = swapRouter.swap{value: _msgValue}(
            key,
            SwapParams({zeroForOne: _zeroForOne, amountSpecified: -int256(_amountIn), sqrtPriceLimitX96: _limit}),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );
    }

    /// @notice A swap by the trader of any of the four kinds, carrying hookData and optionally a gas limit
    /// @param _amountSpecified Negative for exact input, positive for exact output
    /// @param _limit Price limit, 0 for none
    /// @param _gas Gas for the router call, 0 to leave it unset
    function _swapExact(bool _zeroForOne, int256 _amountSpecified, uint160 _limit, bytes memory _hookData, uint256 _gas)
        internal
        returns (BalanceDelta _delta)
    {
        if (_limit == 0) _limit = _zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        // Fund the trader generously: the router refunds unused ETH and an unused allowance costs nothing.
        vm.deal(trader, trader.balance + 100 ether);
        usdc.mint(trader, 1_000_000e6);
        vm.startPrank(trader);
        usdc.approve(address(swapRouter), type(uint256).max);
        SwapParams memory _params =
            SwapParams({zeroForOne: _zeroForOne, amountSpecified: _amountSpecified, sqrtPriceLimitX96: _limit});
        PoolSwapTest.TestSettings memory _settings =
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false});
        uint256 _msgValue = _zeroForOne ? 50 ether : 0;
        if (_gas == 0) _delta = swapRouter.swap{value: _msgValue}(key, _params, _settings, _hookData);
        else _delta = swapRouter.swap{value: _msgValue, gas: _gas}(key, _params, _settings, _hookData);
        vm.stopPrank();
    }

    /// @notice Arbitrage the pool to the oracle price (a stand-in for outside arbitrageurs)
    function _arbToOracle() internal {
        _arbPartWay(10_000);
    }

    /// @notice Arbitrage the pool a fraction of the way (in square-root price) towards the oracle price
    /// @param _bps Fraction of the distance in basis points; 10,000 reaches the oracle price
    function _arbPartWay(uint256 _bps) internal {
        (uint256 _priceX96,) = vault.oraclePrice();
        uint160 _target = _sqrtFromPrice(_priceX96);
        (uint160 _current,,,) = IPoolManager(address(manager)).getSlot0(poolId);
        uint160 _limit = _target > _current
            ? uint160(_current + (uint256(_target) - _current) * _bps / 10_000)
            : uint160(_current - (uint256(_current) - _target) * _bps / 10_000);
        if (_limit == _current) return;
        if (_target < _current) _swap(true, 1_000_000 ether, _limit);
        else _swap(false, 1e18, _limit);
    }

    /// @notice Deposit amounts for a size in hundredths of an ETH, with the other token at 3000 USDC per ETH and
    ///         doubled, so that `_usdcLimited` picks which token limits the deposit
    function _depositSize(uint256 _hundredths, bool _usdcLimited) internal pure returns (uint256 _eth, uint256 _usdc) {
        _eth = 1 ether * _hundredths / 100;
        _usdc = 3000e6 * _hundredths / 100;
        if (_usdcLimited) _eth = _eth * 2;
        else _usdc = _usdc * 2;
    }

    /// @notice Moves the oracle to a new ETH price, updated now
    function _setEthPrice(uint256 _price8) internal {
        ethUsd.set(int256(_price8));
        usdcUsd.set(1e8);
    }

    /// @notice Advances time and blocks together, refreshing the feeds as Chainlink's heartbeat would
    function _advance(uint256 _seconds) internal {
        vm.warp(block.timestamp + _seconds);
        vm.roll(block.number + (_seconds == 0 ? 1 : _seconds));
        ethUsd.set(ethUsd.answer());
        usdcUsd.set(usdcUsd.answer());
    }

    /*//////////////////////////////////////////////////////////////
                                CHECKS
    //////////////////////////////////////////////////////////////*/

    /// @notice What the vault's ledgers add up to, per currency
    function _books() internal view returns (uint256 _books0, uint256 _books1) {
        for (uint256 _id = 1; _id <= vault.strategyCount(); _id++) {
            IPoolsmithVault.Strategy memory _s = vault.getStrategy(_id);
            _books0 += _s.idle0 + _s.budget0;
            _books1 += _s.idle1 + _s.budget1;
        }
        for (uint256 _i; _i < smiths.length; _i++) {
            (uint256 _r0, uint256 _r1) = vault.royaltiesOf(smiths[_i]);
            _books0 += _r0;
            _books1 += _r1;
        }
    }

    /// @notice The vault's ERC-6909 claims equal the sum of every ledger it keeps, per currency. Exact on purpose in
    ///         every test where nobody donates to the vault; the one adversarial test that does uses
    ///         `_assertClaimsCoverBooks` instead
    function _assertClaimsMatchBooks() internal view {
        (uint256 _books0, uint256 _books1) = _books();
        assertEq(manager.balanceOf(address(vault), Currency.wrap(address(0)).toId()), _books0, "ETH claims vs books");
        assertEq(
            manager.balanceOf(address(vault), Currency.wrap(address(usdc)).toId()), _books1, "USDC claims vs books"
        );
    }

    /// @notice The claims cover the ledgers, and may exceed them. Anyone can `settleFor` the vault, which leaves it
    ///         claims no ledger owns; that surplus is harmless (nobody can withdraw it), a shortfall never is
    /// @return _surplus0 ETH claims above the books
    /// @return _surplus1 USDC claims above the books
    function _assertClaimsCoverBooks() internal view returns (uint256 _surplus0, uint256 _surplus1) {
        (uint256 _books0, uint256 _books1) = _books();
        uint256 _claims0 = manager.balanceOf(address(vault), Currency.wrap(address(0)).toId());
        uint256 _claims1 = manager.balanceOf(address(vault), Currency.wrap(address(usdc)).toId());
        assertGe(_claims0, _books0, "ETH claims cover the books");
        assertGe(_claims1, _books1, "USDC claims cover the books");
        (_surplus0, _surplus1) = (_claims0 - _books0, _claims1 - _books1);
    }

    /// @notice Value in USDC raw units at the oracle price
    function _value(uint256 _amount0, uint256 _amount1) internal view returns (uint256) {
        (uint256 _priceX96,) = vault.oraclePrice();
        return _amount0 * _priceX96 / (1 << 96) + _amount1;
    }

    function _sqrtFromPrice(uint256 _priceX96) internal pure returns (uint160) {
        return uint160(_sqrt(_priceX96 << 96));
    }

    function _sqrt(uint256 _x) internal pure returns (uint256 _z) {
        if (_x == 0) return 0;
        _z = _x;
        uint256 _y = (_x + 1) / 2;
        while (_y < _z) {
            _z = _y;
            _y = (_x / _y + _y) / 2;
        }
    }
}
