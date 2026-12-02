// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";

import {VolatileFeeConfig} from "../src/vendor/uniswap-volatile/interfaces/IVolatileFeeConfiguration.sol";

/// @title PoolsmithParams
/// @notice Deployment settings shared by the deploy script and the tests. The reasoning behind each value is in
///         docs/design.md under "Fee engine settings"
library PoolsmithParams {
    /// @notice Pool tick spacing: one tick step is about half the resting spread, following Uniswap's VolatilePair
    ///         pools (4 on Ethereum, 1 on Robinhood Chain)
    int24 internal constant TICK_SPACING = 2;

    /// @notice One block: the smallest backrun window Unichain's 1 s blocks can express
    uint256 internal constant MAX_TEMP_FEE_BLOCK_GAP = 1;

    /// @notice Chainlink heartbeat of both Unichain feeds, in seconds
    uint256 internal constant FEED_HEARTBEAT = 86_400;

    /// @notice Hook permission flags the hook address must carry
    uint160 internal constant HOOK_FLAGS = uint160(
        Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_ADD_LIQUIDITY_FLAG | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG
            | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG
            | Hooks.BEFORE_DONATE_FLAG
    );

    /// @notice Fee engine settings for Unichain's 1 s blocks, interpolated on a log scale between Uniswap's
    ///         Ethereum (12 s) and Robinhood Chain (about 0.1 s) settings
    function feeConfig() internal pure returns (VolatileFeeConfig memory _config) {
        _config = VolatileFeeConfig({
            restingSpreadE6: 390,
            backrunCaptureFractionE6: 500_000,
            midFadeRateE6: 4_000_000,
            maxMidFadeE6: 97,
            skewRateE6: 1_000_000,
            maxSkewStepE6: 105,
            maxSkewE6: 347,
            backrunThresholdE6: 217,
            restoreFractionE6: 1_000_000,
            restoreThresholdE6: 217
        });
    }
}
