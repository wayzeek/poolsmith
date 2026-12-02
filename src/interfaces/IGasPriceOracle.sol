// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

/// @title IGasPriceOracle
/// @notice The OP-stack predeploy (0x420000000000000000000000000000000000000F) that quotes the L1 data fee
interface IGasPriceOracle {
    /// @notice L1 data fee, in wei, for a transaction with this calldata
    /// @param _data Unsigned, RLP-encoded transaction data; Poolsmith passes the canonical poke calldata
    function getL1Fee(bytes memory _data) external view returns (uint256 _fee);
}
