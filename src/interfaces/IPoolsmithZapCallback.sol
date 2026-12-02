// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

/// @title IPoolsmithZapCallback
/// @notice Called by the vault on a zapper after paying a withdrawal to it, so the zapper can swap the payout into
///         one token for the recipient. The vault checks the recipient's balance afterwards
interface IPoolsmithZapCallback {
    /// @notice Swap the payout the vault just sent into `_outputToken` and send it to `_recipient`
    /// @param _amount0 ETH the vault sent to the zapper
    /// @param _amount1 USDC the vault sent to the zapper
    /// @param _outputToken Token the recipient wants (address(0) for ETH)
    /// @param _recipient Who receives the output
    /// @param _zapData Routing data supplied by the caller of withdrawFor
    function onPoolsmithWithdraw(
        uint256 _amount0,
        uint256 _amount1,
        address _outputToken,
        address _recipient,
        bytes calldata _zapData
    ) external;
}
