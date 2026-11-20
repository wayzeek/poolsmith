// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {console} from "forge-std/console.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {SqrtPriceMath} from "@uniswap/v4-core/src/libraries/SqrtPriceMath.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

import {IPoolsmithVault} from "../src/interfaces/IPoolsmithVault.sol";
import {IntegrationBase} from "../test/integration/IntegrationBase.sol";

/// @notice Replays a real week through Poolsmith (REPLAY_WEEK, the Monday it starts; 2026-11-09 when unset): every Chainlink ETH/USD round, and every
///         swap of Uniswap's mainnet USDC/WETH 0.05% pool scaled by the ratio of Poolsmith's active liquidity to that
///         pool's, so each swap moves Poolsmith's price as much as it moved mainnet's. After each round an
///         arbitrageur closes any gap beyond the no-arbitrage band, and a keeper pokes whenever a strategy's rules
///         allow. Strategy settings come from data/replay-<week>-settings.json (derived from the 30 days before)
/// @dev The amounts seeded and deposited do not change the results: flow is scaled to Poolsmith's own liquidity
contract ReplayWeekTest is IntegrationBase {
    using StateLibrary for IPoolManager;

    /// @notice Week to replay, from REPLAY_WEEK (default: the week before the build)
    string internal week;
    string internal timeline;
    string internal settings;
    string internal outPath;
    uint256 internal startTime;
    /// @notice Unichain base fee seen when simulating the deployment (0.001 gwei)
    uint256 internal constant BASE_FEE = 1_000_001;

    address internal alice = makeAddr("alice");
    uint256[2] internal ids;
    string[2] internal names;

    // Hourly series for the strategy page and the video.
    uint256[] internal sampleTimes;
    uint256[] internal oracle;
    uint256[][2] internal bobValue;
    uint256[][2] internal bobHold;
    uint256 internal nextSample;
    uint256[2] internal rebalances;
    uint256 internal swapsReplayed;
    /// @notice Fees each strategy collected, valued in USDC at the oracle price when collected
    uint256[2] internal feesValue;
    uint256 internal swapsFailed;
    /// @notice Swaps too small to scale to a single unit, or with no mainnet liquidity recorded
    uint256 internal swapsSkipped;
    uint256 internal arbsFailed;
    /// @notice Gas of each successful poke, summed per strategy, plus the 21,000 every transaction pays
    uint256[2] internal pokeGas;

    /// @notice The last Chainlink round before the week, from the week's settings file
    function _initialEthPrice() internal view override returns (uint256) {
        return vm.parseJsonUint(vm.readFile(_settingsPath()), ".startPrice");
    }

    function _settingsPath() internal view returns (string memory) {
        return string.concat("data/replay-", vm.envOr("REPLAY_WEEK", string("2026-11-09")), "-settings.json");
    }

    function setUp() public override {
        week = vm.envOr("REPLAY_WEEK", string("2026-11-09"));
        timeline = string.concat("data/replay-", week, ".csv");
        settings = _settingsPath();
        outPath = string.concat("out-sim/replay-", week, ".json");
        super.setUp();
        string memory _json = vm.readFile(settings);
        startTime = vm.parseJsonUint(_json, ".startTime");
        uint256 _startPrice = vm.parseJsonUint(_json, ".startPrice");
        vm.warp(startTime);
        ethUsd.setAt(int256(_startPrice), startTime);
        usdcUsd.setAt(1e8, startTime);
        vm.fee(BASE_FEE);

        address[2] memory _smiths = [alice, carol];
        for (uint256 _i; _i < 2; _i++) {
            string memory _k = string.concat(".strategies[", vm.toString(_i), "]");
            names[_i] = vm.parseJsonString(_json, string.concat(_k, ".name"));
            IPoolsmithVault.StrategyConfig memory _c = IPoolsmithVault.StrategyConfig({
                halfWidth: int24(int256(vm.parseJsonUint(_json, string.concat(_k, ".halfWidth")))),
                trigger: int24(int256(vm.parseJsonUint(_json, string.concat(_k, ".trigger")))),
                cooldown: uint32(vm.parseJsonUint(_json, string.concat(_k, ".cooldown"))),
                maxRebalancesPerDay: uint16(vm.parseJsonUint(_json, string.concat(_k, ".maxRebalancesPerDay"))),
                floorShareE6: uint24(vm.parseJsonUint(_json, string.concat(_k, ".floorShareE6"))),
                keeperShareE6: uint24(vm.parseJsonUint(_json, string.concat(_k, ".keeperShareE6"))),
                royaltyE6: uint24(vm.parseJsonUint(_json, string.concat(_k, ".royaltyE6")))
            });
            // One ETH and its value in USDC; the amounts do not change the results (flow is scaled).
            ids[_i] = _forge(_smiths[_i], _c, 1 ether, _startPrice / 100);
        }
        vm.roll(block.number + 1);
        _deposit(bob, ids[0], 10 ether, _startPrice / 10);
        _deposit(bob, ids[1], 10 ether, _startPrice / 10);
        vm.roll(block.number + 1);
        nextSample = startTime;
    }

    function test_replayWeek() public {
        vm.recordLogs();
        _sample();
        uint256 _now = startTime;
        string memory _line = vm.readLine(timeline);
        while (bytes(_line).length != 0) {
            string[] memory _f = vm.split(_line, ",");
            uint256 _t = vm.parseUint(_f[0]);
            if (_t > _now) {
                while (nextSample <= _t) _sample();
                vm.roll(block.number + (_t - _now));
                vm.warp(_t);
                _now = _t;
            }
            if (vm.parseUint(_f[1]) == 0) {
                ethUsd.setAt(int256(vm.parseUint(_f[2])), _t);
                usdcUsd.setAt(1e8, _t);
                _arbToBand();
                _keeper();
            } else {
                _replaySwap(vm.parseUint(_f[2]) == 1, vm.parseUint(_f[3]), vm.parseUint(_f[4]));
            }
            _line = vm.readLine(timeline);
        }
        _sample();
        _finish();
    }

    /*//////////////////////////////////////////////////////////////
                                ACTORS
    //////////////////////////////////////////////////////////////*/

    /// @notice One mainnet swap, scaled to Poolsmith's active liquidity
    function _replaySwap(bool _usdcIn, uint256 _amountIn, uint256 _mainnetLiquidity) internal {
        uint256 _ours = IPoolManager(address(manager)).getLiquidity(poolId);
        uint256 _scaled = _mainnetLiquidity == 0 ? 0 : _amountIn * _ours / _mainnetLiquidity;
        if (_scaled == 0) {
            swapsSkipped++;
            return;
        }
        try this.swapExternal(!_usdcIn, _scaled) {
            swapsReplayed++;
        } catch {
            swapsFailed++;
        }
    }

    function swapExternal(bool _zeroForOne, uint256 _amount) external {
        _swap(_zeroForOne, _amount, 0);
    }

    /// @notice An arbitrageur trades only while the pool is outside the band, and only back to its edge
    function _arbToBand() internal {
        (uint256 _q,) = vault.oraclePrice();
        (uint24 _fSell, uint24 _fBuy) = hook.getFee();
        (uint160 _sqrt,,,) = IPoolManager(address(manager)).getSlot0(poolId);
        uint256 _p = uint256(_sqrt) * _sqrt >> 96;
        uint256 _upper = _q * 1e6 / (1e6 - _fSell);
        uint256 _lower = _q * (1e6 - _fBuy) / 1e6;
        if (_p > _upper) {
            try this.swapExternal2(true, _sqrtFromPrice(_upper)) {}
            catch {
                arbsFailed++;
            }
        } else if (_p < _lower) {
            try this.swapExternal2(false, _sqrtFromPrice(_lower) + 1) {}
            catch {
                arbsFailed++;
            }
        }
    }

    function swapExternal2(bool _zeroForOne, uint160 _limit) external {
        _swap(_zeroForOne, _zeroForOne ? 1_000_000 ether : 1e18, _limit);
    }

    /// @notice A keeper pokes every strategy whose rules allow it
    function _keeper() internal {
        _countFees();
        for (uint256 _i; _i < 2; _i++) {
            vm.prank(keeper);
            uint256 _g = gasleft();
            try vault.poke(ids[_i]) {
                pokeGas[_i] += _g - gasleft() + 21_000;
                rebalances[_i]++;
            } catch {}
        }
    }

    /*//////////////////////////////////////////////////////////////
                                RECORDS
    //////////////////////////////////////////////////////////////*/

    /// @notice Sums FeesCollected events since the last call, at the current oracle price
    function _countFees() internal {
        Vm.Log[] memory _logs = vm.getRecordedLogs();
        bytes32 _topic = IPoolsmithVault.FeesCollected.selector;
        (uint256 _q,) = vault.oraclePrice();
        for (uint256 _j; _j < _logs.length; _j++) {
            if (_logs[_j].emitter != address(vault) || _logs[_j].topics[0] != _topic) continue;
            uint256 _id = uint256(_logs[_j].topics[1]);
            (uint256 _f0, uint256 _f1,,) = abi.decode(_logs[_j].data, (uint256, uint256, uint256, uint256));
            for (uint256 _i; _i < 2; _i++) {
                if (ids[_i] == _id) feesValue[_i] += _f0 * _q / (1 << 96) + _f1;
            }
        }
    }

    /// @notice Bob's position and its holding benchmark, at the oracle price, once an hour
    function _sample() internal {
        (uint256 _q,) = vault.oraclePrice();
        sampleTimes.push(nextSample);
        oracle.push(uint256(ethUsd.answer()));
        for (uint256 _i; _i < 2; _i++) {
            IPoolsmithVault.Account memory _a = vault.getAccount(ids[_i], bob);
            (uint256 _h0, uint256 _h1) = _holdings(ids[_i]);
            IPoolsmithVault.Strategy memory _s = vault.getStrategy(ids[_i]);
            uint256 _v0 = _h0 * _a.shares / _s.totalShares;
            uint256 _v1 = _h1 * _a.shares / _s.totalShares;
            bobValue[_i].push(_v0 * _q / (1 << 96) + _v1);
            bobHold[_i].push(_a.basis0 * _q / (1 << 96) + _a.basis1);
        }
        nextSample += 1 hours;
    }

    function _holdings(uint256 _id) internal view returns (uint256 _a0, uint256 _a1) {
        IPoolsmithVault.Strategy memory _s = vault.getStrategy(_id);
        (uint160 _sqrt,,,) = IPoolManager(address(manager)).getSlot0(poolId);
        (uint256 _x, uint256 _y) =
            _amounts(_sqrt, TickMath.minUsableTick(2), TickMath.maxUsableTick(2), _s.floorLiquidity);
        _a0 += _x;
        _a1 += _y;
        (_x, _y) = _amounts(_sqrt, _s.baseLower, _s.baseUpper, _s.baseLiquidity);
        _a0 += _x;
        _a1 += _y;
        (_x, _y) = _amounts(_sqrt, _s.limitLower, _s.limitUpper, _s.limitLiquidity);
        _a0 += _x + _s.idle0 + _s.budget0;
        _a1 += _y + _s.idle1 + _s.budget1;
    }

    function _amounts(uint160 _sqrt, int24 _lo, int24 _hi, uint128 _l)
        internal
        pure
        returns (uint256 _a0, uint256 _a1)
    {
        if (_l == 0) return (0, 0);
        uint160 _sa = TickMath.getSqrtPriceAtTick(_lo);
        uint160 _sb = TickMath.getSqrtPriceAtTick(_hi);
        if (_sqrt <= _sa) return (SqrtPriceMath.getAmount0Delta(_sa, _sb, _l, false), 0);
        if (_sqrt >= _sb) return (0, SqrtPriceMath.getAmount1Delta(_sa, _sb, _l, false));
        _a0 = SqrtPriceMath.getAmount0Delta(_sqrt, _sb, _l, false);
        _a1 = SqrtPriceMath.getAmount1Delta(_sa, _sqrt, _l, false);
    }

    /// @notice Bob exits both strategies; the royalties settle and everything is written out
    function _finish() internal {
        string memory _root = "root";
        vm.serializeUint(_root, "times", sampleTimes);
        vm.serializeUint(_root, "oracle", oracle);
        vm.serializeUint(_root, "swapsReplayed", swapsReplayed);
        vm.serializeUint(_root, "swapsFailed", swapsFailed);
        vm.serializeUint(_root, "swapsSkipped", swapsSkipped);
        vm.serializeUint(_root, "arbsFailed", arbsFailed);
        vm.serializeUint(_root, "baseFee", BASE_FEE);
        vm.serializeString(
            _root,
            "valueNote",
            "Hourly value is the depositor's share of the strategy's positions, idle funds and keeper budget at the oracle "
            "price, excluding fees earned but not yet collected (collected at each rebalance and at exit) and before "
            "royalty. Flow is every mainnet swap scaled by liquidity ratio, with no allowance for traders choosing "
            "another pool on price, so fee income is an upper estimate."
        );
        string memory _out;
        uint256[2] memory _bobShareBps;
        for (uint256 _i; _i < 2; _i++) {
            _bobShareBps[_i] = vault.getAccount(ids[_i], bob).shares * 10_000 / vault.getStrategy(ids[_i]).totalShares;
        }
        for (uint256 _i; _i < 2; _i++) {
            IPoolsmithVault.Account memory _a = vault.getAccount(ids[_i], bob);
            (uint256 _q,) = vault.oraclePrice();
            uint256 _held = _a.basis0 * _q / (1 << 96) + _a.basis1;
            vm.roll(block.number + 1);
            vm.prank(bob);
            IPoolsmithVault.WithdrawResult memory _r = vault.withdraw(ids[_i], _a.shares, 0, 0, bob);
            _countFees();
            uint256 _strategyFees = feesValue[_i];
            uint256 _gross = (_r.payout0 + _r.royalty0) * _q / (1 << 96) + _r.payout1 + _r.royalty1;
            uint256 _royalty = _r.royalty0 * _q / (1 << 96) + _r.royalty1;

            string memory _k = names[_i];
            vm.serializeUint(_k, "value", bobValue[_i]);
            vm.serializeUint(_k, "hold", bobHold[_i]);
            vm.serializeUint(_k, "rebalances", rebalances[_i]);
            vm.serializeUint(_k, "exitGross", _gross);
            vm.serializeUint(_k, "exitHold", _held);
            vm.serializeUint(_k, "strategyFees", _strategyFees);
            vm.serializeUint(_k, "pokeGas", pokeGas[_i]);
            string memory _obj = vm.serializeUint(_k, "royalty", _royalty);
            _out = vm.serializeString(_root, _k, _obj);

            console.log(names[_i]);
            console.log("  rebalances          ", rebalances[_i]);
            console.log("  exit value (USDC)   ", _gross / 1e6);
            console.log("  holding value (USDC)", _held / 1e6);
            console.log("  royalty (USDC)      ", _royalty / 1e6);
            console.log("  strategy fees, all holders (USDC)", _strategyFees / 1e6);
            console.log("  Bob's share of supply (bps)", _bobShareBps[_i]);
        }
        console.log("swaps replayed", swapsReplayed, "failed", swapsFailed);
        console.log("swaps skipped (scaled to zero)", swapsSkipped, "arbitrages failed", arbsFailed);
        vm.writeJson(_out, outPath);
    }
}
