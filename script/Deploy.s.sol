// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

import {PoolsmithHook} from "../src/contracts/PoolsmithHook.sol";
import {PoolsmithVault} from "../src/contracts/PoolsmithVault.sol";
import {PoolsmithZapper} from "../src/contracts/PoolsmithZapper.sol";
import {IAggregatorV3} from "../src/interfaces/IAggregatorV3.sol";
import {HookMiner} from "../src/vendor/uniswap-hookminer/HookMiner.sol";
import {PoolAligner} from "./PoolAligner.sol";
import {PoolsmithParams} from "./PoolsmithParams.sol";

/// @title Deploy
/// @notice Deploys the hook at a mined address, the vault (which initialises the pool at the oracle price), the
///         zapper and the pool aligner on Unichain Sepolia
/// @dev Run: forge script script/Deploy.s.sol --rpc-url unichain_sepolia --account <keystore> --sender <address>
///      --broadcast. The sender must be given: the vault's address is predicted from its nonce
contract Deploy is Script {
    /// @notice Unichain Sepolia (chain id 1301) addresses, checked onchain on 2026-11-19
    IPoolManager internal constant POOL_MANAGER = IPoolManager(0x00B036B58a818B1BC34d502D3fE730Db729e62AC);
    address internal constant USDC = 0x31d0220469e10c4E71834a79b1f276d740d3768F; // Circle test USDC
    IAggregatorV3 internal constant ETH_USD = IAggregatorV3(0xd9c93081210dFc33326B2af4C2c11848095E6a9a);
    IAggregatorV3 internal constant USDC_USD = IAggregatorV3(0x25DdD2fEd0d51fe79d292Da47dd9f10AbdB4b3EC);
    /// @notice Foundry's CREATE2 deployer, which `new X{salt: s}` uses in a broadcast
    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;

    /// @notice The plain ETH/USDC pool the zapper routes its outside leg through
    uint24 internal constant OUTSIDE_FEE = 500;
    int24 internal constant OUTSIDE_TICK_SPACING = 10;

    function run()
        external
        returns (PoolsmithHook _hook, PoolsmithVault _vault, PoolsmithZapper _zapper, PoolAligner _aligner)
    {
        vm.startBroadcast();
        address _deployer = msg.sender;

        // The hook goes first (one transaction through the CREATE2 deployer), then the vault from the deployer's
        // next nonce. The vault's constructor reverts if the prediction was wrong, so a mistake cannot deploy.
        address _predictedVault = vm.computeCreateAddress(_deployer, vm.getNonce(_deployer) + 1);
        bytes memory _args = abi.encode(
            address(POOL_MANAGER),
            _predictedVault,
            USDC,
            PoolsmithParams.TICK_SPACING,
            PoolsmithParams.MAX_TEMP_FEE_BLOCK_GAP,
            PoolsmithParams.feeConfig()
        );
        (, bytes32 _salt) =
            HookMiner.find(CREATE2_DEPLOYER, PoolsmithParams.HOOK_FLAGS, type(PoolsmithHook).creationCode, _args);
        _hook = new PoolsmithHook{salt: _salt}(
            POOL_MANAGER,
            _predictedVault,
            USDC,
            PoolsmithParams.TICK_SPACING,
            PoolsmithParams.MAX_TEMP_FEE_BLOCK_GAP,
            PoolsmithParams.feeConfig()
        );
        _vault = new PoolsmithVault(
            POOL_MANAGER, _hook, ETH_USD, USDC_USD, PoolsmithParams.FEED_HEARTBEAT, PoolsmithParams.FEED_HEARTBEAT
        );

        PoolKey memory _outside = PoolKey({
            currency0: Currency.wrap(address(0)),
            currency1: Currency.wrap(USDC),
            fee: OUTSIDE_FEE,
            tickSpacing: OUTSIDE_TICK_SPACING,
            hooks: IHooks(address(0))
        });
        _zapper = new PoolsmithZapper(_vault, _outside);
        // Testnet has no arbitrageurs: the keeper's --align mode trades the pool back to the oracle through this, and
        // offers due strategies to the hook's autopilot in the same swap.
        _aligner = new PoolAligner(POOL_MANAGER);
        vm.stopBroadcast();

        // The app reads these addresses (app/scripts/prepare-data.mjs); the deploy block comes from the broadcast record.
        string memory _o = "deployments";
        vm.serializeUint(_o, "chainId", block.chainid);
        vm.serializeAddress(_o, "poolManager", address(POOL_MANAGER));
        vm.serializeAddress(_o, "usdc", USDC);
        vm.serializeAddress(_o, "ethUsdFeed", address(ETH_USD));
        vm.serializeAddress(_o, "usdcUsdFeed", address(USDC_USD));
        vm.serializeAddress(_o, "hook", address(_hook));
        vm.serializeAddress(_o, "zapper", address(_zapper));
        vm.serializeAddress(_o, "poolAligner", address(_aligner));
        string memory _out = vm.serializeAddress(_o, "vault", address(_vault));
        // Only a real broadcast records addresses, so a dry run never overwrites the live deployment's file.
        if (vm.isContext(VmSafe.ForgeContext.ScriptBroadcast)) vm.writeJson(_out, "deployments/unichain-sepolia.json");

        console.log("PoolsmithHook  ", address(_hook));
        console.log("PoolsmithVault ", address(_vault));
        console.log("PoolsmithZapper", address(_zapper));
        console.log("PoolAligner    ", address(_aligner));
    }
}
