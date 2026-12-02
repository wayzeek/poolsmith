// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

/// @title AutopilotLib
/// @notice The gas budget of the in-swap rebalance, in one place so the hook, the vault and the scripts cannot drift
///         apart. Every number is a measurement with a stated multiplier; test/integration/Autopilot.t.sol re-measures
///         each one and fails when a code change makes it too small
/// @dev How the pieces stack up inside one swap, outermost first:
///      - the hook needs `MIN_GAS` left when afterSwap starts, and forwards all of it except `POST_RESERVE`;
///      - the vault spends `PRELOOP_GAS` reading the oracle, the pool price and the fee before it looks at a candidate;
///      - each candidate runs with at most `REBALANCE_GAS_CAP`, and a candidate is only started while
///        `REBALANCE_GAS_CAP + SETTLE_RESERVE` is left;
///      - after the last candidate the vault nets its claims and moves the reward, within `SETTLE_RESERVE`.
library AutopilotLib {
    /// @notice Most strategy ids one swap may carry; the hook reads that many 32-byte words of hookData
    /// @dev A design choice, not a measurement: two rebalances already add about 1.3M to 1.4M gas to a swap and
    ///      `gasFor(2)` to about 2.5M, and each further id adds a full `REBALANCE_GAS_CAP` to what a swapper must send
    uint256 internal constant MAX_CANDIDATES = 2;

    /// @notice Gas cap of one rebalance. The most one costs in the tests is 637k, for a first rebalance in a
    ///         transaction whose new base and limit ranges both initialise fresh ticks and which collects fees from
    ///         three positions; 850k is 1.33 times that
    uint256 internal constant REBALANCE_GAS_CAP = 850_000;

    /// @notice Gas kept back after the last candidate for netting claims and moving the reward. The whole
    ///         per-swap work around the candidates (decode, oracle, netting, transfer, burn) measures 78k, an upper
    ///         bound on its post-loop part, so 120k is 1.5 times that
    uint256 internal constant SETTLE_RESERVE = 120_000;

    /// @notice Gas `onSwap` spends before the first candidate: two feed reads, the pool price, the hook's fee and
    ///         the guard. Measured at 25k with every account cold, rounded up to 40k (1.6 times)
    uint256 internal constant PRELOOP_GAS = 40_000;

    /// @notice Gas the hook withholds from the vault for the rest of the swap: its own burn, the PoolManager's
    ///         accounting and the router's settlement. It assumes a router that settles one ERC-20 leg and one take.
    ///         PoolSwapTest, the reference router, spends under 70k for a whole plain swap, so 200k is about three
    ///         times its entire cost; a router with heavier settlement (Permit2, several hops) needs more and must
    ///         pass more gas, which only makes autopilot run, never fail the swap
    uint256 internal constant POST_RESERVE = 200_000;

    /// @notice Gas a swap needs when the hook starts autopilot: anything less takes the plain path
    uint256 internal constant MIN_GAS = PRELOOP_GAS + REBALANCE_GAS_CAP + SETTLE_RESERVE + POST_RESERVE;

    /// @notice Gas a swap spends before the hook is reached (unlock, the pool's own swap and its fee), as an
    ///         allowance for transactions that set an explicit gas limit. The largest case measured is a realignment
    ///         across a 10% price move, which spends about 190k inside the PoolManager's swap; 400k is twice that
    uint256 internal constant SWAP_BODY_ALLOWANCE = 400_000;

    /// @notice Gas a rebalance costs outside the meter of its own call, charged for each candidate that rebalances:
    ///         the candidate check, the self-call, its event and the return. Measured at 16.5k as the difference
    ///         between a two- and a one-candidate swap, so 20k is 1.2 times that
    uint256 internal constant CANDIDATE_GAS_OVERHEAD = 20_000;

    /// @notice Gas the swap spends once however many candidates rebalance: the hook's decode and call, the vault's
    ///         pre-loop reads, the netting, the claims transfer and the hook's burn. Charged to the first candidate
    ///         that rebalances.
    ///         Measured at 78k, so 85k is 1.09 times that
    uint256 internal constant SHARED_GAS_OVERHEAD = 85_000;

    /// @notice Gas limit for a transaction whose swap carries `_candidates` ids and rebalances all of them
    /// @param _candidates Number of ids carried, at most MAX_CANDIDATES
    /// @return _gas Gas limit to set
    function gasFor(uint256 _candidates) internal pure returns (uint256 _gas) {
        _gas = SWAP_BODY_ALLOWANCE + MIN_GAS + (_candidates == 0 ? 0 : _candidates - 1) * REBALANCE_GAS_CAP;
    }
}
