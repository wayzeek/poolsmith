// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {SafeCast} from "@uniswap/v4-core/src/libraries/SafeCast.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";

import {VolatileFeeConfig, VolatileFeeState} from "../vendor/uniswap-volatile/interfaces/IVolatileFeeConfiguration.sol";
import {RelativeMove} from "../vendor/uniswap-volatile/libraries/RelativeMoveLibrary.sol";
import {VolatileFeeCalculation} from "../vendor/uniswap-volatile/libraries/VolatileFeeCalculation.sol";

import {IPoolsmithHook} from "../interfaces/IPoolsmithHook.sol";
import {IPoolsmithVault} from "../interfaces/IPoolsmithVault.sol";
import {AutopilotLib} from "../libraries/AutopilotLib.sol";

/// @title PoolsmithHook
/// @notice Hook of Poolsmith's single ETH/USDC dynamic-fee pool. Only the vault can initialise the pool and add or
///         remove liquidity, donations always revert, and every swap is priced by Uniswap Labs' VolatilePair fee
///         engine. A swap can also carry strategy ids in its hookData, and `afterSwap` then asks the vault to
///         re-centre them and pays the swapper for the gas. Every setting is fixed at construction; there is no
///         owner, no setter and no upgrade path.
/// @dev The fee maths is vendored unmodified from Uniswap/v4-hooks-public (MIT). Upstream wraps it in an
///      upgradeable, role-gated multi-pool hook; the per-block state machine below (`_loadTopOfBlockState`,
///      `_getFee`) and the config checks in the constructor follow `VolatilePairHook` and
///      `VolatileFeeConfiguration` from that repo, reduced to one pool with immutable settings.
contract PoolsmithHook is IHooks, IPoolsmithHook {
    using LPFeeLibrary for uint24;
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;
    using SafeCast for uint256;

    /// @inheritdoc IPoolsmithHook
    /// @dev The sum of the vault's pre-loop reads, one capped rebalance, the settle reserve and the post reserve, all
    ///      in AutopilotLib. A swap with less than this left cannot finish even one rebalance and takes the plain path
    uint256 public constant AUTOPILOT_MIN_GAS = AutopilotLib.MIN_GAS;
    /// @inheritdoc IPoolsmithHook
    /// @dev The router's settlement budget: see AutopilotLib.POST_RESERVE for what it assumes
    uint256 public constant AUTOPILOT_POST_RESERVE = AutopilotLib.POST_RESERVE;

    /// @inheritdoc IPoolsmithHook
    IPoolManager public immutable POOL_MANAGER;
    /// @inheritdoc IPoolsmithHook
    address public immutable VAULT;
    /// @inheritdoc IPoolsmithHook
    address public immutable USDC;
    /// @inheritdoc IPoolsmithHook
    int24 public immutable TICK_SPACING;
    /// @inheritdoc IPoolsmithHook
    uint256 public immutable MAX_TEMP_FEE_BLOCK_GAP;

    /// @notice Fee engine settings, stored as immutables because they never change
    uint24 internal immutable _RESTING_SPREAD_E6;
    uint24 internal immutable _BACKRUN_CAPTURE_FRACTION_E6;
    uint24 internal immutable _MID_FADE_RATE_E6;
    uint24 internal immutable _MAX_MID_FADE_E6;
    uint24 internal immutable _SKEW_RATE_E6;
    uint24 internal immutable _MAX_SKEW_STEP_E6;
    uint24 internal immutable _MAX_SKEW_E6;
    uint24 internal immutable _BACKRUN_THRESHOLD_E6;
    uint24 internal immutable _RESTORE_FRACTION_E6;
    uint24 internal immutable _RESTORE_THRESHOLD_E6;

    /// @notice Id of the one pool this hook serves, cached so each swap does not re-hash the key
    PoolId internal immutable _POOL_ID;

    /// @notice The fee engine's rolling state: block open price, permanent skew and the one-block backrun charge
    VolatileFeeState internal _feeState;

    /// @notice Restricts PoolManager callbacks to the PoolManager
    modifier onlyPoolManager() {
        _onlyPoolManager();
        _;
    }

    /// @notice Deploys the hook with every setting fixed for its lifetime
    /// @dev The deployment address must carry exactly the permission flags below (mine it with HookMiner)
    /// @param _poolManager Uniswap v4 PoolManager
    /// @param _vault The Poolsmith vault, deployed right after this hook at a predicted address
    /// @param _usdc Token1 of the pool
    /// @param _tickSpacing Tick spacing of the pool
    /// @param _maxTempFeeBlockGap Blocks after the previous block open at which the backrun charge still applies
    /// @param _config Fee engine settings, checked with the fee engine's own rules
    constructor(
        IPoolManager _poolManager,
        address _vault,
        address _usdc,
        int24 _tickSpacing,
        uint256 _maxTempFeeBlockGap,
        VolatileFeeConfig memory _config
    ) {
        _validateFeeConfig(_config);
        if (_maxTempFeeBlockGap == 0) revert PoolsmithHook_InvalidFeeConfig();

        POOL_MANAGER = _poolManager;
        VAULT = _vault;
        USDC = _usdc;
        TICK_SPACING = _tickSpacing;
        MAX_TEMP_FEE_BLOCK_GAP = _maxTempFeeBlockGap;

        _RESTING_SPREAD_E6 = _config.restingSpreadE6;
        _BACKRUN_CAPTURE_FRACTION_E6 = _config.backrunCaptureFractionE6;
        _MID_FADE_RATE_E6 = _config.midFadeRateE6;
        _MAX_MID_FADE_E6 = _config.maxMidFadeE6;
        _SKEW_RATE_E6 = _config.skewRateE6;
        _MAX_SKEW_STEP_E6 = _config.maxSkewStepE6;
        _MAX_SKEW_E6 = _config.maxSkewE6;
        _BACKRUN_THRESHOLD_E6 = _config.backrunThresholdE6;
        _RESTORE_FRACTION_E6 = _config.restoreFractionE6;
        _RESTORE_THRESHOLD_E6 = _config.restoreThresholdE6;

        _POOL_ID = poolKey().toId();

        // Neutral skew: the ask gets half the spread rounded down, the bid the remainder (as upstream).
        _feeState.askPermFeeE6 = _config.restingSpreadE6 / 2;

        Hooks.validateHookPermissions(IHooks(address(this)), getHookPermissions());
    }

    /// @notice The callbacks this hook registers
    /// @return _permissions beforeInitialize, beforeAddLiquidity, beforeRemoveLiquidity, beforeSwap, afterSwap,
    ///         afterSwapReturnDelta, beforeDonate
    function getHookPermissions() public pure returns (Hooks.Permissions memory _permissions) {
        _permissions.beforeInitialize = true;
        _permissions.beforeAddLiquidity = true;
        _permissions.beforeRemoveLiquidity = true;
        _permissions.beforeSwap = true;
        _permissions.afterSwap = true;
        _permissions.afterSwapReturnDelta = true;
        _permissions.beforeDonate = true;
    }

    /*//////////////////////////////////////////////////////////////
                                 VIEWS
    //////////////////////////////////////////////////////////////*/

    /// @inheritdoc IPoolsmithHook
    function poolKey() public view returns (PoolKey memory _key) {
        _key = PoolKey({
            currency0: Currency.wrap(address(0)),
            currency1: Currency.wrap(USDC),
            fee: LPFeeLibrary.DYNAMIC_FEE_FLAG,
            tickSpacing: TICK_SPACING,
            hooks: IHooks(address(this))
        });
    }

    /// @inheritdoc IPoolsmithHook
    function poolId() public view returns (PoolId _id) {
        _id = _POOL_ID;
    }

    /// @inheritdoc IPoolsmithHook
    function feeConfig() public view returns (VolatileFeeConfig memory _config) {
        _config = VolatileFeeConfig({
            restingSpreadE6: _RESTING_SPREAD_E6,
            backrunCaptureFractionE6: _BACKRUN_CAPTURE_FRACTION_E6,
            midFadeRateE6: _MID_FADE_RATE_E6,
            maxMidFadeE6: _MAX_MID_FADE_E6,
            skewRateE6: _SKEW_RATE_E6,
            maxSkewStepE6: _MAX_SKEW_STEP_E6,
            maxSkewE6: _MAX_SKEW_E6,
            backrunThresholdE6: _BACKRUN_THRESHOLD_E6,
            restoreFractionE6: _RESTORE_FRACTION_E6,
            restoreThresholdE6: _RESTORE_THRESHOLD_E6
        });
    }

    /// @notice The fee engine's stored state
    /// @return _state Block, block-open price, ask permanent fee, backrun charge and its side
    function feeState() external view returns (VolatileFeeState memory _state) {
        _state = _feeState;
    }

    /// @inheritdoc IPoolsmithHook
    function getFee() external view returns (uint24 _feeE6ZeroForOne, uint24 _feeE6OneForZero) {
        VolatileFeeConfig memory _config = feeConfig();
        (VolatileFeeState memory _state, uint160 _sqrtPriceX96,) = _loadTopOfBlockState(_config);
        _feeE6ZeroForOne = _getFee(_state, _config, _sqrtPriceX96, true);
        _feeE6OneForZero = _getFee(_state, _config, _sqrtPriceX96, false);
    }

    /*//////////////////////////////////////////////////////////////
                               CALLBACKS
    //////////////////////////////////////////////////////////////*/

    /// @inheritdoc IHooks
    /// @dev PoolManager.initialize is public and passes its caller here, so without this check anyone could
    ///      initialise the pool first at a price of their choosing
    function beforeInitialize(address _sender, PoolKey calldata _key, uint160)
        external
        view
        onlyPoolManager
        returns (bytes4)
    {
        if (_sender != VAULT) revert PoolsmithHook_NotVault();
        if (PoolId.unwrap(_key.toId()) != PoolId.unwrap(_POOL_ID)) revert PoolsmithHook_WrongPool();
        return IHooks.beforeInitialize.selector;
    }

    /// @inheritdoc IHooks
    function beforeAddLiquidity(address _sender, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        external
        view
        onlyPoolManager
        returns (bytes4)
    {
        if (_sender != VAULT) revert PoolsmithHook_NotVault();
        return IHooks.beforeAddLiquidity.selector;
    }

    /// @inheritdoc IHooks
    function beforeRemoveLiquidity(address _sender, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        external
        view
        onlyPoolManager
        returns (bytes4)
    {
        if (_sender != VAULT) revert PoolsmithHook_NotVault();
        return IHooks.beforeRemoveLiquidity.selector;
    }

    /// @inheritdoc IHooks
    function beforeDonate(address, PoolKey calldata, uint256, uint256, bytes calldata)
        external
        view
        onlyPoolManager
        returns (bytes4)
    {
        revert PoolsmithHook_DonationsDisabled();
    }

    /// @inheritdoc IHooks
    /// @dev Follows VolatilePairHook._beforeSwap: roll the state forward on a block's first swap, then charge the
    ///      direction's fee, escalated by how far this block has already moved the price
    function beforeSwap(address, PoolKey calldata, SwapParams calldata _params, bytes calldata)
        external
        onlyPoolManager
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        VolatileFeeConfig memory _config = feeConfig();
        (VolatileFeeState memory _state, uint160 _sqrtPriceX96, bool _isNewBlock) = _loadTopOfBlockState(_config);

        if (_isNewBlock) {
            _feeState = _state;
            emit FeeStateUpdated(
                _state.blockNumber,
                _state.sqrtPriceTopX96,
                _state.askPermFeeE6,
                _config.restingSpreadE6 - _state.askPermFeeE6,
                _state.tempFeeE6,
                _state.tempOnBid
            );
        }

        uint24 _feeE6 = _getFee(_state, _config, _sqrtPriceX96, _params.zeroForOne);
        return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, _feeE6 | LPFeeLibrary.OVERRIDE_FEE_FLAG);
    }

    /// @inheritdoc IHooks
    function afterInitialize(address, PoolKey calldata, uint160, int24) external pure returns (bytes4) {
        revert PoolsmithHook_NotImplemented();
    }

    /// @inheritdoc IHooks
    function afterAddLiquidity(
        address,
        PoolKey calldata,
        ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert PoolsmithHook_NotImplemented();
    }

    /// @inheritdoc IHooks
    function afterRemoveLiquidity(
        address,
        PoolKey calldata,
        ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert PoolsmithHook_NotImplemented();
    }

    /// @inheritdoc IHooks
    /// @dev Autopilot. hookData of 32 to MAX_CANDIDATES x 32 bytes whole words is that many strategy ids packed back
    ///      to back; anything else (including nothing) is an ordinary swap and costs one length check. With ids and enough gas left
    ///      the vault is asked to re-centre the due ones and moves the reward to this hook as ERC-6909 claims, which
    ///      are burned here and handed to the swapper by returning a negative unspecified delta (the swap's own
    ///      output, or a smaller input for an exact-output swap). Every failure of the vault is caught: autopilot can
    ///      only add to a swap, never revert it.
    function afterSwap(
        address _sender,
        PoolKey calldata,
        SwapParams calldata _params,
        BalanceDelta _delta,
        bytes calldata _hookData
    ) external onlyPoolManager returns (bytes4, int128) {
        uint256 _length = _hookData.length;
        if (
            _length == 0 || _length % 32 != 0 || _length > AutopilotLib.MAX_CANDIDATES * 32
                || gasleft() < AUTOPILOT_MIN_GAS
        ) {
            return (IHooks.afterSwap.selector, 0);
        }

        uint256[] memory _ids = new uint256[](_length / 32);
        for (uint256 _i; _i < _ids.length; _i++) {
            _ids[_i] = uint256(bytes32(_hookData[_i * 32:_i * 32 + 32]));
        }
        // The unspecified currency is the output of an exact-input swap and the input of an exact-output one.
        bool _rewardInCurrency0 = (_params.amountSpecified < 0) != _params.zeroForOne;
        // The reward may not exceed that amount, so it never turns what the swapper pays into a receipt or back.
        int128 _unspecified = _rewardInCurrency0 ? _delta.amount0() : _delta.amount1();
        uint256 _maxReward = _unspecified < 0 ? uint256(uint128(-_unspecified)) : uint256(uint128(_unspecified));

        uint256 _reward;
        try IPoolsmithVault(VAULT).onSwap{gas: gasleft() - AUTOPILOT_POST_RESERVE}(
            _sender, _ids, _rewardInCurrency0, _maxReward
        ) returns (
            uint256 _paid
        ) {
            _reward = _paid;
        } catch {
            emit AutopilotFailed(_sender);
            return (IHooks.afterSwap.selector, 0);
        }
        if (_reward == 0) return (IHooks.afterSwap.selector, 0);

        // The vault moved `_reward` claims here; turning them into a delta owed to the swapper nets this hook to zero.
        Currency _currency = _rewardInCurrency0 ? Currency.wrap(address(0)) : Currency.wrap(USDC);
        POOL_MANAGER.burn(address(this), _currency.toId(), _reward);
        emit AutopilotSettled(_sender, _reward, _rewardInCurrency0);
        return (IHooks.afterSwap.selector, -_reward.toInt128());
    }

    /// @inheritdoc IHooks
    function afterDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        revert PoolsmithHook_NotImplemented();
    }

    /*//////////////////////////////////////////////////////////////
                               INTERNALS
    //////////////////////////////////////////////////////////////*/

    /// @notice Loads the fee state, advancing it in memory to this block's skew and backrun charge
    /// @dev Follows VolatilePairHook._loadTopOfBlockState. On a new block it steps the permanent skew and prices
    ///      the backrun charge from the move since the previous open, dropping the charge when that open is more
    ///      than MAX_TEMP_FEE_BLOCK_GAP blocks old
    /// @param _config Fee engine settings
    /// @return _state Fee state for this block
    /// @return _sqrtPriceX96 Current pool price
    /// @return _isNewBlock True on the first swap of a new block
    function _loadTopOfBlockState(VolatileFeeConfig memory _config)
        internal
        view
        returns (VolatileFeeState memory _state, uint160 _sqrtPriceX96, bool _isNewBlock)
    {
        _state = _feeState;
        (_sqrtPriceX96,,,) = POOL_MANAGER.getSlot0(_POOL_ID);
        uint40 _currentBlock = uint40(block.number);

        if (_currentBlock <= _state.blockNumber) return (_state, _sqrtPriceX96, false);

        if (_state.sqrtPriceTopX96 != 0) {
            RelativeMove _blockPriceImpact = VolatileFeeCalculation.relativeMove(_sqrtPriceX96, _state.sqrtPriceTopX96);
            (_state.askPermFeeE6, _state.tempFeeE6, _state.tempOnBid) =
                VolatileFeeCalculation.newPermAndTempFee(_config, _state.askPermFeeE6, _blockPriceImpact);
            if (_currentBlock - _state.blockNumber > MAX_TEMP_FEE_BLOCK_GAP) _state.tempFeeE6 = 0;
        }
        _state.sqrtPriceTopX96 = _sqrtPriceX96;
        _state.blockNumber = _currentBlock;
        _isNewBlock = true;
    }

    /// @notice Fee one swap direction pays: the block baseline, escalated by the in-block displacement
    /// @dev Follows VolatilePairHook._getFee. Never reads the swap amount
    /// @param _state Fee state for this block
    /// @param _config Fee engine settings
    /// @param _sqrtPriceX96 Current pool price
    /// @param _zeroForOne Swap direction
    /// @return _feeE6 Fee in millionths, clamped to the engine's maximum
    function _getFee(
        VolatileFeeState memory _state,
        VolatileFeeConfig memory _config,
        uint160 _sqrtPriceX96,
        bool _zeroForOne
    ) internal pure returns (uint24 _feeE6) {
        RelativeMove _displacement = VolatileFeeCalculation.relativeMove(_sqrtPriceX96, _state.sqrtPriceTopX96);
        uint24 _baselineFeeE6 = VolatileFeeCalculation.baselineFee(_state, _config.restingSpreadE6, _zeroForOne);

        if (_zeroForOne == _displacement.increased()) {
            _feeE6 = VolatileFeeCalculation.displacementBackrunFee(
                _baselineFeeE6, _displacement, _config.backrunCaptureFractionE6
            );
        } else {
            _feeE6 = VolatileFeeCalculation.displacementContinuingFee(
                _baselineFeeE6, _displacement, _config.midFadeRateE6, _config.maxMidFadeE6
            );
        }
    }

    /// @notice Reverts unless the PoolManager is calling
    function _onlyPoolManager() internal view {
        if (msg.sender != address(POOL_MANAGER)) revert PoolsmithHook_NotPoolManager();
    }

    /// @notice Applies the fee engine's own configuration checks (VolatileFeeConfiguration._updateFeeConfig)
    /// @param _config Fee engine settings
    function _validateFeeConfig(VolatileFeeConfig memory _config) internal pure {
        uint256 _maxFee = VolatileFeeCalculation.MAX_FEE_E6;
        uint256 _one = VolatileFeeCalculation.ONE_E6;
        uint256 _spread = _config.restingSpreadE6;
        uint256 _maxSkew = _config.maxSkewE6;
        if (
            _spread == 0 || _spread > 2 * _maxFee || _config.backrunCaptureFractionE6 > _one || _maxSkew > _spread
                || 2 * _maxSkew < _spread || _maxSkew > _maxFee || _config.maxSkewStepE6 > 2 * _maxSkew - _spread
                || _config.maxMidFadeE6 > _maxFee || _config.restoreFractionE6 > _one
                || _config.backrunThresholdE6 >= _one || _config.restoreThresholdE6 >= _one
        ) revert PoolsmithHook_InvalidFeeConfig();
    }
}
