// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {VolatileFeeConfig} from "../vendor/uniswap-volatile/interfaces/IVolatileFeeConfiguration.sol";

/// @title IPoolsmithHook
/// @notice The hook of Poolsmith's single ETH/USDC pool. It lets only the vault initialise the pool and move
///         liquidity, refuses donations, and prices every swap with Uniswap Labs' VolatilePair fee engine.
///         It has no owner and no setters. A swap may also carry up to two strategy ids in its hookData, and the
///         pool then re-centres those that are due and pays the swapper for the gas, in the swap's own output.
///
///         The hookData format: the strategy ids as 32-byte big-endian words packed back to back, one to two of them
///         (the vault's MAX_SWAP_CANDIDATES), so 32 or 64 bytes with no length prefix and no padding. Any other
///         length, including none, is an ordinary swap. The ids are candidates only: the vault checks each one's own
///         rules before touching it
interface IPoolsmithHook {
    /*//////////////////////////////////////////////////////////////
                                EVENTS
    //////////////////////////////////////////////////////////////*/

    /// @notice Emitted on the first swap of a block, when the fee engine rolls its state forward
    /// @param blockNumber Block the state now describes
    /// @param sqrtPriceTopX96 Pool price at the open of that block
    /// @param askPermFeeE6 Permanent fee for buying token0 (ETH)
    /// @param bidPermFeeE6 Permanent fee for selling token0 (ETH)
    /// @param tempFeeE6 One-block backrun charge
    /// @param tempOnBid True when the backrun charge sits on the bid (selling ETH) side
    event FeeStateUpdated(
        uint40 blockNumber,
        uint160 sqrtPriceTopX96,
        uint24 askPermFeeE6,
        uint24 bidPermFeeE6,
        uint24 tempFeeE6,
        bool tempOnBid
    );

    /// @notice A swap re-centred strategies and the swapper was paid for it
    /// @param sender The swap's caller as the PoolManager saw it
    /// @param reward Reward paid into the swap's unspecified currency
    /// @param rewardInCurrency0 True when that currency is ETH, false when it is USDC
    event AutopilotSettled(address indexed sender, uint256 reward, bool rewardInCurrency0);

    /// @notice A swap asked for autopilot and it failed, so the swap went through without it
    /// @param sender The swap's caller as the PoolManager saw it
    event AutopilotFailed(address indexed sender);

    /*//////////////////////////////////////////////////////////////
                                ERRORS
    //////////////////////////////////////////////////////////////*/

    /// @notice A PoolManager callback came from somewhere other than the PoolManager
    error PoolsmithHook_NotPoolManager();
    /// @notice Someone other than the vault tried to initialise the pool or move liquidity
    error PoolsmithHook_NotVault();
    /// @notice The pool being initialised is not Poolsmith's ETH/USDC pool
    error PoolsmithHook_WrongPool();
    /// @notice Donations are refused so nobody can inflate a strategy's fee record
    error PoolsmithHook_DonationsDisabled();
    /// @notice A callback the hook does not register was called
    error PoolsmithHook_NotImplemented();
    /// @notice The fee configuration fails one of the fee engine's own checks
    error PoolsmithHook_InvalidFeeConfig();

    /*//////////////////////////////////////////////////////////////
                               VARIABLES
    //////////////////////////////////////////////////////////////*/

    /// @notice The Uniswap v4 PoolManager
    function POOL_MANAGER() external view returns (IPoolManager _poolManager);

    /// @notice The Poolsmith vault, the only account allowed to initialise the pool and move liquidity
    function VAULT() external view returns (address _vault);

    /// @notice Token1 of the pool (USDC); token0 is always native ETH
    function USDC() external view returns (address _usdc);

    /// @notice Tick spacing of the pool
    function TICK_SPACING() external view returns (int24 _tickSpacing);

    /// @notice Most blocks after the previous block open at which the one-block backrun charge still applies
    function MAX_TEMP_FEE_BLOCK_GAP() external view returns (uint256 _gap);

    /// @notice Gas a swap must still have left when `afterSwap` starts for autopilot to be tried at all: the vault's
    ///         pre-loop reads, one capped rebalance, the vault's settle reserve and `AUTOPILOT_POST_RESERVE`
    function AUTOPILOT_MIN_GAS() external view returns (uint256 _minGas);

    /// @notice Gas withheld from the vault call so the rest of the swap (the hook's own burn, the PoolManager's
    ///         accounting and the router's settlement) can finish however much the vault spends
    function AUTOPILOT_POST_RESERVE() external view returns (uint256 _postReserve);

    /// @notice The pool key this hook serves
    function poolKey() external view returns (PoolKey memory _key);

    /// @notice The pool id this hook serves
    function poolId() external view returns (PoolId _id);

    /// @notice The fixed fee engine configuration
    function feeConfig() external view returns (VolatileFeeConfig memory _config);

    /*//////////////////////////////////////////////////////////////
                                 LOGIC
    //////////////////////////////////////////////////////////////*/

    /// @notice The fee each swap direction would pay right now, before any swap in this block moves the price
    /// @dev Same computation as beforeSwap, without writing state
    /// @return _feeE6ZeroForOne Fee for selling ETH (the bid side), in millionths
    /// @return _feeE6OneForZero Fee for buying ETH (the ask side), in millionths
    function getFee() external view returns (uint24 _feeE6ZeroForOne, uint24 _feeE6OneForZero);
}
