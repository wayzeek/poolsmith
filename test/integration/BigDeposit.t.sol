// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {IntegrationBase} from "./IntegrationBase.sol";

/// @notice Deposits of any size relative to the strategy, limited by either token, must succeed
contract BigDepositTest is IntegrationBase {
    function testFuzz_depositAnySize(uint256 _hundredths, bool _usdcLimited) public {
        uint256 _id = _forge(smith, _config(700, 200_000), 10 ether, 30_000e6);
        // 0.01 to 100 ETH against a 10 ETH strategy: a thousandth of it to ten times it (twenty on the doubled side).
        _hundredths = bound(_hundredths, 1, 10_000);
        (uint256 _eth, uint256 _usdc) = _depositSize(_hundredths, _usdcLimited);
        (uint256 _shares, uint256 _a0, uint256 _a1) = _deposit(bob, _id, _eth, _usdc);
        assertGt(_shares, 0);
        assertLe(_a0, _eth);
        assertLe(_a1, _usdc);
        _assertClaimsMatchBooks();
    }
}
