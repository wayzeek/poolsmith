// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {FixedPoint96} from "@uniswap/v4-core/src/libraries/FixedPoint96.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {SafeCast} from "@uniswap/v4-core/src/libraries/SafeCast.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {TransientStateLibrary} from "@uniswap/v4-core/src/libraries/TransientStateLibrary.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {LiquidityAmounts} from "@uniswap/v4-periphery/src/libraries/LiquidityAmounts.sol";
import {EIP712} from "solady/utils/EIP712.sol";
import {FixedPointMathLib} from "solady/utils/FixedPointMathLib.sol";
import {SignatureCheckerLib} from "solady/utils/SignatureCheckerLib.sol";

import {IAggregatorV3} from "../interfaces/IAggregatorV3.sol";
import {IGasPriceOracle} from "../interfaces/IGasPriceOracle.sol";
import {IPoolsmithHook} from "../interfaces/IPoolsmithHook.sol";
import {IPoolsmithVault} from "../interfaces/IPoolsmithVault.sol";
import {IPoolsmithZapCallback} from "../interfaces/IPoolsmithZapCallback.sol";
import {RoyaltyLib} from "../libraries/RoyaltyLib.sol";
import {SharesLib} from "../libraries/SharesLib.sol";
import {AutopilotLib} from "../libraries/AutopilotLib.sol";

/// @title PoolsmithVault
/// @notice Owns every position in Poolsmith's ETH/USDC pool and keeps each strategy's books. See IPoolsmithVault
/// @dev Every pool interaction runs inside one PoolManager unlock. Funds a strategy holds outside its positions
///      (collected fees, leftovers, keeper budgets, accrued royalties) are kept as ERC-6909 claims on the
///      PoolManager, tracked per strategy in an internal ledger; each unlock ends by netting every currency
///      against those claims, so the claims the vault holds always cover the sum of its ledgers (they are equal
///      unless someone donates to the vault with PoolManager.settleFor, which only adds claims).
///      The base and limit position pattern follows Charm Alpha Vaults; the hub-and-hook split follows Bunni v2.
contract PoolsmithVault is IPoolsmithVault, IUnlockCallback, EIP712, ReentrancyGuardTransient {
    using SafeCast for uint256;
    using SafeERC20 for IERC20;
    using StateLibrary for IPoolManager;
    using TransientStateLibrary for IPoolManager;

    /*//////////////////////////////////////////////////////////////
                               CONSTANTS
    //////////////////////////////////////////////////////////////*/

    /// @inheritdoc IPoolsmithVault
    uint256 public constant LOCKED_SHARES = 1e9;
    /// @inheritdoc IPoolsmithVault
    uint256 public constant SEED_SHARES = 1e18;
    /// @notice Gas a poke spends outside the metered section, which runs inside the unlock callback: the 21,000
    ///         intrinsic cost, calldata, entering poke and the PoolManager unlock, and the work after the meter stops
    ///         (paying the reward, netting claims, leaving the unlock)
    /// @dev Measured at 51,584 in test/integration/PokeGas.t.sol against the gas of the whole transaction before
    ///      refunds, rounded up to the next thousand so small code changes stay covered. Storage refunds (at most a
    ///      fifth of the transaction since EIP-3529) are not visible on-chain and stay with the caller
    uint256 public constant POKE_GAS_OVERHEAD = 52_000;

    /// @inheritdoc IPoolsmithVault
    uint256 public constant REBALANCE_GAS_CAP = AutopilotLib.REBALANCE_GAS_CAP;
    /// @inheritdoc IPoolsmithVault
    uint256 public constant SWAP_CANDIDATE_GAS_OVERHEAD = AutopilotLib.CANDIDATE_GAS_OVERHEAD;
    /// @inheritdoc IPoolsmithVault
    uint256 public constant SWAP_SHARED_GAS_OVERHEAD = AutopilotLib.SHARED_GAS_OVERHEAD;
    /// @inheritdoc IPoolsmithVault
    uint256 public constant MAX_SWAP_CANDIDATES = AutopilotLib.MAX_CANDIDATES;

    /// @notice 100% in millionths
    uint256 internal constant _ONE_E6 = 1e6;
    /// @notice Window of the rolling rebalance limit
    uint256 internal constant _ONE_DAY = 1 days;
    /// @notice OP-stack gas price oracle predeploy
    address internal constant _L1_GAS_ORACLE = 0x420000000000000000000000000000000000000F;
    /// @notice Position kinds, used in each position's salt
    uint8 internal constant _FLOOR = 0;
    uint8 internal constant _BASE = 1;
    uint8 internal constant _LIMIT = 2;
    /// @notice EIP-712 type hashes of the zapper authorisations
    bytes32 internal constant _DEPOSIT_TYPEHASH = keccak256(
        "DepositAuthorization(uint256 strategyId,address zapper,address inputToken,uint256 maxSpend,uint256 minAmount0,uint256 minAmount1,uint256 nonce,uint256 deadline)"
    );
    bytes32 internal constant _WITHDRAW_TYPEHASH = keccak256(
        "WithdrawAuthorization(uint256 strategyId,uint256 shares,address outputToken,uint256 minOut,address recipient,address zapper,uint256 nonce,uint256 deadline)"
    );

    /*//////////////////////////////////////////////////////////////
                              IMMUTABLES
    //////////////////////////////////////////////////////////////*/

    /// @inheritdoc IPoolsmithVault
    IPoolManager public immutable POOL_MANAGER;
    /// @inheritdoc IPoolsmithVault
    IPoolsmithHook public immutable HOOK;
    /// @inheritdoc IPoolsmithVault
    address public immutable USDC;
    /// @notice Chainlink ETH/USD feed
    IAggregatorV3 public immutable ETH_USD_FEED;
    /// @notice Chainlink USDC/USD feed
    IAggregatorV3 public immutable USDC_USD_FEED;
    /// @notice Heartbeat of the ETH/USD feed, in seconds
    uint256 public immutable ETH_USD_HEARTBEAT;
    /// @notice Heartbeat of the USDC/USD feed, in seconds
    uint256 public immutable USDC_USD_HEARTBEAT;

    /// @notice Decimal scaling that turns ethUsd / usdcUsd into USDC raw units per wei
    uint256 internal immutable _PRICE_NUMERATOR_SCALE;
    uint256 internal immutable _PRICE_DENOMINATOR_SCALE;
    /// @notice Pool tick spacing and the usable tick bounds
    int24 internal immutable _TICK_SPACING;
    int24 internal immutable _MIN_TICK;
    int24 internal immutable _MAX_TICK;
    /// @notice Pool id
    PoolId internal immutable _POOL_ID;

    /*//////////////////////////////////////////////////////////////
                                STORAGE
    //////////////////////////////////////////////////////////////*/

    /// @inheritdoc IPoolsmithVault
    uint256 public strategyCount;
    /// @inheritdoc IPoolsmithVault
    mapping(bytes32 _hallmark => uint256 _strategyId) public firstWithHallmark;
    /// @inheritdoc IPoolsmithVault
    mapping(address _signer => mapping(uint256 _nonce => bool _used)) public nonceUsed;

    /// @notice Strategies by id
    mapping(uint256 _strategyId => Strategy) internal _strategies;
    /// @notice Depositor accounts by strategy
    mapping(uint256 _strategyId => mapping(address _account => Account)) internal _accounts;
    /// @notice Ring of recent rebalance timestamps per strategy, `maxRebalancesPerDay` slots long
    mapping(uint256 _strategyId => mapping(uint256 _slot => uint64 _timestamp)) internal _rebalanceLog;
    /// @notice Royalties each smith can claim, per currency
    mapping(address _smith => uint256[2] _amounts) internal _royalties;

    /*//////////////////////////////////////////////////////////////
                           UNLOCK PLUMBING
    //////////////////////////////////////////////////////////////*/

    /// @notice What an unlock does
    enum Action {
        Forge,
        Deposit,
        Withdraw,
        Poke,
        ClaimRoyalties
    }

    /// @notice Inputs of a deposit inside the unlock
    struct DepositParams {
        uint256 strategyId;
        address account;
        address payer;
        uint256 max0;
        uint256 max1;
    }

    /// @notice Inputs of a withdrawal inside the unlock
    struct WithdrawParams {
        uint256 strategyId;
        address account;
        address recipient;
        uint256 shares;
    }

    /// @notice Running totals of a deposit
    struct DepositTotals {
        uint256 shares;
        uint256 amount0;
        uint256 amount1;
    }

    /// @notice Restricts the unlock callback to the PoolManager
    modifier onlyPoolManager() {
        _onlyPoolManager();
        _;
    }

    /// @notice Restricts the in-swap rebalance to the pool's hook
    modifier onlyHook() {
        if (msg.sender != address(HOOK)) revert PoolsmithVault_NotHook();
        _;
    }

    /// @notice Deploys the vault and initialises the pool at the oracle price, in the same transaction
    /// @dev The hook must already be deployed with this vault's address as its VAULT
    /// @param _poolManager Uniswap v4 PoolManager
    /// @param _hook The pool's hook
    /// @param _ethUsdFeed Chainlink ETH/USD feed
    /// @param _usdcUsdFeed Chainlink USDC/USD feed
    /// @param _ethUsdHeartbeat Heartbeat of the ETH/USD feed, in seconds
    /// @param _usdcUsdHeartbeat Heartbeat of the USDC/USD feed, in seconds
    constructor(
        IPoolManager _poolManager,
        IPoolsmithHook _hook,
        IAggregatorV3 _ethUsdFeed,
        IAggregatorV3 _usdcUsdFeed,
        uint256 _ethUsdHeartbeat,
        uint256 _usdcUsdHeartbeat
    ) {
        if (_hook.VAULT() != address(this) || address(_hook.POOL_MANAGER()) != address(_poolManager)) {
            revert PoolsmithVault_HookMismatch();
        }
        if (_ethUsdHeartbeat == 0 || _usdcUsdHeartbeat == 0) revert PoolsmithVault_InvalidConfig();
        POOL_MANAGER = _poolManager;
        HOOK = _hook;
        USDC = _hook.USDC();
        ETH_USD_FEED = _ethUsdFeed;
        USDC_USD_FEED = _usdcUsdFeed;
        ETH_USD_HEARTBEAT = _ethUsdHeartbeat;
        USDC_USD_HEARTBEAT = _usdcUsdHeartbeat;

        // price (USDC raw per wei) = ethUsd / 10^ethFeedDec * 10^usdcFeedDec / usdcUsd * 10^usdcDec / 10^18
        _PRICE_NUMERATOR_SCALE = 10 ** (uint256(_usdcUsdFeed.decimals()) + IERC20Metadata(USDC).decimals());
        _PRICE_DENOMINATOR_SCALE = 10 ** (uint256(_ethUsdFeed.decimals()) + 18);

        _TICK_SPACING = _hook.TICK_SPACING();
        _MIN_TICK = TickMath.minUsableTick(_TICK_SPACING);
        _MAX_TICK = TickMath.maxUsableTick(_TICK_SPACING);
        _POOL_ID = _hook.poolId();

        (uint256 _priceX96, bool _fresh,) = _readOracle();
        if (!_fresh) revert PoolsmithVault_StaleOracle();
        _poolManager.initialize(_hook.poolKey(), _sqrtPriceFromPrice(_priceX96));
    }

    /*//////////////////////////////////////////////////////////////
                              ENTRY POINTS
    //////////////////////////////////////////////////////////////*/

    /// @inheritdoc IPoolsmithVault
    function forge(StrategyConfig calldata _config, uint256 _seed1, uint256 _parent, string calldata _name)
        external
        payable
        nonReentrant
        returns (uint256 _strategyId)
    {
        _validateConfig(_config);
        if (_parent != 0) {
            if (_parent > strategyCount) revert PoolsmithVault_UnknownStrategy();
            if (_strategies[_parent].smith != msg.sender) revert PoolsmithVault_NotSmith();
        }
        if (msg.value == 0 || _seed1 == 0) revert PoolsmithVault_InsufficientAmount();

        _strategyId = ++strategyCount;
        bytes32 _hallmark = hallmarkOf(_config);
        bool _isCopy = firstWithHallmark[_hallmark] != 0;
        if (!_isCopy) firstWithHallmark[_hallmark] = _strategyId;

        Strategy storage _s = _strategies[_strategyId];
        _s.smith = msg.sender;
        _s.parent = uint64(_parent);
        _s.forgedAt = uint64(block.timestamp);
        _s.isCopy = _isCopy;
        _s.hallmark = _hallmark;
        _s.config = _config;

        emit StrategyForged(_strategyId, msg.sender, _parent, _hallmark, _isCopy, _config, _name);

        POOL_MANAGER.unlock(abi.encode(Action.Forge, abi.encode(_strategyId, msg.sender, msg.value, _seed1)));
    }

    /// @inheritdoc IPoolsmithVault
    function deposit(uint256 _strategyId, uint256 _max1, uint256 _minShares)
        external
        payable
        nonReentrant
        returns (uint256 _shares, uint256 _amount0, uint256 _amount1)
    {
        (_shares, _amount0, _amount1) = _deposit(
            DepositParams({
                strategyId: _strategyId, account: msg.sender, payer: msg.sender, max0: msg.value, max1: _max1
            })
        );
        if (_shares < _minShares) revert PoolsmithVault_TooFewShares();
    }

    /// @inheritdoc IPoolsmithVault
    function depositFor(
        DepositAuthorization calldata _auth,
        address _beneficiary,
        bytes calldata _signature,
        uint256 _max1
    ) external payable nonReentrant returns (uint256 _shares, uint256 _amount0, uint256 _amount1) {
        bytes32 _structHash = keccak256(
            abi.encode(
                _DEPOSIT_TYPEHASH,
                _auth.strategyId,
                _auth.zapper,
                _auth.inputToken,
                _auth.maxSpend,
                _auth.minAmount0,
                _auth.minAmount1,
                _auth.nonce,
                _auth.deadline
            )
        );
        _useAuthorization(_beneficiary, _auth.zapper, _auth.nonce, _auth.deadline, _structHash, _signature);

        (_shares, _amount0, _amount1) = _deposit(
            DepositParams({
                strategyId: _auth.strategyId, account: _beneficiary, payer: msg.sender, max0: msg.value, max1: _max1
            })
        );
        if (_amount0 < _auth.minAmount0 || _amount1 < _auth.minAmount1) revert PoolsmithVault_Slippage();
    }

    /// @inheritdoc IPoolsmithVault
    function withdraw(uint256 _strategyId, uint256 _shares, uint256 _min0, uint256 _min1, address _recipient)
        external
        nonReentrant
        returns (WithdrawResult memory _result)
    {
        _result = _withdraw(
            WithdrawParams({strategyId: _strategyId, account: msg.sender, recipient: _recipient, shares: _shares})
        );
        if (_result.payout0 < _min0 || _result.payout1 < _min1) revert PoolsmithVault_Slippage();
    }

    /// @inheritdoc IPoolsmithVault
    function withdrawFor(
        WithdrawAuthorization calldata _auth,
        address _owner,
        bytes calldata _signature,
        bytes calldata _zapData
    ) external nonReentrant returns (WithdrawResult memory _result) {
        if (_auth.recipient == _auth.zapper || _auth.recipient == address(this)) {
            revert PoolsmithVault_InvalidRecipient();
        }
        bytes32 _structHash = keccak256(
            abi.encode(
                _WITHDRAW_TYPEHASH,
                _auth.strategyId,
                _auth.shares,
                _auth.outputToken,
                _auth.minOut,
                _auth.recipient,
                _auth.zapper,
                _auth.nonce,
                _auth.deadline
            )
        );
        _useAuthorization(_owner, _auth.zapper, _auth.nonce, _auth.deadline, _structHash, _signature);

        uint256 _balanceBefore = _balanceOf(_auth.outputToken, _auth.recipient);
        _result = _withdraw(
            WithdrawParams({strategyId: _auth.strategyId, account: _owner, recipient: msg.sender, shares: _auth.shares})
        );
        IPoolsmithZapCallback(msg.sender)
            .onPoolsmithWithdraw(_result.payout0, _result.payout1, _auth.outputToken, _auth.recipient, _zapData);
        if (_balanceOf(_auth.outputToken, _auth.recipient) < _balanceBefore + _auth.minOut) {
            revert PoolsmithVault_Slippage();
        }
    }

    /// @inheritdoc IPoolsmithVault
    function poke(uint256 _strategyId) external nonReentrant {
        _requireStrategy(_strategyId);
        POOL_MANAGER.unlock(abi.encode(Action.Poke, abi.encode(_strategyId, msg.sender)));
    }

    /// @inheritdoc IPoolsmithVault
    /// @dev Runs inside the PoolManager's unlock of the swapper, so it never unlocks, syncs, settles or takes. The
    ///      guard check comes first because a zapper swaps from inside `withdrawFor` while the vault is mid-operation
    function onSwap(address _sender, uint256[] calldata _ids, bool _rewardInCurrency0, uint256 _maxReward)
        external
        onlyHook
        returns (uint256 _reward)
    {
        if (_reentrancyGuardEntered()) return 0;
        _reward = _onSwap(_sender, _ids, _rewardInCurrency0, _maxReward);
    }

    /// @inheritdoc IPoolsmithVault
    /// @dev Deliberately not `nonReentrant`: `onSwap` holds the guard when it calls this
    function rebalanceOne(
        uint256 _id,
        address _sender,
        uint256 _priceX96,
        bool _rewardInCurrency0,
        uint256 _maxReward,
        bool _chargeShared
    ) external returns (uint256 _reward) {
        if (msg.sender != address(this)) revert PoolsmithVault_NotSelf();
        uint256 _gasStart = gasleft();
        Strategy storage _s = _strategies[_id];
        (uint160 _sqrtPriceX96, int24 _poolTick,,) = POOL_MANAGER.getSlot0(_POOL_ID);
        int24 _oracleTickNow = _oracleTick(_priceX96);

        // Fees come first because they fund the reward: a strategy whose budget is empty until its fees are
        // collected is not a free ride. If, once collected, it still cannot pay the swapper in this swap's currency
        // the swapper would spend about 600k gas for nothing, so the call reverts (undoing the collection) and the
        // candidate is skipped.
        _collectFees(_id, _s);
        uint256 _available = _rewardInCurrency0 ? _s.budget0 : _s.budget1;
        if (_available == 0 || _maxReward == 0) revert PoolsmithVault_NoReward();
        bool _moved = _rebalanceCore(_id, _s, _sqrtPriceX96, _poolTick, _oracleTickNow);

        uint256 _reward0;
        uint256 _reward1;
        if (_moved) {
            // The swapper is paid in its own unspecified currency, so only that currency's budget pays.
            uint256 _owed = _gasReimbursement(
                _gasStart - gasleft() + SWAP_CANDIDATE_GAS_OVERHEAD + (_chargeShared ? SWAP_SHARED_GAS_OVERHEAD : 0)
            );
            if (_rewardInCurrency0) {
                _reward0 = _owed < _s.budget0 ? _owed : _s.budget0;
                if (_reward0 > _maxReward) _reward0 = _maxReward;
                _s.budget0 -= _reward0;
                _reward = _reward0;
            } else {
                _reward1 = FullMath.mulDiv(_owed, _priceX96, FixedPoint96.Q96);
                if (_reward1 > _s.budget1) _reward1 = _s.budget1;
                if (_reward1 > _maxReward) _reward1 = _maxReward;
                _s.budget1 -= _reward1;
                _reward = _reward1;
            }
        }
        emit Rebalanced(
            _id, _sender, _s.baseLower, _s.baseUpper, _s.limitLower, _s.limitUpper, _oracleTickNow, _reward0, _reward1
        );
    }

    /// @inheritdoc IPoolsmithVault
    function cancelNonce(uint256 _nonce) external {
        nonceUsed[msg.sender][_nonce] = true;
        emit NonceCancelled(msg.sender, _nonce);
    }

    /// @inheritdoc IPoolsmithVault
    function retire(uint256 _strategyId) external {
        Strategy storage _s = _requireStrategy(_strategyId);
        if (_s.smith != msg.sender) revert PoolsmithVault_NotSmith();
        if (!_s.retired) {
            _s.retired = true;
            emit Retired(_strategyId);
        }
    }

    /// @inheritdoc IPoolsmithVault
    function claimRoyalties(address _recipient) external nonReentrant returns (uint256 _amount0, uint256 _amount1) {
        _amount0 = _royalties[msg.sender][0];
        _amount1 = _royalties[msg.sender][1];
        delete _royalties[msg.sender];
        if (_amount0 + _amount1 != 0) {
            POOL_MANAGER.unlock(abi.encode(Action.ClaimRoyalties, abi.encode(_recipient, _amount0, _amount1)));
        }
        emit RoyaltiesClaimed(msg.sender, _recipient, _amount0, _amount1);
    }

    /// @inheritdoc IUnlockCallback
    function unlockCallback(bytes calldata _data) external onlyPoolManager returns (bytes memory _result) {
        // Poke gas is metered within this frame only: gas withheld by the 63/64 rule in outer frames would
        // otherwise grow with the caller's gas limit and let a keeper pad its reward.
        uint256 _gasStart = gasleft();
        (Action _action, bytes memory _payload) = abi.decode(_data, (Action, bytes));
        if (_action == Action.Forge) {
            (uint256 _id, address _smith, uint256 _seed0, uint256 _seed1) =
                abi.decode(_payload, (uint256, address, uint256, uint256));
            _forgeUnlocked(_id, _smith, _seed0, _seed1);
        } else if (_action == Action.Deposit) {
            DepositTotals memory _totals = _depositUnlocked(abi.decode(_payload, (DepositParams)));
            _result = abi.encode(_totals);
        } else if (_action == Action.Withdraw) {
            WithdrawResult memory _withdrawn = _withdrawUnlocked(abi.decode(_payload, (WithdrawParams)));
            _result = abi.encode(_withdrawn);
        } else if (_action == Action.Poke) {
            (uint256 _id, address _caller) = abi.decode(_payload, (uint256, address));
            _pokeUnlocked(_id, _caller, _gasStart);
        } else {
            (address _recipient, uint256 _amount0, uint256 _amount1) = abi.decode(_payload, (address, uint256, uint256));
            _payOut(_recipient, _amount0, _amount1);
        }
        _netClaims();
    }

    /*//////////////////////////////////////////////////////////////
                                 VIEWS
    //////////////////////////////////////////////////////////////*/

    /// @inheritdoc IPoolsmithVault
    function getStrategy(uint256 _strategyId) external view returns (Strategy memory _strategy) {
        _strategy = _strategies[_strategyId];
    }

    /// @inheritdoc IPoolsmithVault
    function getAccount(uint256 _strategyId, address _account) external view returns (Account memory _accountData) {
        _accountData = _accounts[_strategyId][_account];
    }

    /// @inheritdoc IPoolsmithVault
    function royaltiesOf(address _smith) external view returns (uint256 _amount0, uint256 _amount1) {
        _amount0 = _royalties[_smith][0];
        _amount1 = _royalties[_smith][1];
    }

    /// @inheritdoc IPoolsmithVault
    function oraclePrice() external view returns (uint256 _priceX96, uint256 _age) {
        (_priceX96,, _age) = _readOracle();
    }

    /// @inheritdoc IPoolsmithVault
    function hallmarkOf(StrategyConfig calldata _config) public pure returns (bytes32 _hallmark) {
        _hallmark = keccak256(abi.encode(_config));
    }

    /// @inheritdoc IPoolsmithVault
    function isDue(uint256 _strategyId) external view returns (bool _due) {
        if (_strategyId == 0 || _strategyId > strategyCount) return false;
        (uint256 _priceX96, bool _fresh,) = _readOracle();
        if (!_fresh) return false;
        _due = _rulesAllow(_strategyId, _strategies[_strategyId], _oracleTick(_priceX96));
    }

    /// @inheritdoc IPoolsmithVault
    function poolKey() external view returns (PoolKey memory _key) {
        _key = HOOK.poolKey();
    }

    /// @notice EIP-712 domain separator, for signing zapper authorisations
    /// @return _separator The separator
    // solhint-disable-next-line func-name-mixedcase
    function DOMAIN_SEPARATOR() external view returns (bytes32 _separator) {
        _separator = _domainSeparator();
    }

    /*//////////////////////////////////////////////////////////////
                         OPERATIONS (UNLOCKED)
    //////////////////////////////////////////////////////////////*/

    /// @notice Places a new strategy's seed: floor first, then base and limit ranges around the oracle price
    /// @param _id Strategy id
    /// @param _smith Smith, who pays the seed and receives the unlocked seed shares
    /// @param _seed0 ETH seed (already held by the vault as msg.value)
    /// @param _seed1 USDC seed, pulled from the smith
    function _forgeUnlocked(uint256 _id, address _smith, uint256 _seed0, uint256 _seed1) internal {
        Strategy storage _s = _strategies[_id];
        (uint256 _priceX96, bool _fresh,) = _readOracle();
        if (!_fresh) revert PoolsmithVault_StaleOracle();
        (uint160 _sqrtPriceX96, int24 _poolTick,,) = POOL_MANAGER.getSlot0(_POOL_ID);
        if (!_insideBand(_sqrtPriceX96, _priceX96)) revert PoolsmithVault_PriceOutsideBand();

        // Floor: the configured share of each seed token, as full-range liquidity.
        uint128 _floorLiquidity = LiquidityAmounts.getLiquidityForAmounts(
            _sqrtPriceX96,
            TickMath.getSqrtPriceAtTick(_MIN_TICK),
            TickMath.getSqrtPriceAtTick(_MAX_TICK),
            _lessOne(_seed0 * _s.config.floorShareE6 / _ONE_E6),
            _lessOne(_seed1 * _s.config.floorShareE6 / _ONE_E6)
        );
        if (_floorLiquidity == 0) revert PoolsmithVault_InsufficientAmount();
        (uint256 _used0, uint256 _used1) = _addLiquidity(_id, _FLOOR, _MIN_TICK, _MAX_TICK, _floorLiquidity);
        _s.floorLiquidity = _floorLiquidity;

        int24 _oracleTickNow = _oracleTick(_priceX96);
        (uint256 _left0, uint256 _left1) =
            _place(_id, _s, _sqrtPriceX96, _poolTick, _oracleTickNow, _seed0 - _used0, _seed1 - _used1);
        _s.idle0 = _left0;
        _s.idle1 = _left1;

        // Shares: a fixed supply per forge, part of it locked forever.
        uint256 _smithShares = SEED_SHARES - LOCKED_SHARES;
        _s.totalShares = SEED_SHARES;
        Account storage _account = _accounts[_id][_smith];
        _account.shares = _smithShares;
        _account.basis0 = FullMath.mulDivRoundingUp(_seed0, _smithShares, SEED_SHARES);
        _account.basis1 = FullMath.mulDivRoundingUp(_seed1, _smithShares, SEED_SHARES);
        _account.lastDepositBlock = uint64(block.number);

        _recordRebalance(_id, _s);
        _payIn(_smith, _seed0, _seed1);

        emit Deposited(_id, _smith, _smith, _smithShares, _seed0, _seed1);
        emit Rebalanced(_id, _smith, _s.baseLower, _s.baseUpper, _s.limitLower, _s.limitUpper, _oracleTickNow, 0, 0);
    }

    /// @notice Adds a proportional slice of every position, idle balance and keeper budget, minting shares for it
    /// @param _p Deposit inputs
    /// @return _totals Shares minted and amounts accepted
    function _depositUnlocked(DepositParams memory _p) internal returns (DepositTotals memory _totals) {
        Strategy storage _s = _strategies[_p.strategyId];
        _collectFees(_p.strategyId, _s);

        (uint160 _sqrtPriceX96,,,) = POOL_MANAGER.getSlot0(_POOL_ID);
        uint256 _supply = _s.totalShares;
        _totals.shares = SharesLib.sharesFor(_s, _sqrtPriceX96, _p.max0, _p.max1, _MIN_TICK, _MAX_TICK);
        if (_totals.shares == 0) revert PoolsmithVault_TooFewShares();

        // Every slice rounds up, so the depositor pays for each share in full.
        uint128 _addFloor = _sliceUp(_s.floorLiquidity, _totals.shares, _supply);
        uint128 _addBase = _sliceUp(_s.baseLiquidity, _totals.shares, _supply);
        uint128 _addLimit = _sliceUp(_s.limitLiquidity, _totals.shares, _supply);
        uint256 _idleAdd0 = FullMath.mulDivRoundingUp(_s.idle0, _totals.shares, _supply);
        uint256 _idleAdd1 = FullMath.mulDivRoundingUp(_s.idle1, _totals.shares, _supply);
        uint256 _budgetAdd0 = FullMath.mulDivRoundingUp(_s.budget0, _totals.shares, _supply);
        uint256 _budgetAdd1 = FullMath.mulDivRoundingUp(_s.budget1, _totals.shares, _supply);

        (uint256 _a0, uint256 _a1) = _addLiquidity(_p.strategyId, _FLOOR, _MIN_TICK, _MAX_TICK, _addFloor);
        (uint256 _b0, uint256 _b1) = _addLiquidity(_p.strategyId, _BASE, _s.baseLower, _s.baseUpper, _addBase);
        (uint256 _c0, uint256 _c1) = _addLiquidity(_p.strategyId, _LIMIT, _s.limitLower, _s.limitUpper, _addLimit);

        _totals.amount0 = _a0 + _b0 + _c0 + _idleAdd0 + _budgetAdd0;
        _totals.amount1 = _a1 + _b1 + _c1 + _idleAdd1 + _budgetAdd1;
        if (_totals.amount0 > _p.max0 || _totals.amount1 > _p.max1) revert PoolsmithVault_InsufficientAmount();

        _s.floorLiquidity += _addFloor;
        _s.baseLiquidity += _addBase;
        _s.limitLiquidity += _addLimit;
        _s.idle0 += _idleAdd0;
        _s.idle1 += _idleAdd1;
        _s.budget0 += _budgetAdd0;
        _s.budget1 += _budgetAdd1;
        _s.totalShares = _supply + _totals.shares;

        Account storage _account = _accounts[_p.strategyId][_p.account];
        _account.shares += _totals.shares;
        _account.basis0 += _totals.amount0;
        _account.basis1 += _totals.amount1;
        _account.lastDepositBlock = uint64(block.number);

        _payIn(_p.payer, _totals.amount0, _totals.amount1);
        emit Deposited(_p.strategyId, _p.account, _p.payer, _totals.shares, _totals.amount0, _totals.amount1);
    }

    /// @notice Removes a proportional slice of every position and idle balance, settles the royalty and pays out
    /// @param _p Withdrawal inputs
    /// @return _result Payout and royalty
    function _withdrawUnlocked(WithdrawParams memory _p) internal returns (WithdrawResult memory _result) {
        Strategy storage _s = _strategies[_p.strategyId];
        Account storage _account = _accounts[_p.strategyId][_p.account];
        if (_p.shares == 0 || _p.shares > _account.shares) revert PoolsmithVault_InsufficientShares();
        if (block.number <= _account.lastDepositBlock) revert PoolsmithVault_SameBlock();

        _collectFees(_p.strategyId, _s);

        uint256 _supply = _s.totalShares;
        (uint256 _gross0, uint256 _gross1) = _removeSlice(_p.strategyId, _s, _p.shares, _supply);
        _s.totalShares = _supply - _p.shares;

        (uint256 _priceX96, bool _fresh, uint256 _age) = _readOracle();
        if (!_fresh && !_royaltyFallbackUsable(_age)) _priceX96 = 0;

        int256 _resultVsHold;
        (_result.royalty0, _result.royalty1, _resultVsHold) =
            RoyaltyLib.settle(_account, _p.shares, _gross0, _gross1, _priceX96, _s.config.royaltyE6);
        _account.shares -= _p.shares;

        _royalties[_s.smith][0] += _result.royalty0;
        _royalties[_s.smith][1] += _result.royalty1;
        _result.payout0 = _gross0 - _result.royalty0;
        _result.payout1 = _gross1 - _result.royalty1;

        _payOut(_p.recipient, _result.payout0, _result.payout1);
        emit Withdrawn(
            _p.strategyId,
            _p.account,
            _p.shares,
            _result.payout0,
            _result.payout1,
            _result.royalty0,
            _result.royalty1,
            _resultVsHold,
            _priceX96
        );
    }

    /// @notice Re-centres a strategy's base and limit ranges on the oracle price when its rules allow it
    /// @param _id Strategy id
    /// @param _caller Who poked, paid from the keeper budget
    /// @param _gasStart gasleft() on entering the unlock callback
    function _pokeUnlocked(uint256 _id, address _caller, uint256 _gasStart) internal {
        Strategy storage _s = _strategies[_id];
        (uint256 _priceX96, bool _fresh,) = _readOracle();
        if (!_fresh) revert PoolsmithVault_StaleOracle();
        int24 _oracleTickNow = _oracleTick(_priceX96);
        if (!_rulesAllow(_id, _s, _oracleTickNow)) revert PoolsmithVault_RebalanceNotAllowed();
        (uint160 _sqrtPriceX96, int24 _poolTick,,) = POOL_MANAGER.getSlot0(_POOL_ID);
        if (!_insideBand(_sqrtPriceX96, _priceX96)) revert PoolsmithVault_PriceOutsideBand();

        _collectFees(_id, _s);
        bool _moved = _rebalanceCore(_id, _s, _sqrtPriceX96, _poolTick, _oracleTickNow);

        uint256 _reward0;
        uint256 _reward1;
        if (_moved) {
            // The reward is owed in ETH; the ETH budget pays first and the USDC budget covers the rest at the
            // oracle price, both capped by what the budget holds.
            uint256 _owed = _keeperReward(_id, _gasStart);
            _reward0 = _owed < _s.budget0 ? _owed : _s.budget0;
            _reward1 = FullMath.mulDiv(_owed - _reward0, _priceX96, FixedPoint96.Q96);
            if (_reward1 > _s.budget1) _reward1 = _s.budget1;
            _s.budget0 -= _reward0;
            _s.budget1 -= _reward1;
            _payOut(_caller, _reward0, _reward1);
        }

        emit Rebalanced(
            _id, _caller, _s.baseLower, _s.baseUpper, _s.limitLower, _s.limitUpper, _oracleTickNow, _reward0, _reward1
        );
    }

    /// @notice The rebalance itself, shared by `poke` and the in-swap path: pulls the base and limit ranges out,
    ///         places them again around the oracle price and logs the rebalance. The caller has already checked the
    ///         oracle, the strategy's rules and the band, and collected the fees
    /// @param _id Strategy id
    /// @param _s Strategy
    /// @param _sqrtPriceX96 Pool price
    /// @param _poolTick Pool tick
    /// @param _oracleTickNow Oracle price as a tick
    /// @return _moved True when the base range moved, which is when the caller is owed a reward
    function _rebalanceCore(
        uint256 _id,
        Strategy storage _s,
        uint160 _sqrtPriceX96,
        int24 _poolTick,
        int24 _oracleTickNow
    ) internal returns (bool _moved) {
        // Pull the base and limit ranges out entirely; the floor never moves.
        (int24 _oldBaseLower, int24 _oldBaseUpper) = (_s.baseLower, _s.baseUpper);
        (uint256 _b0, uint256 _b1) = _removeLiquidity(_id, _BASE, _s.baseLower, _s.baseUpper, _s.baseLiquidity);
        (uint256 _l0, uint256 _l1) = _removeLiquidity(_id, _LIMIT, _s.limitLower, _s.limitUpper, _s.limitLiquidity);

        (uint256 _left0, uint256 _left1) =
            _place(_id, _s, _sqrtPriceX96, _poolTick, _oracleTickNow, _s.idle0 + _b0 + _l0, _s.idle1 + _b1 + _l1);
        _s.idle0 = _left0;
        _s.idle1 = _left1;
        _recordRebalance(_id, _s);
        _moved = _s.baseLower != _oldBaseLower || _s.baseUpper != _oldBaseUpper;
    }

    /// @notice Body of `onSwap`, under the reentrancy guard so nothing can re-enter the vault while it rebalances
    /// @param _sender The swap's caller, named in `Rebalanced`
    /// @param _ids Candidate strategy ids
    /// @param _rewardInCurrency0 Whether rewards are paid in ETH (else USDC)
    /// @param _maxReward Most all rewards together may add up to
    /// @return _reward Total reward claims moved to the hook
    function _onSwap(address _sender, uint256[] calldata _ids, bool _rewardInCurrency0, uint256 _maxReward)
        internal
        nonReentrant
        returns (uint256 _reward)
    {
        uint256 _count = _ids.length < MAX_SWAP_CANDIDATES ? _ids.length : MAX_SWAP_CANDIDATES;
        bool _paidShared;
        if (_count == 0 || _maxReward == 0) return 0;

        // The oracle is read once for every candidate; a stale reading or a pool pushed off the oracle skips all.
        (uint256 _priceX96, bool _fresh,) = _readOracle();
        if (!_fresh) return 0;
        (uint160 _sqrtPriceX96,,,) = POOL_MANAGER.getSlot0(_POOL_ID);
        if (!_insideBand(_sqrtPriceX96, _priceX96)) return 0;
        int24 _oracleTickNow = _oracleTick(_priceX96);

        for (uint256 _i; _i < _count; _i++) {
            uint256 _id = _ids[_i];
            if (_i != 0 && _id == _ids[0]) continue;
            // Out of gas for another capped rebalance plus settlement: leave the rest alone.
            if (gasleft() < AutopilotLib.REBALANCE_GAS_CAP + AutopilotLib.SETTLE_RESERVE) break;
            // Nothing left to pay a further candidate from: the swapper's whole unspecified amount is spoken for.
            if (_reward >= _maxReward) break;
            if (_id == 0 || _id > strategyCount) continue;
            if (!_rulesAllow(_id, _strategies[_id], _oracleTickNow)) continue;
            // A failing candidate reverts every pool change it made and is skipped; the next one still runs.
            try this.rebalanceOne{gas: REBALANCE_GAS_CAP}(
                _id, _sender, _priceX96, _rewardInCurrency0, _maxReward - _reward, !_paidShared
            ) returns (
                uint256 _paid
            ) {
                _reward += _paid;
                // Only a candidate that was paid has carried the shared charge; one that did not move passes it on.
                if (_paid != 0) _paidShared = true;
            } catch {}
        }

        // Settle with claims only: a swap's unlock belongs to the swapper, so nothing may be synced, settled or taken.
        _netClaims();
        if (
            POOL_MANAGER.currencyDelta(address(this), Currency.wrap(address(0))) != 0
                || POOL_MANAGER.currencyDelta(address(this), Currency.wrap(USDC)) != 0
        ) revert PoolsmithVault_DeltaNotZero();
        if (_reward != 0) {
            Currency _rewardCurrency = _rewardInCurrency0 ? Currency.wrap(address(0)) : Currency.wrap(USDC);
            POOL_MANAGER.transfer(address(HOOK), _rewardCurrency.toId(), _reward);
        }
    }

    /*//////////////////////////////////////////////////////////////
                               PLACEMENT
    //////////////////////////////////////////////////////////////*/

    /// @notice Places the base range around the oracle price with as much of both tokens as fits, then the
    ///         larger leftover as a one-sided limit range that only trades at or beyond the oracle price
    /// @param _id Strategy id
    /// @param _s Strategy
    /// @param _sqrtPriceX96 Pool price
    /// @param _poolTick Pool tick
    /// @param _oracleTickNow Oracle price as a tick
    /// @param _avail0 ETH available to place
    /// @param _avail1 USDC available to place
    /// @return _left0 ETH left over, kept idle
    /// @return _left1 USDC left over, kept idle
    function _place(
        uint256 _id,
        Strategy storage _s,
        uint160 _sqrtPriceX96,
        int24 _poolTick,
        int24 _oracleTickNow,
        uint256 _avail0,
        uint256 _avail1
    ) internal returns (uint256 _left0, uint256 _left1) {
        int24 _halfWidth = _s.config.halfWidth;
        int24 _centre = _floorToSpacing(_oracleTickNow);
        int24 _lower = _maxTick(_centre - _halfWidth, _MIN_TICK);
        int24 _upper = _minTick(_centre + _halfWidth, _MAX_TICK);

        uint128 _baseLiquidity = LiquidityAmounts.getLiquidityForAmounts(
            _sqrtPriceX96,
            TickMath.getSqrtPriceAtTick(_lower),
            TickMath.getSqrtPriceAtTick(_upper),
            _lessOne(_avail0),
            _lessOne(_avail1)
        );
        (uint256 _used0, uint256 _used1) = _addLiquidity(_id, _BASE, _lower, _upper, _baseLiquidity);
        (_s.baseLower, _s.baseUpper, _s.baseLiquidity) = (_lower, _upper, _baseLiquidity);
        _left0 = _avail0 - _used0;
        _left1 = _avail1 - _used1;

        // Limit range: the side holding more value, kept beyond both the pool and the oracle price so it never
        // sells below the oracle price even if the pool price has been pushed.
        (_s.limitLower, _s.limitUpper, _s.limitLiquidity) = (0, 0, 0);
        uint256 _value0 = FullMath.mulDiv(_left0, _priceFromSqrt(_sqrtPriceX96), FixedPoint96.Q96);
        uint128 _limitLiquidity;
        if (_value0 >= _left1) {
            _lower = _floorToSpacing(_maxTick(_poolTick, _oracleTickNow)) + _TICK_SPACING;
            _upper = _minTick(_lower + _halfWidth, _MAX_TICK);
            if (_lower >= _upper) return (_left0, _left1);
            _limitLiquidity = LiquidityAmounts.getLiquidityForAmount0(
                TickMath.getSqrtPriceAtTick(_lower), TickMath.getSqrtPriceAtTick(_upper), _lessOne(_left0)
            );
        } else {
            _upper = _floorToSpacing(_minTick(_poolTick, _oracleTickNow));
            _lower = _maxTick(_upper - _halfWidth, _MIN_TICK);
            if (_lower >= _upper) return (_left0, _left1);
            _limitLiquidity = LiquidityAmounts.getLiquidityForAmount1(
                TickMath.getSqrtPriceAtTick(_lower), TickMath.getSqrtPriceAtTick(_upper), _lessOne(_left1)
            );
        }
        if (_limitLiquidity == 0) return (_left0, _left1);
        (_used0, _used1) = _addLiquidity(_id, _LIMIT, _lower, _upper, _limitLiquidity);
        (_s.limitLower, _s.limitUpper, _s.limitLiquidity) = (_lower, _upper, _limitLiquidity);
        _left0 -= _used0;
        _left1 -= _used1;
    }

    /// @notice Removes a share slice of every position, idle balance and keeper budget
    /// @param _id Strategy id
    /// @param _s Strategy
    /// @param _shares Shares being burned
    /// @param _supply Shares outstanding before the burn
    /// @return _out0 ETH released
    /// @return _out1 USDC released
    function _removeSlice(uint256 _id, Strategy storage _s, uint256 _shares, uint256 _supply)
        internal
        returns (uint256 _out0, uint256 _out1)
    {
        // Shares never exceed the supply, so each slice is at most the position's own uint128 liquidity.
        uint128 _floorOut = uint128(FullMath.mulDiv(_s.floorLiquidity, _shares, _supply));
        uint128 _baseOut = uint128(FullMath.mulDiv(_s.baseLiquidity, _shares, _supply));
        uint128 _limitOut = uint128(FullMath.mulDiv(_s.limitLiquidity, _shares, _supply));
        uint256 _idleOut0 = FullMath.mulDiv(_s.idle0, _shares, _supply);
        uint256 _idleOut1 = FullMath.mulDiv(_s.idle1, _shares, _supply);
        uint256 _budgetOut0 = FullMath.mulDiv(_s.budget0, _shares, _supply);
        uint256 _budgetOut1 = FullMath.mulDiv(_s.budget1, _shares, _supply);

        (uint256 _a0, uint256 _a1) = _removeLiquidity(_id, _FLOOR, _MIN_TICK, _MAX_TICK, _floorOut);
        (uint256 _b0, uint256 _b1) = _removeLiquidity(_id, _BASE, _s.baseLower, _s.baseUpper, _baseOut);
        (uint256 _c0, uint256 _c1) = _removeLiquidity(_id, _LIMIT, _s.limitLower, _s.limitUpper, _limitOut);

        _s.floorLiquidity -= _floorOut;
        _s.baseLiquidity -= _baseOut;
        _s.limitLiquidity -= _limitOut;
        _s.idle0 -= _idleOut0;
        _s.idle1 -= _idleOut1;
        _s.budget0 -= _budgetOut0;
        _s.budget1 -= _budgetOut1;

        _out0 = _a0 + _b0 + _c0 + _idleOut0 + _budgetOut0;
        _out1 = _a1 + _b1 + _c1 + _idleOut1 + _budgetOut1;
    }

    /// @notice Collects the fees every non-empty position has earned into the strategy's books, setting the keeper
    ///         share aside
    /// @dev A zero-liquidity modification collects a position's fees; v4 reverts it on an empty position
    /// @param _id Strategy id
    /// @param _s Strategy
    function _collectFees(uint256 _id, Strategy storage _s) internal {
        (uint256 _f0, uint256 _f1) = _poke0(_id, _FLOOR, _MIN_TICK, _MAX_TICK, _s.floorLiquidity);
        (uint256 _g0, uint256 _g1) = _poke0(_id, _BASE, _s.baseLower, _s.baseUpper, _s.baseLiquidity);
        (uint256 _h0, uint256 _h1) = _poke0(_id, _LIMIT, _s.limitLower, _s.limitUpper, _s.limitLiquidity);
        _f0 += _g0 + _h0;
        _f1 += _g1 + _h1;
        if (_f0 + _f1 == 0) return;

        uint256 _toBudget0 = _f0 * _s.config.keeperShareE6 / _ONE_E6;
        uint256 _toBudget1 = _f1 * _s.config.keeperShareE6 / _ONE_E6;
        _s.budget0 += _toBudget0;
        _s.budget1 += _toBudget1;
        _s.idle0 += _f0 - _toBudget0;
        _s.idle1 += _f1 - _toBudget1;
        emit FeesCollected(_id, _f0, _f1, _toBudget0, _toBudget1);
    }

    /*//////////////////////////////////////////////////////////////
                           REBALANCE RULES
    //////////////////////////////////////////////////////////////*/

    /// @notice Whether the strategy's own rules allow a rebalance now
    /// @param _id Strategy id
    /// @param _s Strategy
    /// @param _oracleTickNow Oracle price as a tick
    /// @return _allowed Drift beyond trigger, cooldown passed, and fewer than the daily maximum in the last 24 hours
    function _rulesAllow(uint256 _id, Strategy storage _s, int24 _oracleTickNow) internal view returns (bool _allowed) {
        StrategyConfig memory _c = _s.config;
        if (block.timestamp < uint256(_s.lastRebalance) + _c.cooldown) return false;
        uint64 _oldest = _rebalanceLog[_id][_s.rebalanceCursor];
        if (_oldest != 0 && block.timestamp < uint256(_oldest) + _ONE_DAY) return false;
        int24 _centre = (_s.baseLower + _s.baseUpper) / 2;
        int24 _drift = _oracleTickNow > _centre ? _oracleTickNow - _centre : _centre - _oracleTickNow;
        _allowed = _drift >= _c.trigger;
    }

    /// @notice Logs a rebalance in the rolling 24-hour ring
    /// @param _id Strategy id
    /// @param _s Strategy
    function _recordRebalance(uint256 _id, Strategy storage _s) internal {
        _s.lastRebalance = uint64(block.timestamp);
        _rebalanceLog[_id][_s.rebalanceCursor] = uint64(block.timestamp);
        _s.rebalanceCursor = uint16((uint256(_s.rebalanceCursor) + 1) % _s.config.maxRebalancesPerDay);
    }

    /// @notice Whether the pool price sits inside the band where the gap to the oracle is ordinary arbitrage
    ///         friction: (1 - f_buy) Q <= P <= Q / (1 - f_sell), with the hook's current fees
    /// @param _sqrtPriceX96 Pool price
    /// @param _priceX96 Oracle price
    /// @return _inside True inside the band
    function _insideBand(uint160 _sqrtPriceX96, uint256 _priceX96) internal view returns (bool _inside) {
        (uint24 _feeSell, uint24 _feeBuy) = HOOK.getFee();
        uint256 _poolPriceX96 = _priceFromSqrt(_sqrtPriceX96);
        uint256 _lowerX96 = FullMath.mulDiv(_priceX96, _ONE_E6 - _feeBuy, _ONE_E6);
        uint256 _upperX96 = FullMath.mulDiv(_priceX96, _ONE_E6, _ONE_E6 - _feeSell);
        _inside = _poolPriceX96 >= _lowerX96 && _poolPriceX96 <= _upperX96;
    }

    /// @notice Reward for a poke: its metered gas plus the fixed overhead at the base fee, plus the L1 data fee
    ///         for the canonical poke calldata, so padding a transaction earns nothing
    /// @param _id Strategy id
    /// @param _gasStart gasleft() on entering the unlock callback
    /// @return _reward Wei owed to the caller before the budget cap
    function _keeperReward(uint256 _id, uint256 _gasStart) internal view returns (uint256 _reward) {
        _reward = _gasReimbursement(_gasStart - gasleft() + POKE_GAS_OVERHEAD);
        if (_L1_GAS_ORACLE.code.length != 0) {
            try IGasPriceOracle(_L1_GAS_ORACLE).getL1Fee(abi.encodeCall(IPoolsmithVault.poke, (_id))) returns (
                uint256 _l1Fee
            ) {
                _reward += _l1Fee;
            } catch {}
        }
    }

    /// @notice Wei owed for an amount of gas at the block's base fee
    /// @param _gasUsed Gas to reimburse
    /// @return _wei Reimbursement
    function _gasReimbursement(uint256 _gasUsed) internal view returns (uint256 _wei) {
        _wei = _gasUsed * block.basefee;
    }

    /*//////////////////////////////////////////////////////////////
                                ORACLE
    //////////////////////////////////////////////////////////////*/

    /// @notice Reads both feeds and combines them into USDC raw units per wei
    /// @return _priceX96 Price, Q96 (0 when either answer is not positive)
    /// @return _fresh True when both feeds updated within their heartbeat
    /// @return _age Staleness of the staler feed, in millionths of its own heartbeat (1e6 = one heartbeat)
    function _readOracle() internal view returns (uint256 _priceX96, bool _fresh, uint256 _age) {
        (int256 _ethUsd, uint256 _ethUpdated) = _readFeed(ETH_USD_FEED);
        (int256 _usdcUsd, uint256 _usdcUpdated) = _readFeed(USDC_USD_FEED);
        if (_ethUsd <= 0 || _usdcUsd <= 0) return (0, false, type(uint256).max);
        uint256 _ethAge = block.timestamp > _ethUpdated ? block.timestamp - _ethUpdated : 0;
        uint256 _usdcAge = block.timestamp > _usdcUpdated ? block.timestamp - _usdcUpdated : 0;
        _fresh = _ethAge <= ETH_USD_HEARTBEAT && _usdcAge <= USDC_USD_HEARTBEAT;
        // Express staleness as the worse of the two, measured in heartbeats of each feed (1e6 = one heartbeat).
        uint256 _ethBeats = _ethAge * _ONE_E6 / ETH_USD_HEARTBEAT;
        uint256 _usdcBeats = _usdcAge * _ONE_E6 / USDC_USD_HEARTBEAT;
        _age = _ethBeats > _usdcBeats ? _ethBeats : _usdcBeats;
        _priceX96 = FullMath.mulDiv(
            uint256(_ethUsd) * _PRICE_NUMERATOR_SCALE, FixedPoint96.Q96, uint256(_usdcUsd) * _PRICE_DENOMINATOR_SCALE
        );
    }

    /// @notice Reads one feed, treating a revert as no answer so a broken feed can never block a withdrawal
    /// @param _feed The feed
    /// @return _answer Latest answer, or 0 when the call reverts
    /// @return _updatedAt When it was updated
    function _readFeed(IAggregatorV3 _feed) internal view returns (int256 _answer, uint256 _updatedAt) {
        try _feed.latestRoundData() returns (uint80, int256 _a, uint256, uint256 _u, uint80) {
            (_answer, _updatedAt) = (_a, _u);
        } catch {}
    }

    /// @notice Whether a stale reading may still price a royalty: for at most one further heartbeat
    /// @param _ageInBeats Staleness from _readOracle, in millionths of a heartbeat
    /// @return _usable True within two heartbeats of the last update
    function _royaltyFallbackUsable(uint256 _ageInBeats) internal pure returns (bool _usable) {
        _usable = _ageInBeats <= 2 * _ONE_E6;
    }

    /// @notice Oracle price as a pool tick
    /// @param _priceX96 Price, Q96
    /// @return _tick Tick at or below the price
    function _oracleTick(uint256 _priceX96) internal pure returns (int24 _tick) {
        _tick = TickMath.getTickAtSqrtPrice(_sqrtPriceFromPrice(_priceX96));
    }

    /*//////////////////////////////////////////////////////////////
                          POOL MANAGER HELPERS
    //////////////////////////////////////////////////////////////*/

    /// @notice Adds liquidity to one of a strategy's positions
    /// @return _amount0 ETH owed for it
    /// @return _amount1 USDC owed for it
    function _addLiquidity(uint256 _id, uint8 _kind, int24 _lower, int24 _upper, uint128 _liquidity)
        internal
        returns (uint256 _amount0, uint256 _amount1)
    {
        if (_liquidity == 0) return (0, 0);
        (BalanceDelta _delta,) = _modify(_id, _kind, _lower, _upper, int256(uint256(_liquidity)));
        _amount0 = uint256(int256(-_delta.amount0()));
        _amount1 = uint256(int256(-_delta.amount1()));
    }

    /// @notice Removes liquidity from one of a strategy's positions (fees must already be collected)
    /// @return _amount0 ETH released
    /// @return _amount1 USDC released
    function _removeLiquidity(uint256 _id, uint8 _kind, int24 _lower, int24 _upper, uint128 _liquidity)
        internal
        returns (uint256 _amount0, uint256 _amount1)
    {
        if (_liquidity == 0) return (0, 0);
        (BalanceDelta _delta,) = _modify(_id, _kind, _lower, _upper, -int256(uint256(_liquidity)));
        _amount0 = uint256(int256(_delta.amount0()));
        _amount1 = uint256(int256(_delta.amount1()));
    }

    /// @notice Collects one position's fees with a zero-liquidity modification
    /// @param _liquidity The position's liquidity; nothing happens when it is 0
    /// @return _fee0 ETH fees
    /// @return _fee1 USDC fees
    function _poke0(uint256 _id, uint8 _kind, int24 _lower, int24 _upper, uint128 _liquidity)
        internal
        returns (uint256 _fee0, uint256 _fee1)
    {
        if (_liquidity == 0) return (0, 0);
        (BalanceDelta _delta,) = _modify(_id, _kind, _lower, _upper, 0);
        _fee0 = uint256(int256(_delta.amount0()));
        _fee1 = uint256(int256(_delta.amount1()));
    }

    /// @notice One modifyLiquidity call on a strategy position
    function _modify(uint256 _id, uint8 _kind, int24 _lower, int24 _upper, int256 _liquidityDelta)
        internal
        returns (BalanceDelta _callerDelta, BalanceDelta _fees)
    {
        (_callerDelta, _fees) = POOL_MANAGER.modifyLiquidity(
            HOOK.poolKey(),
            ModifyLiquidityParams({
                tickLower: _lower,
                tickUpper: _upper,
                liquidityDelta: _liquidityDelta,
                salt: keccak256(abi.encode(_id, _kind))
            }),
            ""
        );
    }

    /// @notice Pays tokens into the PoolManager: ETH from the vault's balance (the caller's msg.value), USDC from
    ///         the payer's allowance
    function _payIn(address _payer, uint256 _amount0, uint256 _amount1) internal {
        if (_amount0 != 0) POOL_MANAGER.settle{value: _amount0}();
        if (_amount1 != 0) {
            Currency _usdc = Currency.wrap(USDC);
            POOL_MANAGER.sync(_usdc);
            IERC20(USDC).safeTransferFrom(_payer, address(POOL_MANAGER), _amount1);
            POOL_MANAGER.settle();
        }
    }

    /// @notice Sends tokens out of the PoolManager to a recipient
    function _payOut(address _recipient, uint256 _amount0, uint256 _amount1) internal {
        if (_amount0 != 0) POOL_MANAGER.take(Currency.wrap(address(0)), _recipient, _amount0);
        if (_amount1 != 0) POOL_MANAGER.take(Currency.wrap(USDC), _recipient, _amount1);
    }

    /// @notice Nets each currency's open delta against the vault's ERC-6909 claims, minting what is owed to the
    ///         vault and burning what it owes, so every unlock closes with zero delta
    function _netClaims() internal {
        _netClaim(Currency.wrap(address(0)));
        _netClaim(Currency.wrap(USDC));
    }

    /// @notice Nets one currency's delta against claims
    function _netClaim(Currency _currency) internal {
        int256 _delta = POOL_MANAGER.currencyDelta(address(this), _currency);
        if (_delta > 0) POOL_MANAGER.mint(address(this), _currency.toId(), uint256(_delta));
        else if (_delta < 0) POOL_MANAGER.burn(address(this), _currency.toId(), uint256(-_delta));
    }

    /*//////////////////////////////////////////////////////////////
                             SHARED LOGIC
    //////////////////////////////////////////////////////////////*/

    /// @notice Common path of deposit and depositFor
    function _deposit(DepositParams memory _p) internal returns (uint256 _shares, uint256 _amount0, uint256 _amount1) {
        Strategy storage _s = _requireStrategy(_p.strategyId);
        if (_s.retired) revert PoolsmithVault_Retired();
        bytes memory _out = POOL_MANAGER.unlock(abi.encode(Action.Deposit, abi.encode(_p)));
        DepositTotals memory _totals = abi.decode(_out, (DepositTotals));
        (_shares, _amount0, _amount1) = (_totals.shares, _totals.amount0, _totals.amount1);
        if (_p.max0 > _amount0) _sendEth(msg.sender, _p.max0 - _amount0);
    }

    /// @notice Common path of withdraw and withdrawFor
    function _withdraw(WithdrawParams memory _p) internal returns (WithdrawResult memory _result) {
        _requireStrategy(_p.strategyId);
        bytes memory _out = POOL_MANAGER.unlock(abi.encode(Action.Withdraw, abi.encode(_p)));
        _result = abi.decode(_out, (WithdrawResult));
    }

    /// @notice Checks and consumes a zapper authorisation
    function _useAuthorization(
        address _signer,
        address _zapper,
        uint256 _nonce,
        uint256 _deadline,
        bytes32 _structHash,
        bytes calldata _signature
    ) internal {
        if (msg.sender != _zapper || block.timestamp > _deadline || nonceUsed[_signer][_nonce]) {
            revert PoolsmithVault_InvalidAuthorization();
        }
        if (!SignatureCheckerLib.isValidSignatureNowCalldata(_signer, _hashTypedData(_structHash), _signature)) {
            revert PoolsmithVault_InvalidAuthorization();
        }
        nonceUsed[_signer][_nonce] = true;
    }

    /// @notice Validates a strategy's rules
    function _validateConfig(StrategyConfig calldata _c) internal view {
        if (
            _c.halfWidth <= 0 || _c.halfWidth % _TICK_SPACING != 0 || _c.halfWidth >= _MAX_TICK
                || _c.trigger < _TICK_SPACING || _c.maxRebalancesPerDay == 0 || _c.floorShareE6 == 0
                || _c.floorShareE6 > _ONE_E6 || _c.keeperShareE6 >= _ONE_E6 || _c.royaltyE6 > _ONE_E6
        ) revert PoolsmithVault_InvalidConfig();
    }

    /// @notice Loads a strategy, reverting when it does not exist
    function _requireStrategy(uint256 _strategyId) internal view returns (Strategy storage _s) {
        _s = _strategies[_strategyId];
        if (_s.smith == address(0)) revert PoolsmithVault_UnknownStrategy();
    }

    /// @notice EIP-712 domain name and version
    function _domainNameAndVersion() internal pure override returns (string memory _name, string memory _version) {
        (_name, _version) = ("Poolsmith", "1");
    }

    /// @notice Reverts unless the PoolManager is calling
    function _onlyPoolManager() internal view {
        if (msg.sender != address(POOL_MANAGER)) revert PoolsmithVault_NotPoolManager();
    }

    /// @notice Sends native ETH
    function _sendEth(address _to, uint256 _amount) internal {
        (bool _ok,) = _to.call{value: _amount}("");
        if (!_ok) revert PoolsmithVault_EthTransferFailed();
    }

    /// @notice Balance of a token (address(0) for ETH)
    function _balanceOf(address _token, address _owner) internal view returns (uint256 _balance) {
        _balance = _token == address(0) ? _owner.balance : IERC20(_token).balanceOf(_owner);
    }

    /*//////////////////////////////////////////////////////////////
                               MATHS
    //////////////////////////////////////////////////////////////*/

    /// @notice Liquidity slice rounded up
    function _sliceUp(uint128 _liquidity, uint256 _shares, uint256 _supply) internal pure returns (uint128 _slice) {
        _slice = FullMath.mulDivRoundingUp(_liquidity, _shares, _supply).toUint128();
    }

    /// @notice One less than x, floored at 0, so v4's round-up of owed amounts never exceeds what is available
    function _lessOne(uint256 _x) internal pure returns (uint256 _y) {
        _y = _x == 0 ? 0 : _x - 1;
    }

    /// @notice Price from a sqrt price: (sqrtP)^2 / 2^96
    function _priceFromSqrt(uint160 _sqrtPriceX96) internal pure returns (uint256 _priceX96) {
        _priceX96 = FullMath.mulDiv(_sqrtPriceX96, _sqrtPriceX96, FixedPoint96.Q96);
    }

    /// @notice Sqrt price from a price: sqrt(P x 2^96), clamped to v4's valid range
    function _sqrtPriceFromPrice(uint256 _priceX96) internal pure returns (uint160 _sqrtPriceX96) {
        uint256 _root = FixedPointMathLib.sqrt(FullMath.mulDiv(_priceX96, FixedPoint96.Q96, 1));
        if (_root < TickMath.MIN_SQRT_PRICE) _root = TickMath.MIN_SQRT_PRICE;
        if (_root >= TickMath.MAX_SQRT_PRICE) _root = TickMath.MAX_SQRT_PRICE - 1;
        _sqrtPriceX96 = uint160(_root);
    }

    /// @notice Rounds a tick down to the pool's tick spacing
    function _floorToSpacing(int24 _tick) internal view returns (int24 _rounded) {
        int24 _compressed = _tick / _TICK_SPACING;
        if (_tick < 0 && _tick % _TICK_SPACING != 0) _compressed--;
        _rounded = _compressed * _TICK_SPACING;
    }

    /// @notice Larger of two ticks
    function _maxTick(int24 _a, int24 _b) internal pure returns (int24 _max) {
        _max = _a > _b ? _a : _b;
    }

    /// @notice Smaller of two ticks
    function _minTick(int24 _a, int24 _b) internal pure returns (int24 _min) {
        _min = _a < _b ? _a : _b;
    }
}
