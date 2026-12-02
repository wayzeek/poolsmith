// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {SignatureCheckerLib} from "solady/utils/SignatureCheckerLib.sol";

import {IPoolsmithVault} from "../interfaces/IPoolsmithVault.sol";

/// @title AuthLib
/// @notice Hashes and checks the EIP-712 authorisations a zapper presents on behalf of a user
/// @dev Deployed as an external library to keep the vault under the contract size limit. The vault applies its own
///      EIP-712 domain to the struct hash, since the domain separator belongs to the vault
library AuthLib {
    /// @notice EIP-712 type hash of a deposit authorisation
    bytes32 internal constant DEPOSIT_TYPEHASH = keccak256(
        "DepositAuthorization(uint256 strategyId,address zapper,address inputToken,uint256 maxSpend,uint256 minAmount0,uint256 minAmount1,uint256 nonce,uint256 deadline)"
    );
    /// @notice EIP-712 type hash of a withdrawal authorisation
    bytes32 internal constant WITHDRAW_TYPEHASH = keccak256(
        "WithdrawAuthorization(uint256 strategyId,uint256 shares,address outputToken,uint256 minOut,address recipient,address zapper,uint256 nonce,uint256 deadline)"
    );

    /// @notice Struct hash of a deposit authorisation
    /// @param _auth The authorisation
    /// @return _structHash The EIP-712 struct hash
    function depositHash(IPoolsmithVault.DepositAuthorization calldata _auth)
        external
        pure
        returns (bytes32 _structHash)
    {
        _structHash = keccak256(
            abi.encode(
                DEPOSIT_TYPEHASH,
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
    }

    /// @notice Struct hash of a withdrawal authorisation
    /// @param _auth The authorisation
    /// @return _structHash The EIP-712 struct hash
    function withdrawHash(IPoolsmithVault.WithdrawAuthorization calldata _auth)
        external
        pure
        returns (bytes32 _structHash)
    {
        _structHash = keccak256(
            abi.encode(
                WITHDRAW_TYPEHASH,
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
    }

    /// @notice Checks an authorisation is addressed to the caller, unexpired, unused and signed, then marks its nonce used
    /// @param _nonceUsed The vault's used-nonce ledger
    /// @param _signer The account that signed
    /// @param _zapper The zapper the authorisation names, which must be the caller
    /// @param _nonce The authorisation's nonce
    /// @param _deadline Last timestamp the authorisation is valid at
    /// @param _digest The EIP-712 digest the signer signed
    /// @param _signature The signature over the digest
    function consume(
        mapping(address => mapping(uint256 => bool)) storage _nonceUsed,
        address _signer,
        address _zapper,
        uint256 _nonce,
        uint256 _deadline,
        bytes32 _digest,
        bytes calldata _signature
    ) external {
        if (msg.sender != _zapper || block.timestamp > _deadline || _nonceUsed[_signer][_nonce]) {
            revert IPoolsmithVault.PoolsmithVault_InvalidAuthorization();
        }
        if (!SignatureCheckerLib.isValidSignatureNowCalldata(_signer, _digest, _signature)) {
            revert IPoolsmithVault.PoolsmithVault_InvalidAuthorization();
        }
        _nonceUsed[_signer][_nonce] = true;
    }
}
