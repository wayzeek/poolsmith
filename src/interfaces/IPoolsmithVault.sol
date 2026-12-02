// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

import {IPoolsmithHook} from "./IPoolsmithHook.sol";

/// @title IPoolsmithVault
/// @notice Owns every position in Poolsmith's ETH/USDC pool and keeps each strategy's books. Anyone can forge a
///         strategy whose rules never change; anyone can deposit, withdraw or trigger a rule-gated rebalance; the
///         smith earns a royalty only on each depositor's realised gain over holding what they deposited.
interface IPoolsmithVault {
    /*//////////////////////////////////////////////////////////////
                                STRUCTS
    //////////////////////////////////////////////////////////////*/

    /// @notice The rules a smith fixes at forge. None of them can ever change
    /// @param halfWidth Half-width of the base range in ticks, a positive multiple of the pool's tick spacing
    /// @param trigger Ticks the oracle price may drift from the base range centre before a rebalance is allowed, at
    ///        least one tick spacing so that every rebalance moves the range
    /// @param cooldown Seconds that must pass between two rebalances
    /// @param maxRebalancesPerDay Most rebalances in any rolling 24 hours, at least 1
    /// @param floorShareE6 Share of each seed token placed full-range, in millionths, above 0 and at most 1e6
    /// @param keeperShareE6 Share of every fee collection set aside to pay rebalance callers, below 1e6
    /// @param royaltyE6 Share of a depositor's realised gain over holding paid to the smith, at most 1e6
    struct StrategyConfig {
        int24 halfWidth;
        int24 trigger;
        uint32 cooldown;
        uint16 maxRebalancesPerDay;
        uint24 floorShareE6;
        uint24 keeperShareE6;
        uint24 royaltyE6;
    }

    /// @notice A strategy's identity, positions and books
    /// @param smith Who forged it and receives its royalties
    /// @param parent Strategy this one was reforged from, or 0
    /// @param forgedAt Timestamp of the forge
    /// @param retired True once the smith closed it to new deposits (one-way; withdrawals stay open)
    /// @param isCopy True when an identical configuration had already been registered
    /// @param hallmark keccak256 of the full configuration
    /// @param config The fixed rules
    /// @param baseLower Lower tick of the base range
    /// @param baseUpper Upper tick of the base range
    /// @param limitLower Lower tick of the limit range (meaningless while limitLiquidity is 0)
    /// @param limitUpper Upper tick of the limit range
    /// @param floorLiquidity Liquidity of the full-range floor, always positive
    /// @param baseLiquidity Liquidity of the base range
    /// @param limitLiquidity Liquidity of the limit range
    /// @param lastRebalance Timestamp of the last rebalance (the forge counts as one)
    /// @param rebalanceCursor Next slot of the rolling 24-hour rebalance log
    /// @param idle0 ETH the strategy holds outside its positions (collected fees and leftovers)
    /// @param idle1 USDC the strategy holds outside its positions
    /// @param budget0 ETH set aside to pay rebalance callers; still the depositors', paid out pro rata on exit
    /// @param budget1 USDC set aside to pay rebalance callers; still the depositors', paid out pro rata on exit
    /// @param totalShares Shares outstanding, including the locked seed shares
    struct Strategy {
        address smith;
        uint64 parent;
        uint64 forgedAt;
        bool retired;
        bool isCopy;
        bytes32 hallmark;
        StrategyConfig config;
        int24 baseLower;
        int24 baseUpper;
        int24 limitLower;
        int24 limitUpper;
        uint128 floorLiquidity;
        uint128 baseLiquidity;
        uint128 limitLiquidity;
        uint64 lastRebalance;
        uint16 rebalanceCursor;
        uint256 idle0;
        uint256 idle1;
        uint256 budget0;
        uint256 budget1;
        uint256 totalShares;
    }

    /// @notice One depositor's position in one strategy
    /// @param shares Shares held (non-transferable)
    /// @param basis0 ETH deposited and not yet withdrawn, as a basis for the holding benchmark
    /// @param basis1 USDC deposited and not yet withdrawn
    /// @param realised Running realised result against holding, in USDC units (token1 raw)
    /// @param charged High-water mark of realised results the royalty has already been charged on
    /// @param carry Royalty value owed but not yet paid because token amounts round down, in USDC units
    /// @param lastDepositBlock Block of the latest deposit; withdrawals need a later block
    struct Account {
        uint256 shares;
        uint256 basis0;
        uint256 basis1;
        int256 realised;
        int256 charged;
        uint256 carry;
        uint64 lastDepositBlock;
    }

    /// @notice A depositor's signed permission for a zapper to deposit on their behalf
    /// @param strategyId Strategy to deposit into
    /// @param zapper The only contract allowed to use this authorisation
    /// @param inputToken Token the depositor spends (address(0) for ETH)
    /// @param maxSpend Most of inputToken the zapper may take
    /// @param minAmount0 Least ETH the vault must accept into the strategy
    /// @param minAmount1 Least USDC the vault must accept into the strategy
    /// @param nonce Single-use nonce
    /// @param deadline Last valid timestamp
    struct DepositAuthorization {
        uint256 strategyId;
        address zapper;
        address inputToken;
        uint256 maxSpend;
        uint256 minAmount0;
        uint256 minAmount1;
        uint256 nonce;
        uint256 deadline;
    }

    /// @notice A depositor's signed permission for a zapper to withdraw into one token
    /// @param strategyId Strategy to withdraw from
    /// @param shares Shares to burn
    /// @param outputToken Token the recipient receives (address(0) for ETH)
    /// @param minOut Least the recipient's balance of outputToken must rise by
    /// @param recipient Who receives the output
    /// @param zapper The only contract allowed to use this authorisation
    /// @param nonce Single-use nonce
    /// @param deadline Last valid timestamp
    struct WithdrawAuthorization {
        uint256 strategyId;
        uint256 shares;
        address outputToken;
        uint256 minOut;
        address recipient;
        address zapper;
        uint256 nonce;
        uint256 deadline;
    }

    /// @notice Result of a withdrawal, before tokens leave the vault
    /// @param payout0 ETH paid to the withdrawer after the royalty
    /// @param payout1 USDC paid to the withdrawer after the royalty
    /// @param royalty0 ETH credited to the smith
    /// @param royalty1 USDC credited to the smith
    struct WithdrawResult {
        uint256 payout0;
        uint256 payout1;
        uint256 royalty0;
        uint256 royalty1;
    }

    /*//////////////////////////////////////////////////////////////
                                EVENTS
    //////////////////////////////////////////////////////////////*/

    /// @notice A strategy was forged
    /// @param strategyId New strategy id
    /// @param smith Its smith
    /// @param parent Strategy it was reforged from, or 0
    /// @param hallmark Hash of its full configuration
    /// @param isCopy True when the configuration had been registered before
    /// @param config Its fixed rules
    /// @param name The smith's display name for it; emitted only, never stored or part of the hallmark
    event StrategyForged(
        uint256 indexed strategyId,
        address indexed smith,
        uint256 indexed parent,
        bytes32 hallmark,
        bool isCopy,
        StrategyConfig config,
        string name
    );

    /// @notice A strategy's range was placed or moved
    /// @param strategyId Strategy id
    /// @param caller Who triggered it (the smith at forge)
    /// @param baseLower Lower tick of the base range
    /// @param baseUpper Upper tick of the base range
    /// @param limitLower Lower tick of the limit range (0 when there is none)
    /// @param limitUpper Upper tick of the limit range (0 when there is none)
    /// @param oracleTick Oracle price as a tick
    /// @param reward0 ETH paid to the caller from the keeper budget
    /// @param reward1 USDC paid to the caller from the keeper budget, once the ETH budget ran out
    event Rebalanced(
        uint256 indexed strategyId,
        address indexed caller,
        int24 baseLower,
        int24 baseUpper,
        int24 limitLower,
        int24 limitUpper,
        int24 oracleTick,
        uint256 reward0,
        uint256 reward1
    );

    /// @notice Fees earned by a strategy's positions were collected into its books
    /// @param strategyId Strategy id
    /// @param fee0 ETH collected
    /// @param fee1 USDC collected
    /// @param toBudget0 Part of fee0 set aside for keepers
    /// @param toBudget1 Part of fee1 set aside for keepers
    event FeesCollected(uint256 indexed strategyId, uint256 fee0, uint256 fee1, uint256 toBudget0, uint256 toBudget1);

    /// @notice Someone deposited
    /// @param strategyId Strategy id
    /// @param account Who owns the new shares
    /// @param caller Who called (the account itself or a zapper)
    /// @param shares Shares minted
    /// @param amount0 ETH accepted
    /// @param amount1 USDC accepted
    event Deposited(
        uint256 indexed strategyId,
        address indexed account,
        address indexed caller,
        uint256 shares,
        uint256 amount0,
        uint256 amount1
    );

    /// @notice Someone withdrew
    /// @param strategyId Strategy id
    /// @param account Whose shares were burned
    /// @param shares Shares burned
    /// @param payout0 ETH paid out after the royalty
    /// @param payout1 USDC paid out after the royalty
    /// @param royalty0 ETH credited to the smith
    /// @param royalty1 USDC credited to the smith
    /// @param resultVsHold Value of this withdrawal minus the value of holding its basis slice, in USDC units
    /// @param priceX96 Reference price used (USDC raw per wei, Q96), or 0 when no royalty could be priced
    event Withdrawn(
        uint256 indexed strategyId,
        address indexed account,
        uint256 shares,
        uint256 payout0,
        uint256 payout1,
        uint256 royalty0,
        uint256 royalty1,
        int256 resultVsHold,
        uint256 priceX96
    );

    /// @notice A signer cancelled an authorisation nonce before using it
    /// @param signer The signer
    /// @param nonce The nonce
    event NonceCancelled(address indexed signer, uint256 nonce);

    /// @notice A smith closed a strategy to new deposits
    /// @param strategyId Strategy id
    event Retired(uint256 indexed strategyId);

    /// @notice A smith withdrew accrued royalties
    /// @param smith The smith
    /// @param recipient Who received them
    /// @param amount0 ETH
    /// @param amount1 USDC
    event RoyaltiesClaimed(address indexed smith, address indexed recipient, uint256 amount0, uint256 amount1);

    /*//////////////////////////////////////////////////////////////
                                ERRORS
    //////////////////////////////////////////////////////////////*/

    /// @notice A PoolManager callback came from somewhere other than the PoolManager
    error PoolsmithVault_NotPoolManager();
    /// @notice Only the pool's hook can run the in-swap rebalance
    error PoolsmithVault_NotHook();
    /// @notice Only the vault itself can run one gas-capped rebalance
    error PoolsmithVault_NotSelf();
    /// @notice The vault's PoolManager balance did not net to zero, so the in-swap rebalance is abandoned
    error PoolsmithVault_DeltaNotZero();
    /// @notice A strategy cannot pay the swapper in the swap's currency even after collecting its fees, so
    ///         rebalancing it inside the swap would cost the swapper gas for nothing
    error PoolsmithVault_NoReward();
    /// @notice The hook was deployed for a different vault
    error PoolsmithVault_HookMismatch();
    /// @notice A strategy setting is out of range
    error PoolsmithVault_InvalidConfig();
    /// @notice The strategy does not exist
    error PoolsmithVault_UnknownStrategy();
    /// @notice Only the strategy's smith can do this
    error PoolsmithVault_NotSmith();
    /// @notice The strategy is retired and takes no new deposits
    error PoolsmithVault_Retired();
    /// @notice The seed or deposit is too small to place
    error PoolsmithVault_InsufficientAmount();
    /// @notice A deposit would mint fewer shares than the caller's minimum, or none
    error PoolsmithVault_TooFewShares();
    /// @notice A withdrawal pays less than the caller's minimum
    error PoolsmithVault_Slippage();
    /// @notice The account holds fewer shares than requested
    error PoolsmithVault_InsufficientShares();
    /// @notice Withdrawals need a later block than the account's latest deposit
    error PoolsmithVault_SameBlock();
    /// @notice The oracle reading is missing, non-positive or older than its heartbeat
    error PoolsmithVault_StaleOracle();
    /// @notice The strategy's rules do not allow a rebalance now
    error PoolsmithVault_RebalanceNotAllowed();
    /// @notice The pool price is outside the no-arbitrage band around the oracle price
    error PoolsmithVault_PriceOutsideBand();
    /// @notice The authorisation's signature, caller, deadline or nonce is invalid
    error PoolsmithVault_InvalidAuthorization();
    /// @notice The zap recipient may not be the zapper or the vault
    error PoolsmithVault_InvalidRecipient();
    /// @notice A native ETH transfer failed
    error PoolsmithVault_EthTransferFailed();

    /*//////////////////////////////////////////////////////////////
                               VARIABLES
    //////////////////////////////////////////////////////////////*/

    /// @notice The Uniswap v4 PoolManager
    function POOL_MANAGER() external view returns (IPoolManager _poolManager);

    /// @notice Gas cap of each in-swap rebalance; a rebalance that needs more is skipped
    function REBALANCE_GAS_CAP() external view returns (uint256 _cap);

    /// @notice Gas an in-swap rebalance costs outside its own meter, charged on top of the metered gas for every
    ///         candidate that rebalances
    function SWAP_CANDIDATE_GAS_OVERHEAD() external view returns (uint256 _overhead);

    /// @notice Gas the swap spends once however many candidates rebalance (decode, oracle reads, netting, the
    ///         claims transfer, the hook's burn), charged once, to the first candidate that rebalances
    function SWAP_SHARED_GAS_OVERHEAD() external view returns (uint256 _overhead);

    /// @notice Most strategies the hook may offer to one swap; the hook and the scripts read the same number
    function MAX_SWAP_CANDIDATES() external view returns (uint256 _max);

    /// @notice The pool's hook
    function HOOK() external view returns (IPoolsmithHook _hook);

    /// @notice Token1 of the pool
    function USDC() external view returns (address _usdc);

    /// @notice Shares minted to nobody at each forge, so a share is never worth more than a billionth of a strategy
    function LOCKED_SHARES() external view returns (uint256 _lockedShares);

    /// @notice Shares created by each forge, including the locked ones
    function SEED_SHARES() external view returns (uint256 _seedShares);

    /// @notice Number of strategies forged so far; ids run from 1 to this
    function strategyCount() external view returns (uint256 _count);

    /// @notice First strategy registered with a hallmark, or 0
    /// @param _hallmark Configuration hash
    function firstWithHallmark(bytes32 _hallmark) external view returns (uint256 _strategyId);

    /// @notice Royalties a smith can claim
    /// @param _smith The smith
    function royaltiesOf(address _smith) external view returns (uint256 _amount0, uint256 _amount1);

    /// @notice Whether a signer has used an authorisation nonce
    /// @param _signer Signer
    /// @param _nonce Nonce
    function nonceUsed(address _signer, uint256 _nonce) external view returns (bool _used);

    /*//////////////////////////////////////////////////////////////
                                 LOGIC
    //////////////////////////////////////////////////////////////*/

    /// @notice Forges a strategy, seeding it with the ETH sent and `_seed1` USDC pulled from the caller
    /// @dev Both seed tokens are needed so the full-range floor gets positive liquidity
    /// @param _config The rules, fixed forever
    /// @param _seed1 USDC seed
    /// @param _parent Strategy this reforges (the caller must be its smith), or 0
    /// @param _name Display name, emitted in `StrategyForged` only: it is not stored and does not affect the hallmark
    /// @return _strategyId The new strategy's id
    function forge(StrategyConfig calldata _config, uint256 _seed1, uint256 _parent, string calldata _name)
        external
        payable
        returns (uint256 _strategyId);

    /// @notice Deposits the ETH sent and up to `_max1` USDC, minting as many shares as they buy
    /// @dev Unused ETH is refunded; only the USDC needed is pulled
    /// @param _strategyId Strategy id
    /// @param _max1 Most USDC to spend
    /// @param _minShares Least shares to mint
    /// @return _shares Shares minted
    /// @return _amount0 ETH accepted
    /// @return _amount1 USDC accepted
    function deposit(uint256 _strategyId, uint256 _max1, uint256 _minShares)
        external
        payable
        returns (uint256 _shares, uint256 _amount0, uint256 _amount1);

    /// @notice A zapper deposits the ETH sent and up to `_max1` USDC on behalf of a depositor who signed for it
    /// @param _auth The signed authorisation
    /// @param _beneficiary The depositor who signed
    /// @param _signature Signature over `_auth` by `_beneficiary` (EOA or ERC-1271)
    /// @param _max1 Most USDC to pull from the zapper
    /// @return _shares Shares minted to the beneficiary
    /// @return _amount0 ETH accepted
    /// @return _amount1 USDC accepted
    function depositFor(
        DepositAuthorization calldata _auth,
        address _beneficiary,
        bytes calldata _signature,
        uint256 _max1
    ) external payable returns (uint256 _shares, uint256 _amount0, uint256 _amount1);

    /// @notice Burns the caller's shares and pays their slice in kind, less the smith's royalty
    /// @param _strategyId Strategy id
    /// @param _shares Shares to burn
    /// @param _min0 Least ETH to receive
    /// @param _min1 Least USDC to receive
    /// @param _recipient Who receives the payout
    /// @return _result Payout and royalty
    function withdraw(uint256 _strategyId, uint256 _shares, uint256 _min0, uint256 _min1, address _recipient)
        external
        returns (WithdrawResult memory _result);

    /// @notice A zapper withdraws for a depositor who signed for it, swaps the payout into one token and sends it
    ///         to the recipient; reverts unless the recipient's balance rose by at least the signed minimum
    /// @param _auth The signed authorisation
    /// @param _owner The depositor who signed
    /// @param _signature Signature over `_auth` by `_owner`
    /// @param _zapData Opaque routing data passed to the zapper
    /// @return _result Payout and royalty
    function withdrawFor(
        WithdrawAuthorization calldata _auth,
        address _owner,
        bytes calldata _signature,
        bytes calldata _zapData
    ) external returns (WithdrawResult memory _result);

    /// @notice Rebalances a strategy if its rules allow it now, paying the caller from the keeper budget
    /// @param _strategyId Strategy id
    function poke(uint256 _strategyId) external;

    /// @notice Called by the hook from inside a swap: re-centres up to two of the offered strategies whose rules allow
    ///         it, and pays each one's keeper reward from its budget as ERC-6909 claims moved to the hook
    /// @dev For the pool's hook only. Never reverts the swap: the hook catches every failure. Returns 0 without doing anything while the vault
    ///      is mid-operation (a zapper swapping inside a withdrawal), when the oracle is stale or the pool is outside
    ///      the no-arbitrage band. Each strategy runs in a gas-capped call of its own, so one that fails is skipped
    ///      and the others still run. Settles the vault's PoolManager balance with ERC-6909 mint and burn only and
    ///      reverts if any of it stays open, which the hook turns into a skipped autopilot
    /// @param _sender The swap's caller as the PoolManager saw it, named in `Rebalanced`
    /// @param _ids Candidate strategy ids, in order of preference
    /// @param _rewardInCurrency0 Whether the swapper's unspecified currency is ETH (else USDC); the reward is paid in it
    /// @param _maxReward Most the swapper can be paid in all, the size of its own unspecified amount, so a reward
    ///        never flips the sign of what the swapper pays or receives; 0 skips autopilot
    ///
    ///      The reward is paid to whoever the PoolManager sees as the swapper, which is the router in a typical swap,
    ///      not the end user behind it. The rebalance runs after the swap, so a swapper who pushes the pool towards
    ///      the band's edge widens the band the vault checks (the fee it reads includes that move), exactly as a
    ///      swap followed by a poke does today; the band stays a bound on the move, not on who makes it.
    ///
    ///      Any third party may also `settleFor` the vault inside the swapper's unlock. The vault nets that surplus
    ///      into ERC-6909 claims it does not book, so the claims it holds can exceed its ledgers, never fall below
    ///      them; nobody is paid from it and it cannot be withdrawn, so it is a gift to no one
    ///
    ///      The swap's own L1 data fee is not part of the reward: the calldata is the router's, and the 32 to 64
    ///      bytes of hookData the autopilot adds are far below one percent of what a rebalance costs
    /// @return _reward Claims of the reward currency moved to the hook, for it to burn and pass to the swapper
    function onSwap(address _sender, uint256[] calldata _ids, bool _rewardInCurrency0, uint256 _maxReward)
        external
        returns (uint256 _reward);

    /// @notice Runs one rebalance on behalf of `onSwap`, inside the gas cap, and returns its reward
    /// @dev Not for integrators: only the vault can call it, as a self-call from `onSwap`. It is external so that a
    ///      failure, which reverts every pool change it made, is caught by `onSwap` instead of aborting the swap.
    ///      Reverts with `PoolsmithVault_NoReward` when the strategy cannot pay in the swap's currency
    /// @param _id Strategy id
    /// @param _sender Who is named in `Rebalanced`
    /// @param _priceX96 Oracle price read once by `onSwap`
    /// @param _rewardInCurrency0 Whether the reward is paid in ETH (else USDC)
    /// @param _maxReward Most this rebalance may pay, in the reward currency
    /// @param _chargeShared Whether the per-swap overhead is charged to this rebalance (the first one of the swap)
    /// @return _reward Reward taken from the strategy's budget, in the reward currency
    function rebalanceOne(
        uint256 _id,
        address _sender,
        uint256 _priceX96,
        bool _rewardInCurrency0,
        uint256 _maxReward,
        bool _chargeShared
    ) external returns (uint256 _reward);

    /// @notice Whether a strategy's own rules let it rebalance right now: the oracle is fresh, its drift has passed
    ///         the trigger, the cooldown is over and the day's limit is not spent. Says nothing about the pool price
    ///         or the keeper budget, which the rebalance checks itself
    /// @param _strategyId Strategy id
    function isDue(uint256 _strategyId) external view returns (bool _due);

    /// @notice Marks one of the caller's authorisation nonces used, cancelling a signature made with it
    /// @param _nonce The nonce
    function cancelNonce(uint256 _nonce) external;

    /// @notice Closes a strategy to new deposits, forever. Only its smith can call this
    /// @param _strategyId Strategy id
    function retire(uint256 _strategyId) external;

    /// @notice Sends the caller's accrued royalties to `_recipient`
    /// @param _recipient Who receives them
    /// @return _amount0 ETH sent
    /// @return _amount1 USDC sent
    function claimRoyalties(address _recipient) external returns (uint256 _amount0, uint256 _amount1);

    /// @notice A strategy's full record
    /// @param _strategyId Strategy id
    function getStrategy(uint256 _strategyId) external view returns (Strategy memory _strategy);

    /// @notice A depositor's account in a strategy
    /// @param _strategyId Strategy id
    /// @param _account Depositor
    function getAccount(uint256 _strategyId, address _account) external view returns (Account memory _accountData);

    /// @notice The oracle's reference price
    /// @return _priceX96 USDC raw units per wei, Q96
    /// @return _age Staleness of the staler feed, in millionths of its heartbeat: up to 1e6 is fresh, and up to 2e6 a
    ///         withdrawal may still use the reading to price the royalty
    function oraclePrice() external view returns (uint256 _priceX96, uint256 _age);

    /// @notice Hallmark of a configuration
    /// @param _config The rules
    function hallmarkOf(StrategyConfig calldata _config) external pure returns (bytes32 _hallmark);

    /// @notice The pool key
    function poolKey() external view returns (PoolKey memory _key);
}
