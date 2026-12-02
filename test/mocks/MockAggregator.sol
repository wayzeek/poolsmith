// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {IAggregatorV3} from "../../src/interfaces/IAggregatorV3.sol";

/// @notice Chainlink-shaped feed whose answer and update time the test sets
contract MockAggregator is IAggregatorV3 {
    uint8 public immutable decimals;
    int256 public answer;
    uint256 public updatedAt;
    uint80 public roundId;
    bool public reverting;

    constructor(uint8 _decimals, int256 _answer) {
        decimals = _decimals;
        set(_answer);
    }

    /// @notice Sets a new answer, updated now
    function set(int256 _answer) public {
        answer = _answer;
        updatedAt = block.timestamp;
        roundId++;
    }

    /// @notice Sets a new answer with an explicit update time
    function setAt(int256 _answer, uint256 _updatedAt) external {
        answer = _answer;
        updatedAt = _updatedAt;
        roundId++;
    }

    /// @notice Makes latestRoundData revert, like a paused or misconfigured proxy
    function setReverting(bool _reverting) external {
        reverting = _reverting;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        require(!reverting, "feed down");
        return (roundId, answer, updatedAt, updatedAt, roundId);
    }
}
