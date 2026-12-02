// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

import {PoolsmithZapper} from "../../src/contracts/PoolsmithZapper.sol";
import {IPoolsmithZapper} from "../../src/interfaces/IPoolsmithZapper.sol";
import {DeployZapper} from "../../script/DeployZapper.s.sol";
import {IntegrationBase} from "./IntegrationBase.sol";

/// @notice The zapper-redeploy script: it binds the new zapper to the same vault and pool, and rewrites only `zapper`
contract DeployZapperTest is IntegrationBase {
    string internal constant FILE = "deployments/test-deploy-zapper.json";

    DeployZapper internal script;
    PoolKey internal outside;

    function setUp() public override {
        super.setUp();
        script = new DeployZapper();
        outside = PoolKey({
            currency0: Currency.wrap(address(0)),
            currency1: Currency.wrap(address(usdc)),
            fee: 450,
            tickSpacing: 10,
            hooks: IHooks(address(0))
        });
    }

    function test_deploy_bindsTheNewZapperToTheSameVaultAndPool() public {
        PoolsmithZapper _old = new PoolsmithZapper(vault, outside);
        PoolsmithZapper _new = script.deploy(vault, _old.outsideKey());
        assertTrue(address(_new) != address(_old), "a new contract");
        assertEq(address(_new.VAULT()), address(_old.VAULT()));
        assertEq(keccak256(abi.encode(_new.outsideKey())), keccak256(abi.encode(_old.outsideKey())));
    }

    function test_record_rewritesOnlyTheZapperField() public {
        vm.writeFile(
            FILE,
            '{"chainId":1301,"usdc":"0x31d0220469e10c4E71834a79b1f276d740d3768F","vault":"0xaD9a595021630A5FabBc381459e958Ea0467978B","zapper":"0xA29A1631ed04e3EB0DBc47338Cf122eD915d5b38"}'
        );
        address _next = makeAddr("next zapper");
        script.record(FILE, _next);
        string memory _after = vm.readFile(FILE);
        assertEq(vm.parseJsonAddress(_after, ".zapper"), _next);
        assertEq(vm.parseJsonAddress(_after, ".vault"), 0xaD9a595021630A5FabBc381459e958Ea0467978B);
        assertEq(vm.parseJsonAddress(_after, ".usdc"), 0x31d0220469e10c4E71834a79b1f276d740d3768F);
        assertEq(vm.parseJsonUint(_after, ".chainId"), 1301);
        vm.removeFile(FILE);
    }
}
