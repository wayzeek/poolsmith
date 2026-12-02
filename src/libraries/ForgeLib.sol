// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {IPoolsmithVault} from "../interfaces/IPoolsmithVault.sol";

/// @title ForgeLib
/// @notice Validates a new strategy's rules and records it in the vault's books
/// @dev Deployed as an external library to keep the vault under the contract size limit. Runs by delegatecall, so
///      it writes the vault's own storage and emits the vault's events
library ForgeLib {
    /// @notice 100% in millionths
    uint256 internal constant _ONE_E6 = 1e6;

    /// @notice Checks a strategy's rules, then records the strategy and announces it
    /// @param _strategies The vault's strategies by id
    /// @param _firstWithHallmark The vault's first strategy id per hallmark
    /// @param _config The strategy's rules
    /// @param _id The new strategy's id
    /// @param _parent The strategy this one forks, or zero
    /// @param _seed1 The USDC seed, which with the ETH sent must be non-zero
    /// @param _name The strategy's name, announced in the event only
    /// @param _tickSpacing The pool's tick spacing
    /// @param _maxTick The pool's highest usable tick
    function record(
        mapping(uint256 => IPoolsmithVault.Strategy) storage _strategies,
        mapping(bytes32 => uint256) storage _firstWithHallmark,
        IPoolsmithVault.StrategyConfig calldata _config,
        uint256 _id,
        uint256 _parent,
        uint256 _seed1,
        string calldata _name,
        int24 _tickSpacing,
        int24 _maxTick
    ) external {
        if (
            _config.halfWidth <= 0 || _config.halfWidth % _tickSpacing != 0 || _config.halfWidth >= _maxTick
                || _config.trigger < _tickSpacing || _config.maxRebalancesPerDay == 0 || _config.floorShareE6 == 0
                || _config.floorShareE6 > _ONE_E6 || _config.keeperShareE6 >= _ONE_E6 || _config.royaltyE6 > _ONE_E6
        ) revert IPoolsmithVault.PoolsmithVault_InvalidConfig();
        if (_parent != 0) {
            if (_parent >= _id) revert IPoolsmithVault.PoolsmithVault_UnknownStrategy();
            if (_strategies[_parent].smith != msg.sender) revert IPoolsmithVault.PoolsmithVault_NotSmith();
        }

        if (msg.value == 0 || _seed1 == 0) revert IPoolsmithVault.PoolsmithVault_InsufficientAmount();

        bytes32 _hallmark = keccak256(abi.encode(_config));
        bool _isCopy = _firstWithHallmark[_hallmark] != 0;
        if (!_isCopy) _firstWithHallmark[_hallmark] = _id;

        IPoolsmithVault.Strategy storage _s = _strategies[_id];
        _s.smith = msg.sender;
        _s.parent = uint64(_parent);
        _s.forgedAt = uint64(block.timestamp);
        _s.isCopy = _isCopy;
        _s.hallmark = _hallmark;
        _s.config = _config;

        emit IPoolsmithVault.StrategyForged(_id, msg.sender, _parent, _hallmark, _isCopy, _config, _name);
    }
}
