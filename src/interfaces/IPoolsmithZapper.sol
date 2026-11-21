// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

import {IPoolsmithVault} from "./IPoolsmithVault.sol";

/// @title IPoolsmithZapper
/// @notice Single-token deposits and withdrawals. A deposit swaps part of one token into the strategy's mix, split
///         between Poolsmith's own pool (whose fee goes to Poolsmith strategies) and one pinned outside ETH/USDC pool;
///         a withdrawal swaps the in-kind payout into one token the same way. Holds no funds between transactions
///         and can be replaced, so the immutable vault never calls an outside router
interface IPoolsmithZapper {
    /*//////////////////////////////////////////////////////////////
                                STRUCTS
    //////////////////////////////////////////////////////////////*/

    /// @notice How a swap is split, computed off-chain from quotes
    /// @param inPoolAmount Input swapped through the Poolsmith pool
    /// @param inPoolLimit Price limit of the Poolsmith leg; moved on-chain to the no-arbitrage band edge when it lies
    ///        beyond it (0 for the edge itself). Input the leg leaves unswapped goes through the outside pool
    /// @param outsideAmount Input swapped through the outside pool (deposits only; a withdrawal swaps the remainder)
    /// @param outsideLimit Price limit of the outside leg (0 for none; the signed minimums bound the outcome)
    struct Route {
        uint256 inPoolAmount;
        uint160 inPoolLimit;
        uint256 outsideAmount;
        uint160 outsideLimit;
    }

    /*//////////////////////////////////////////////////////////////
                                EVENTS
    //////////////////////////////////////////////////////////////*/

    /// @notice A zap happened, so a strategy page can show zap fees apart from other swap fees
    /// @param strategyId Strategy id
    /// @param account Depositor
    /// @param isDeposit True for a deposit, false for a withdrawal
    /// @param zeroForOne Direction of the swaps (true sells ETH for USDC)
    /// @param inPoolIn Input actually swapped through the Poolsmith pool
    /// @param outsideIn Input actually swapped through the outside pool
    event Zapped(
        uint256 indexed strategyId,
        address indexed account,
        bool isDeposit,
        bool zeroForOne,
        uint256 inPoolIn,
        uint256 outsideIn
    );

    /*//////////////////////////////////////////////////////////////
                                ERRORS
    //////////////////////////////////////////////////////////////*/

    /// @notice A callback came from the wrong contract
    error PoolsmithZapper_Unauthorized();
    /// @notice The outside pool is not a plain (hookless) ETH/USDC pool
    error PoolsmithZapper_InvalidOutsidePool();
    /// @notice The input token is neither ETH nor USDC, or the amounts do not add up
    error PoolsmithZapper_InvalidInput();
    /// @notice The Poolsmith leg needs the oracle to place the band edge and the oracle has no fresh reading
    error PoolsmithZapper_LimitOutsideBand();
    /// @notice A native ETH transfer failed
    error PoolsmithZapper_EthTransferFailed();

    /*//////////////////////////////////////////////////////////////
                               VARIABLES
    //////////////////////////////////////////////////////////////*/

    /// @notice The Poolsmith vault
    function VAULT() external view returns (IPoolsmithVault _vault);

    /// @notice The pinned outside ETH/USDC pool
    function outsideKey() external view returns (PoolKey memory _key);

    /*//////////////////////////////////////////////////////////////
                                 LOGIC
    //////////////////////////////////////////////////////////////*/

    /// @notice Deposits one token: swaps part of it along the route, then deposits both tokens for the caller, who
    ///         signed `_auth`. Leftovers are refunded
    /// @param _auth Deposit authorisation signed by the caller, naming this zapper
    /// @param _signature The caller's signature
    /// @param _amountIn Input to spend (must equal msg.value for ETH)
    /// @param _route Swap split
    function zapDeposit(
        IPoolsmithVault.DepositAuthorization calldata _auth,
        bytes calldata _signature,
        uint256 _amountIn,
        Route calldata _route
    ) external payable;

    /// @notice Withdraws the caller's shares into one token, per `_auth`, which the caller signed
    /// @param _auth Withdraw authorisation signed by the caller, naming this zapper
    /// @param _signature The caller's signature
    /// @param _route Swap split (outsideAmount is ignored: the outside leg takes the remainder)
    function zapWithdraw(
        IPoolsmithVault.WithdrawAuthorization calldata _auth,
        bytes calldata _signature,
        Route calldata _route
    ) external;
}
