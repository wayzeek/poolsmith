// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IntegrationBase} from "./IntegrationBase.sol";

/// @notice Deposits of any size relative to the strategy, limited by either token, must succeed
contract BigDepositTest is IntegrationBase {
    function testFuzz_depositAnySize(uint256 _tenths, bool _usdcLimited) public {
        uint256 _id = _forge(smith, _config(700, 200_000), 10 ether, 30_000e6);
        // From a hundredth of the strategy to a thousand times it.
        _tenths = bound(_tenths, 1, 10_000);
        uint256 _eth = 1 ether * _tenths / 100;
        uint256 _usdc = 3000e6 * _tenths / 100;
        if (_usdcLimited) _eth = _eth * 2;
        else _usdc = _usdc * 2;
        (uint256 _shares, uint256 _a0, uint256 _a1) = _deposit(bob, _id, _eth, _usdc);
        assertGt(_shares, 0);
        assertLe(_a0, _eth);
        assertLe(_a1, _usdc);
        _assertClaimsMatchBooks();
    }
}
