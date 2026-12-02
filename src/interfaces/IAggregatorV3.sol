// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

/// @title IAggregatorV3
/// @notice The part of Chainlink's AggregatorV3Interface that Poolsmith reads
interface IAggregatorV3 {
    /// @notice Number of decimals in the answer
    function decimals() external view returns (uint8 _decimals);

    /// @notice Latest round of the feed
    /// @return _roundId Round id
    /// @return _answer Price
    /// @return _startedAt When the round started
    /// @return _updatedAt When the answer was last updated
    /// @return _answeredInRound Round in which the answer was computed
    function latestRoundData()
        external
        view
        returns (uint80 _roundId, int256 _answer, uint256 _startedAt, uint256 _updatedAt, uint80 _answeredInRound);
}
