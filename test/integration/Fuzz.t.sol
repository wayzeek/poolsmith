// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";

import {IPoolsmithVault} from "../../src/interfaces/IPoolsmithVault.sol";
import {IntegrationBase} from "./IntegrationBase.sol";

/// @notice Property tests of the vault's boundaries: what a round trip can return, and when a rebalance is allowed
contract FuzzTest is IntegrationBase {
    using StateLibrary for IPoolManager;

    uint256 internal id;

    function setUp() public override {
        super.setUp();
        id = _forge(smith, _config(700, 200_000), 10 ether, 30_000e6);
    }

    /// @notice Depositing and withdrawing every share at once, with nothing traded in between, never returns more
    ///         than was paid in, in either token or in value, and leaves the claims equal to the books
    function testFuzz_roundTripNeverProfits(uint256 _hundredths, bool _usdcLimited) public {
        // 0.01 to 100 ETH against a 10 ETH strategy: a thousandth of it to ten times it (twenty on the doubled side).
        _hundredths = bound(_hundredths, 1, 10_000);
        (uint256 _eth, uint256 _usdc) = _depositSize(_hundredths, _usdcLimited);

        (uint256 _shares, uint256 _paid0, uint256 _paid1) = _deposit(bob, id, _eth, _usdc);
        vm.roll(block.number + 1);
        vm.prank(bob);
        IPoolsmithVault.WithdrawResult memory _r = vault.withdraw(id, _shares, 0, 0, bob);

        uint256 _back0 = _r.payout0 + _r.royalty0;
        uint256 _back1 = _r.payout1 + _r.royalty1;
        assertLe(_back0, _paid0, "ETH back <= ETH paid");
        assertLe(_back1, _paid1, "USDC back <= USDC paid");
        assertLe(_value(_back0, _back1), _value(_paid0, _paid1), "value back <= value paid");
        // No fees and no price move, so there is no gain to charge a royalty on.
        assertEq(_r.royalty0 + _r.royalty1, 0, "no royalty without a gain");
        assertEq(vault.getAccount(id, bob).shares, 0);
        _assertClaimsMatchBooks();
    }

    /// @notice After a move of the oracle large enough for the rules to allow a rebalance, and a pool that has been
    ///         arbitraged any part of the way to it, a poke succeeds exactly when the pool price is inside the band
    ///         of ordinary arbitrage friction around the oracle, and otherwise reverts with PriceOutsideBand
    /// @dev The expected band is recomputed here with the vault's own formula, so this checks that poke follows the
    ///      band, not that the band's formula is right: a regression inside the formula would be copied, not caught
    function testFuzz_pokeSucceedsIffPoolInsideBand(uint256 _moveBps, bool _up, uint256 _arbBps) public {
        // 5% is about 488 ticks, past the 350-tick trigger so the rules allow a rebalance; 30% stays far from the
        // ends of the price range and well inside what the feeds could report in a day.
        _moveBps = bound(_moveBps, 500, 3000);
        // Half the runs arbitrage any part of the way, from none to all; the other half stop within the last 2% of
        // the distance, because the band is only a fraction of a percent wide and a uniform range rarely lands in it.
        _arbBps = _arbBps % 2 == 0 ? bound(_arbBps, 0, 10_000) : bound(_arbBps, 9_800, 10_000);

        _advance(2 hours);
        _setEthPrice(ETH_PRICE * (_up ? 10_000 + _moveBps : 10_000 - _moveBps) / 10_000);
        _arbPartWay(_arbBps);
        vm.roll(block.number + 1);

        // The vault's own test of the band: (1 - f_buy) Q <= P <= Q / (1 - f_sell), with the hook's fees now.
        (uint256 _q,) = vault.oraclePrice();
        (uint160 _sqrtPriceX96,,,) = IPoolManager(address(manager)).getSlot0(poolId);
        (uint24 _feeSell, uint24 _feeBuy) = hook.getFee();
        uint256 _p = FullMath.mulDiv(_sqrtPriceX96, _sqrtPriceX96, 1 << 96);
        bool _inside = _p >= FullMath.mulDiv(_q, 1e6 - _feeBuy, 1e6) && _p <= FullMath.mulDiv(_q, 1e6, 1e6 - _feeSell);

        vm.prank(keeper);
        if (!_inside) vm.expectRevert(IPoolsmithVault.PoolsmithVault_PriceOutsideBand.selector);
        vault.poke(id);
        _assertClaimsMatchBooks();
    }
}
