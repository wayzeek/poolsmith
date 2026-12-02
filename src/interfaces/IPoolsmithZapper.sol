// SPDX-License-Identifier: BUSL-1.1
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
    /// @param inPoolLimit Price limit of the Poolsmith leg; moved onchain to the no-arbitrage band edge when it lies
    ///        beyond it (0 for the edge itself). Input the leg leaves unswapped goes through the outside pool
    /// @param outsideAmount Input swapped through the outside pool (deposits only; a withdrawal swaps the remainder)
    /// @param outsideLimit Price limit of the outside leg (0 for none; the signed minimums bound the outcome)
    struct Route {
        uint256 inPoolAmount;
        uint160 inPoolLimit;
        uint256 outsideAmount;
        uint160 outsideLimit;
    }

    /// @notice A signed EIP-2612 permit from the caller for USDC, spender this zapper, so a wallet that cannot batch an
    ///         approval with the call still needs only one transaction
    /// @param value Allowance to grant
    /// @param deadline Last second the permit is valid
    /// @param v Signature recovery id
    /// @param r Signature r
    /// @param s Signature s
    struct Permit {
        uint256 value;
        uint256 deadline;
        uint8 v;
        bytes32 r;
        bytes32 s;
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

    /// @notice A plain swap through the outside pool happened
    /// @param account Caller, who received the output
    /// @param zeroForOne Direction (true sells ETH for USDC)
    /// @param amountIn Input actually swapped
    /// @param amountOut Output sent to the caller
    event Swapped(address indexed account, bool zeroForOne, uint256 amountIn, uint256 amountOut);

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
    /// @notice A swap returned less than the caller's minimum
    /// @param amountOut Output the swap produced
    /// @param minOut Minimum the caller asked for
    error PoolsmithZapper_InsufficientOutput(uint256 amountOut, uint256 minOut);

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

    /// @notice As zapDeposit with USDC, but first applies the caller's permit instead of needing a prior approval. A
    ///         permit that fails (already used by someone replaying it, say) is ignored: the call then succeeds if the
    ///         allowance is there anyway and reverts at the transfer if not
    /// @param _auth Deposit authorisation signed by the caller, naming this zapper; its input token must be USDC
    /// @param _signature The caller's signature
    /// @param _amountIn USDC to spend
    /// @param _route Swap split
    /// @param _permit The caller's permit for this zapper
    function zapDepositWithPermit(
        IPoolsmithVault.DepositAuthorization calldata _auth,
        bytes calldata _signature,
        uint256 _amountIn,
        Route calldata _route,
        Permit calldata _permit
    ) external;

    /// @notice Withdraws the caller's shares into one token, per `_auth`, which the caller signed
    /// @param _auth Withdraw authorisation signed by the caller, naming this zapper
    /// @param _signature The caller's signature
    /// @param _route Swap split (outsideAmount is ignored: the outside leg takes the remainder)
    function zapWithdraw(
        IPoolsmithVault.WithdrawAuthorization calldata _auth,
        bytes calldata _signature,
        Route calldata _route
    ) external;

    /// @notice Swaps an exact amount of one token for the other through the outside pool only, and sends the output to
    ///         the caller. Lets a caller turn one token into a mix before calling a function that must come from them
    ///         directly (such as forging a strategy). Input an exhausted price range leaves unswapped is refunded. Anything else the zapper holds (a donation, say) is
    ///         unowned and goes to the caller too
    /// @param _tokenIn The token to sell: address(0) for ETH (send it as msg.value) or USDC
    /// @param _amountIn Input to swap
    /// @param _minOut Least output to accept, else the call reverts. The swap has no price limit of its own, so this is
    ///        the only protection: 0 accepts any price
    /// @return _amountOut Output sent to the caller
    function swapExactIn(address _tokenIn, uint256 _amountIn, uint256 _minOut)
        external
        payable
        returns (uint256 _amountOut);

    /// @notice As swapExactIn selling USDC, but first applies the caller's permit instead of needing a prior approval.
    ///         A permit that fails is ignored, as in zapDepositWithPermit
    /// @param _amountIn USDC to swap
    /// @param _minOut Least ETH to accept, else the call reverts
    /// @param _permit The caller's permit for this zapper
    /// @return _amountOut ETH sent to the caller
    function swapExactInWithPermit(uint256 _amountIn, uint256 _minOut, Permit calldata _permit)
        external
        returns (uint256 _amountOut);
}
