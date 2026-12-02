// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {PoolManager} from "@uniswap/v4-core/src/PoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";

import {PoolsmithHook} from "../src/contracts/PoolsmithHook.sol";
import {PoolsmithVault} from "../src/contracts/PoolsmithVault.sol";
import {PoolsmithZapper} from "../src/contracts/PoolsmithZapper.sol";
import {IPoolsmithVault} from "../src/interfaces/IPoolsmithVault.sol";
import {HookMiner} from "../src/vendor/uniswap-hookminer/HookMiner.sol";
import {MockAggregator} from "../test/mocks/MockAggregator.sol";
import {MockUSDC} from "../test/mocks/MockUSDC.sol";
import {PoolsmithParams} from "./PoolsmithParams.sol";

/// @title LocalDemo
/// @notice Deploys a complete Poolsmith on a local anvil chain for the frontend: PoolManager, mock feeds at the
///         start of the replayed run, mock USDC, hook, vault, zapper, a seeded outside pool, and the three demo
///         strategies (Active ETH, Balanced ETH, Steady ETH) with the run's settings from
///         data/replay-run-<REPLAY_RUN>-settings.json (REPLAY_RUN, 2026-10-26 when unset; REPLAY_WEEK instead names a
///         single-week settings file, which holds two strategies). Writes the addresses to deployments/local.json
/// @dev anvil &  forge script script/LocalDemo.s.sol --rpc-url http://127.0.0.1:8545 --broadcast \
///        --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 \
///        --sender 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
contract LocalDemo is Script {
    using StateLibrary for IPoolManager;

    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;

    /// @notice Anvil's well-known test keys for accounts 2, 3 and 4, the demo smiths in settings order. Local chains
    ///         only
    uint256[3] internal _smithKeys = [
        0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a,
        0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6,
        0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a
    ];

    function run() external {
        string memory _name = vm.envOr("REPLAY_WEEK", string(""));
        if (bytes(_name).length == 0) _name = string.concat("run-", vm.envOr("REPLAY_RUN", string("2026-10-26")));
        string memory _json = vm.readFile(string.concat("data/replay-", _name, "-settings.json"));
        uint256 _count = abi.decode(vm.parseJson(_json, ".strategies[*].name"), (string[])).length;
        require(_count <= _smithKeys.length, "more strategies than smith keys");
        uint256 _price = vm.parseJsonUint(_json, ".startPrice");

        vm.startBroadcast();
        address _me = msg.sender;
        PoolManager _manager = new PoolManager(_me);
        MockUSDC _usdc = new MockUSDC();
        MockAggregator _ethUsd = new MockAggregator(8, int256(_price));
        MockAggregator _usdcUsd = new MockAggregator(8, 1e8);

        address _predictedVault = vm.computeCreateAddress(_me, vm.getNonce(_me) + 1);
        bytes memory _args = abi.encode(
            address(_manager),
            _predictedVault,
            address(_usdc),
            PoolsmithParams.TICK_SPACING,
            PoolsmithParams.MAX_TEMP_FEE_BLOCK_GAP,
            PoolsmithParams.feeConfig()
        );
        (, bytes32 _salt) =
            HookMiner.find(CREATE2_DEPLOYER, PoolsmithParams.HOOK_FLAGS, type(PoolsmithHook).creationCode, _args);
        PoolsmithHook _hook = new PoolsmithHook{salt: _salt}(
            _manager,
            _predictedVault,
            address(_usdc),
            PoolsmithParams.TICK_SPACING,
            PoolsmithParams.MAX_TEMP_FEE_BLOCK_GAP,
            PoolsmithParams.feeConfig()
        );
        PoolsmithVault _vault = new PoolsmithVault(
            _manager, _hook, _ethUsd, _usdcUsd, PoolsmithParams.FEED_HEARTBEAT, PoolsmithParams.FEED_HEARTBEAT
        );

        // Outside pool at the oracle price. Its 1e15 liquidity (about 22 ETH and 46k USDC full range) is ten times
        // the demo strategies' seeds, so a demo-sized zap moves it little; on testnet its size is whatever the
        // faucets allow.
        PoolKey memory _outside = PoolKey({
            currency0: Currency.wrap(address(0)),
            currency1: Currency.wrap(address(_usdc)),
            fee: 500,
            tickSpacing: 10,
            hooks: IHooks(address(0))
        });
        (uint160 _sqrt,,,) = IPoolManager(address(_manager)).getSlot0(_hook.poolId());
        _manager.initialize(_outside, _sqrt);
        PoolModifyLiquidityTest _lp = new PoolModifyLiquidityTest(_manager);
        _usdc.mint(_me, 100_000_000e6);
        _usdc.approve(address(_lp), type(uint256).max);
        _lp.modifyLiquidity{value: 500 ether}(
            _outside, ModifyLiquidityParams({tickLower: -887270, tickUpper: 887270, liquidityDelta: 1e15, salt: 0}), ""
        );
        PoolsmithZapper _zapper = new PoolsmithZapper(_vault, _outside);
        PoolSwapTest _swapRouter = new PoolSwapTest(_manager);

        // Fund the demo smiths before the deployer's broadcast ends.
        for (uint256 _i; _i < _count; _i++) {
            _usdc.mint(vm.addr(_smithKeys[_i]), 1_000_000e6);
        }
        vm.stopBroadcast();

        // The demo strategies with the run's settings, each forged by its own smith (anvil accounts 2, 3 and 4, in the
        // settings' order: Active ETH, Balanced ETH, Steady ETH).
        for (uint256 _i; _i < _count; _i++) {
            vm.startBroadcast(_smithKeys[_i]);
            _usdc.approve(address(_vault), type(uint256).max);
            string memory _k = string.concat(".strategies[", vm.toString(_i), "]");
            IPoolsmithVault.StrategyConfig memory _c = IPoolsmithVault.StrategyConfig({
                halfWidth: int24(int256(vm.parseJsonUint(_json, string.concat(_k, ".halfWidth")))),
                trigger: int24(int256(vm.parseJsonUint(_json, string.concat(_k, ".trigger")))),
                cooldown: uint32(vm.parseJsonUint(_json, string.concat(_k, ".cooldown"))),
                maxRebalancesPerDay: uint16(vm.parseJsonUint(_json, string.concat(_k, ".maxRebalancesPerDay"))),
                floorShareE6: uint24(vm.parseJsonUint(_json, string.concat(_k, ".floorShareE6"))),
                keeperShareE6: uint24(vm.parseJsonUint(_json, string.concat(_k, ".keeperShareE6"))),
                royaltyE6: uint24(vm.parseJsonUint(_json, string.concat(_k, ".royaltyE6")))
            });
            _vault.forge{value: 1 ether}(_c, _price / 100, 0, vm.parseJsonString(_json, string.concat(_k, ".name")));
            vm.stopBroadcast();
        }

        string memory _o = "deployments";
        vm.serializeUint(_o, "chainId", block.chainid);
        vm.serializeAddress(_o, "poolManager", address(_manager));
        vm.serializeAddress(_o, "usdc", address(_usdc));
        vm.serializeAddress(_o, "ethUsdFeed", address(_ethUsd));
        vm.serializeAddress(_o, "usdcUsdFeed", address(_usdcUsd));
        vm.serializeAddress(_o, "hook", address(_hook));
        vm.serializeAddress(_o, "zapper", address(_zapper));
        vm.serializeAddress(_o, "swapRouter", address(_swapRouter));
        string memory _out = vm.serializeAddress(_o, "vault", address(_vault));
        vm.writeJson(_out, "deployments/local.json");
        console.log("vault", address(_vault));
    }
}
