// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {IAggregatorV3} from "../src/interfaces/IAggregatorV3.sol";
import {IPoolsmithVault} from "../src/interfaces/IPoolsmithVault.sol";

/// @title TestnetDemo
/// @notice Forges the three demo strategies (Active ETH, Balanced ETH, Steady ETH) on Unichain Sepolia with the
///         replayed run's settings, each seeded with SEED_ETH (0.003 ETH when unset) and the USDC that matches it at
///         the oracle price (about 15 USDC for all three with ETH near $1,600; the script logs the total). Reads the vault from
///         deployments/unichain-sepolia.json, which script/Deploy.s.sol writes
/// @dev forge script script/TestnetDemo.s.sol --rpc-url unichain_sepolia --account <keystore> --sender <address>
///      --broadcast
contract TestnetDemo is Script {
    function run() external {
        string memory _dep = vm.readFile("deployments/unichain-sepolia.json");
        IPoolsmithVault _vault = IPoolsmithVault(vm.parseJsonAddress(_dep, ".vault"));
        IERC20 _usdc = IERC20(vm.parseJsonAddress(_dep, ".usdc"));
        IAggregatorV3 _ethUsd = IAggregatorV3(vm.parseJsonAddress(_dep, ".ethUsdFeed"));
        IAggregatorV3 _usdcUsd = IAggregatorV3(vm.parseJsonAddress(_dep, ".usdcUsdFeed"));
        string memory _json = vm.readFile("data/replay-run-2026-10-26-settings.json");
        uint256 _seedEth = vm.envOr("SEED_ETH", uint256(0.003 ether));

        // Both feeds have 8 decimals; USDC has 6 and ETH 18, so USDC = wei * ethUsd / usdcUsd / 1e12. A 2% margin covers
        // the pool price sitting a little off the feed; the vault keeps any surplus as the strategy's idle balance.
        (, int256 _eth,,,) = _ethUsd.latestRoundData();
        (, int256 _usd,,,) = _usdcUsd.latestRoundData();
        require(_eth > 0 && _usd > 0, "TestnetDemo: bad feed answer");
        uint256 _seed1 = (_seedEth * uint256(_eth) * 102) / (uint256(_usd) * 1e12 * 100);
        console.log("USDC needed for three strategies (6 decimals):", _seed1 * 3);

        vm.startBroadcast();
        _usdc.approve(address(_vault), _seed1 * 3);
        for (uint256 _i; _i < 3; _i++) {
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
            uint256 _id =
                _vault.forge{value: _seedEth}(_c, _seed1, 0, vm.parseJsonString(_json, string.concat(_k, ".name")));
            console.log("forged", _id, vm.parseJsonString(_json, string.concat(_k, ".name")));
        }
        vm.stopBroadcast();
    }
}
