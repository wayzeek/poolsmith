// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

import {PoolsmithZapper} from "../src/contracts/PoolsmithZapper.sol";
import {IPoolsmithVault} from "../src/interfaces/IPoolsmithVault.sol";
import {IPoolsmithZapper} from "../src/interfaces/IPoolsmithZapper.sol";

/// @title DeployZapper
/// @notice Deploys a new zapper pinned to the same vault and the same outside pool as the one in the deployment file,
///         and points the file's `zapper` at it. The old zapper stays where it is, unused: the vault does not
///         whitelist zappers, and an authorisation names the one zapper that may spend it
/// @dev Dry run: forge script script/DeployZapper.s.sol --rpc-url unichain_sepolia --sender <address>
///      Broadcast: the same with --account <keystore> --broadcast. Only a broadcast rewrites the deployment file, and
///      only its `zapper` field. DEPLOYMENT_FILE is optional (default deployments/unichain-sepolia.json)
contract DeployZapper is Script {
    function run() external returns (PoolsmithZapper _zapper) {
        string memory _file = vm.envOr("DEPLOYMENT_FILE", string("deployments/unichain-sepolia.json"));
        string memory _dep = vm.readFile(_file);
        IPoolsmithVault _vault = IPoolsmithVault(vm.parseJsonAddress(_dep, ".vault"));
        IPoolsmithZapper _old = IPoolsmithZapper(vm.parseJsonAddress(_dep, ".zapper"));
        // The pool is read from the live zapper, so the new one cannot drift from it.
        PoolKey memory _outside = _old.outsideKey();

        vm.startBroadcast();
        _zapper = deploy(_vault, _outside);
        vm.stopBroadcast();

        // A dry run never overwrites the live deployment's file.
        if (vm.isContext(VmSafe.ForgeContext.ScriptBroadcast)) record(_file, address(_zapper));

        console.log("Old zapper", address(_old));
        console.log("PoolsmithZapper", address(_zapper));
    }

    /// @notice Deploys the zapper and checks it is bound to what was asked. Sends from whoever calls it, so the script
    ///         calls it inside its broadcast and a test calls it directly
    function deploy(IPoolsmithVault _vault, PoolKey memory _outside) public returns (PoolsmithZapper _zapper) {
        _zapper = new PoolsmithZapper(_vault, _outside);
        require(address(_zapper.VAULT()) == address(_vault), "vault");
        require(keccak256(abi.encode(_zapper.outsideKey())) == keccak256(abi.encode(_outside)), "pool");
    }

    /// @notice Sets the file's `zapper` and leaves every other field as it is
    function record(string memory _file, address _zapper) public {
        vm.writeJson(string.concat('"', vm.toString(_zapper), '"'), _file, ".zapper");
    }
}
