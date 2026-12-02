// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {console} from "forge-std/console.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {SqrtPriceMath} from "@uniswap/v4-core/src/libraries/SqrtPriceMath.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

import {IPoolsmithVault} from "../src/interfaces/IPoolsmithVault.sol";
import {IntegrationBase} from "../test/integration/IntegrationBase.sol";

/// @notice Replays real weeks through Poolsmith (REPLAY_RUN, the Monday a multi-week run starts, as one continuous
///         timeline; or REPLAY_WEEK for a single week; 2026-11-09 when neither is set): every Chainlink ETH/USD round,
///         and every swap of Uniswap's mainnet USDC/WETH 0.05% pool scaled by the ratio of Poolsmith's active
///         liquidity to that pool's, so each swap moves Poolsmith's price as much as it moved mainnet's. After every
///         swap an arbitrageur closes any gap between Poolsmith's price and the market (mainnet's price after that
///         swap) beyond the no-arbitrage band, and after each Chainlink round a keeper pokes whenever a strategy's
///         rules allow. Strategy settings come from data/replay-<name>-settings.json (derived once from the 30 days before
///         the first week). Each strategy's value is also recorded at every week boundary, by exiting Bob in a state
///         snapshot that is then reverted, so the run itself is not disturbed
/// @dev The amounts seeded and deposited do not change the results: flow is scaled to Poolsmith's own liquidity
contract ReplayWeekTest is IntegrationBase {
    using StateLibrary for IPoolManager;

    /// @notice What to replay: "run-<date>" from REPLAY_RUN, else the week from REPLAY_WEEK (default 2026-11-09). Read
    ///         once, in setUp
    string internal replayName;
    string internal timeline;
    string internal settings;
    string internal outPath;
    uint256 internal startTime;
    /// @notice Fee of the mainnet pool the flow comes from (USDC/WETH 0.05%), in millionths. A trader whose all-in
    ///         price is worse on Poolsmith than on that pool is assumed to trade there instead
    uint24 internal constant INCUMBENT_FEE = 500;
    /// @notice Unichain base fee seen when simulating the deployment (0.001 gwei)
    uint256 internal constant BASE_FEE = 1_000_001;

    address internal alice = makeAddr("alice");
    uint256[] internal ids;
    string[] internal names;
    /// @notice Week boundaries (unix seconds), first the start of the run and last its end
    uint256[] internal weekStarts;
    uint256 internal nextBoundary;
    // Per boundary, per strategy: Bob's exit value (before royalty), his holding benchmark, fees earned by all holders
    // so far (including those not yet collected) and rebalances so far.
    uint256[][] internal cpGross;
    uint256[][] internal cpHold;
    uint256[][] internal cpFees;
    uint256[][] internal cpRebalances;

    // Hourly series for the strategy page and the video.
    uint256[] internal sampleTimes;
    uint256[] internal oracle;
    uint256[][] internal bobValue;
    uint256[][] internal bobHold;
    uint256 internal nextSample;
    uint256[] internal rebalances;
    uint256 internal swapsReplayed;
    /// @notice Fees each strategy collected, valued in USDC at the oracle price when collected
    uint256[] internal feesValue;
    uint256 internal swapsFailed;
    /// @notice Swaps too small to scale to a single unit, or with no mainnet liquidity recorded
    uint256 internal swapsSkipped;
    /// @notice Swaps that would have paid Poolsmith more than the incumbent's fee, or found Poolsmith's price already
    ///         past the market's, so went elsewhere
    uint256 internal swapsRoutedAway;
    /// @notice Market price before the current swap (mainnet's price after the previous one), Poolsmith orientation
    uint256 internal lastMarketX96;
    uint256 internal arbsFailed;
    /// @notice Gas of each successful poke, summed per strategy, plus the 21,000 every transaction pays
    uint256[] internal pokeGas;

    /// @notice The last Chainlink round before the week, from the week's settings file
    function _initialEthPrice() internal view override returns (uint256) {
        return vm.parseJsonUint(vm.readFile(_settingsPath()), ".startPrice");
    }

    function _replayName() internal view returns (string memory) {
        string memory _run = vm.envOr("REPLAY_RUN", string(""));
        if (bytes(_run).length != 0) return string.concat("run-", _run);
        return vm.envOr("REPLAY_WEEK", string("2026-11-09"));
    }

    function _settingsPath() internal view returns (string memory) {
        return string.concat("data/replay-", replayName, "-settings.json");
    }

    function setUp() public override {
        replayName = _replayName();
        timeline = string.concat("data/replay-", replayName, ".csv");
        settings = _settingsPath();
        outPath = string.concat("out-sim/replay-", replayName, ".json");
        super.setUp();
        string memory _json = vm.readFile(settings);
        startTime = vm.parseJsonUint(_json, ".startTime");
        uint256 _startPrice = vm.parseJsonUint(_json, ".startPrice");
        vm.warp(startTime);
        ethUsd.setAt(int256(_startPrice), startTime);
        usdcUsd.setAt(1e8, startTime);
        vm.fee(BASE_FEE);

        if (vm.keyExistsJson(_json, ".weekStarts")) {
            weekStarts = vm.parseJsonUintArray(_json, ".weekStarts");
        } else {
            // Settings files written for a single week before multi-week runs existed
            weekStarts.push(startTime);
            weekStarts.push(startTime + 7 days);
        }
        uint256 _n = abi.decode(vm.parseJson(_json, ".strategies[*].name"), (string[])).length;
        // One slot per strategy in each per-strategy array
        ids = new uint256[](_n);
        names = new string[](_n);
        rebalances = new uint256[](_n);
        feesValue = new uint256[](_n);
        pokeGas = new uint256[](_n);
        for (uint256 _i; _i < _n; _i++) {
            bobValue.push();
            bobHold.push();
        }
        for (uint256 _i; _i < _n; _i++) {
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
            ids[_i] = _forge(makeAddr(string.concat("smith", vm.toString(_i))), _c, 1 ether, _startPrice / 100);
        }
        vm.roll(block.number + 1);
        for (uint256 _i; _i < _n; _i++) {
            _deposit(bob, ids[_i], 10 ether, _startPrice / 10);
        }
        vm.roll(block.number + 1);
        nextSample = startTime;
    }

    function test_replayWeek() public {
        vm.recordLogs();
        _sample();
        _checkpoint();
        string memory _line = vm.readLine(timeline);
        while (bytes(_line).length != 0) {
            string[] memory _f = vm.split(_line, ",");
            uint256 _t = vm.parseUint(_f[0]);
            // Stop at each week boundary the next event steps over, to record the strategies' values there.
            while (nextBoundary < weekStarts.length - 1 && _t >= weekStarts[nextBoundary]) {
                _advanceTo(weekStarts[nextBoundary]);
                _checkpoint();
            }
            _advanceTo(_t);
            if (vm.parseUint(_f[1]) == 0) {
                ethUsd.setAt(int256(vm.parseUint(_f[2])), _t);
                usdcUsd.setAt(1e8, _t);
                _keeper();
            } else {
                // Mainnet's sqrtPriceX96 is WETH per USDC; Poolsmith's is USDC per ETH.
                uint256 _marketX96 = _marketPriceX96(vm.parseUint(_f[5]));
                _replaySwap(vm.parseUint(_f[2]) == 1, vm.parseUint(_f[3]), vm.parseUint(_f[4]), _marketX96);
                lastMarketX96 = _marketX96;
                // Arbitrageurs keep Poolsmith's pool in line with the market after this swap.
                _arbToBand(_marketX96);
            }
            _line = vm.readLine(timeline);
        }
        _advanceTo(weekStarts[weekStarts.length - 1]);
        _finish();
    }

    /// @notice Moves time forward to `_t`, taking the hourly samples on the way and one block per second
    function _advanceTo(uint256 _t) internal {
        if (_t <= block.timestamp) return;
        while (nextSample <= _t) _sample();
        vm.roll(block.number + (_t - block.timestamp));
        vm.warp(_t);
    }

    /*//////////////////////////////////////////////////////////////
                                ACTORS
    //////////////////////////////////////////////////////////////*/

    /// @notice One mainnet swap, scaled to Poolsmith's active liquidity, filled only while Poolsmith's price is better
    ///         than where the market ended up after it (mainnet's post-swap price): a router would send the rest
    ///         elsewhere rather than push through a strategy's range edge into thin floor liquidity
    function _replaySwap(bool _usdcIn, uint256 _amountIn, uint256 _mainnetLiquidity, uint256 _marketX96) internal {
        uint256 _ours = IPoolManager(address(manager)).getLiquidity(poolId);
        uint256 _scaled = _mainnetLiquidity == 0 ? 0 : _amountIn * _ours / _mainnetLiquidity;
        if (_scaled == 0) {
            swapsSkipped++;
            return;
        }
        // A router compares all-in prices before trading: Poolsmith's price with its fee for this direction (a
        // seller of ETH pays the bid fee, a buyer the ask fee) against the mainnet pool's price before this swap with
        // its 5 bps. Fees are taken from the input, so a buyer pays P / (1 - f) and a seller receives P (1 - f).
        (uint24 _feeSell, uint24 _feeBuy) = hook.getFee();
        if (lastMarketX96 != 0) {
            (uint160 _sqrtNow,,,) = IPoolManager(address(manager)).getSlot0(poolId);
            uint256 _ours = FullMath.mulDiv(_sqrtNow, _sqrtNow, 1 << 96);
            bool _worse = _usdcIn
                ? _ours * (1e6 - INCUMBENT_FEE) > lastMarketX96 * (1e6 - _feeBuy)
                : _ours * (1e6 - _feeSell) < lastMarketX96 * (1e6 - INCUMBENT_FEE);
            if (_worse) {
                swapsRoutedAway++;
                return;
            }
        }
        uint160 _limit = _sqrtFromPrice(_marketX96);
        (uint160 _current,,,) = IPoolManager(address(manager)).getSlot0(poolId);
        // Buying ETH raises Poolsmith's price, selling lowers it; if it is already past the market, skip.
        if (_usdcIn ? _current >= _limit : _current <= _limit) {
            swapsRoutedAway++;
            return;
        }
        try this.swapExternal3(!_usdcIn, _scaled, _limit) {
            swapsReplayed++;
        } catch {
            swapsFailed++;
        }
    }

    function swapExternal3(bool _zeroForOne, uint256 _amount, uint160 _limit) external {
        _swap(_zeroForOne, _amount, _limit);
    }

    /// @notice Market price in Poolsmith's orientation (USDC raw per wei, Q96) from mainnet's sqrtPriceX96
    function _marketPriceX96(uint256 _mainnetSqrtX96) internal pure returns (uint256) {
        // price_ours = 1 / price_mainnet = 2^192 / sqrt_m^2, in Q96: 2^288 / sqrt_m^2.
        return FullMath.mulDiv(1 << 192, 1 << 96, _mainnetSqrtX96 * _mainnetSqrtX96);
    }

    /// @notice An arbitrageur trades only while the pool is outside the no-arbitrage band around the market price,
    ///         and only back to its edge
    function _arbToBand(uint256 _q) internal {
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
        for (uint256 _i; _i < ids.length; _i++) {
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
            for (uint256 _i; _i < ids.length; _i++) {
                if (ids[_i] == _id) feesValue[_i] += _f0 * _q / (1 << 96) + _f1;
            }
        }
    }

    /// @notice Bob's position and its holding benchmark, at the oracle price, once an hour
    function _sample() internal {
        (uint256 _q,) = vault.oraclePrice();
        sampleTimes.push(nextSample);
        oracle.push(uint256(ethUsd.answer()));
        for (uint256 _i; _i < ids.length; _i++) {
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

    /// @notice Bob exits one strategy at the oracle price `_q`: his exit value before royalty, the royalty, and what
    ///         holding what he deposited would be worth
    function _exitBob(uint256 _id, uint256 _q) internal returns (uint256 _gross, uint256 _royalty, uint256 _held) {
        IPoolsmithVault.Account memory _a = vault.getAccount(_id, bob);
        _held = _a.basis0 * _q / (1 << 96) + _a.basis1;
        vm.roll(block.number + 1);
        vm.prank(bob);
        IPoolsmithVault.WithdrawResult memory _r = vault.withdraw(_id, _a.shares, 0, 0, bob);
        _gross = (_r.payout0 + _r.royalty0) * _q / (1 << 96) + _r.payout1 + _r.royalty1;
        _royalty = _r.royalty0 * _q / (1 << 96) + _r.royalty1;
    }

    /// @notice Records each strategy at a week boundary: Bob exits in a snapshot (so fees not yet collected are counted
    ///         and the exit is exact), the numbers are kept in memory, and the snapshot is reverted
    function _checkpoint() internal {
        nextBoundary++;
        _countFees();
        (uint256 _q,) = vault.oraclePrice();
        uint256 _n = ids.length;
        uint256[] memory _gross = new uint256[](_n);
        uint256[] memory _hold = new uint256[](_n);
        uint256[] memory _fees = new uint256[](_n);
        uint256[] memory _reb = new uint256[](_n);
        uint256 _snap = vm.snapshotState();
        for (uint256 _i; _i < _n; _i++) {
            (_gross[_i],, _hold[_i]) = _exitBob(ids[_i], _q);
            _reb[_i] = rebalances[_i];
        }
        _countFees();
        for (uint256 _i; _i < _n; _i++) {
            _fees[_i] = feesValue[_i];
        }
        vm.revertToState(_snap);
        cpGross.push(_gross);
        cpHold.push(_hold);
        cpFees.push(_fees);
        cpRebalances.push(_reb);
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

    /// @notice Writes strategy `_i`'s values at each week boundary: the start, then the end of each week, whose last
    ///         entry is the exit
    function _serializeBoundaries(string memory _key, uint256 _i, uint256 _gross, uint256 _held, uint256 _fees)
        internal
    {
        uint256 _last = cpGross.length;
        uint256[] memory _bGross = new uint256[](_last + 1);
        uint256[] memory _bHold = new uint256[](_last + 1);
        uint256[] memory _bFees = new uint256[](_last + 1);
        uint256[] memory _bReb = new uint256[](_last + 1);
        for (uint256 _j; _j < _last; _j++) {
            _bGross[_j] = cpGross[_j][_i];
            _bHold[_j] = cpHold[_j][_i];
            _bFees[_j] = cpFees[_j][_i];
            _bReb[_j] = cpRebalances[_j][_i];
        }
        (_bGross[_last], _bHold[_last], _bFees[_last], _bReb[_last]) = (_gross, _held, _fees, rebalances[_i]);
        vm.serializeUint(_key, "boundaryGross", _bGross);
        vm.serializeUint(_key, "boundaryHold", _bHold);
        vm.serializeUint(_key, "boundaryFees", _bFees);
        vm.serializeUint(_key, "boundaryRebalances", _bReb);
    }

    /// @notice Bob exits every strategy; the royalties settle and everything is written out
    function _finish() internal {
        string memory _root = "root";
        vm.serializeUint(_root, "times", sampleTimes);
        vm.serializeUint(_root, "oracle", oracle);
        vm.serializeUint(_root, "swapsReplayed", swapsReplayed);
        vm.serializeUint(_root, "swapsFailed", swapsFailed);
        vm.serializeUint(_root, "swapsSkipped", swapsSkipped);
        vm.serializeUint(_root, "swapsRoutedAway", swapsRoutedAway);
        vm.serializeUint(_root, "arbsFailed", arbsFailed);
        vm.serializeUint(_root, "baseFee", BASE_FEE);
        vm.serializeString(
            _root,
            "valueNote",
            "Hourly value is the depositor's share of the strategy's positions, idle funds and keeper budget at the "
            "oracle price, excluding fees earned but not yet collected (collected at each rebalance and at exit) and "
            "before royalty; the boundary arrays do count them. Flow is every mainnet swap scaled by liquidity ratio; "
            "a swap goes through Poolsmith only when its "
            "all-in price there (price and fee) beats the mainnet pool's just before it, and only until Poolsmith's "
            "price reaches the market's price after that swap; the rest is counted as routed away. After every swap "
            "an arbitrageur with no gas cost or competition moves Poolsmith's price back within its fee band of the "
            "mainnet price; mainnet's own arbitrage swaps are also in the replayed flow, so some arbitrage is counted "
            "twice. Values are marked at the Chainlink price, which lags the market by up to 0.5%."
        );
        string memory _out;
        vm.serializeUint(_root, "weekStarts", weekStarts);
        for (uint256 _i; _i < ids.length; _i++) {
            uint256 _bobShares = vault.getAccount(ids[_i], bob).shares;
            uint256 _totalShares = vault.getStrategy(ids[_i]).totalShares;
            (uint256 _q,) = vault.oraclePrice();
            (uint256 _gross, uint256 _royalty, uint256 _held) = _exitBob(ids[_i], _q);
            _countFees();
            uint256 _strategyFees = feesValue[_i];

            string memory _k = names[_i];
            vm.serializeUint(_k, "value", bobValue[_i]);
            vm.serializeUint(_k, "hold", bobHold[_i]);
            vm.serializeUint(_k, "rebalances", rebalances[_i]);
            vm.serializeUint(_k, "exitGross", _gross);
            vm.serializeUint(_k, "exitHold", _held);
            vm.serializeUint(_k, "strategyFees", _strategyFees);
            vm.serializeUint(_k, "pokeGas", pokeGas[_i]);
            vm.serializeUint(_k, "bobShares", _bobShares);
            vm.serializeUint(_k, "totalShares", _totalShares);
            _serializeBoundaries(_k, _i, _gross, _held, _strategyFees);
            string memory _obj = vm.serializeUint(_k, "royalty", _royalty);
            _out = vm.serializeString(_root, _k, _obj);

            console.log(names[_i]);
            console.log("  rebalances          ", rebalances[_i]);
            console.log("  exit value (USDC)   ", _gross / 1e6);
            console.log("  holding value (USDC)", _held / 1e6);
            console.log("  royalty (USDC)      ", _royalty / 1e6);
            console.log("  strategy fees, all holders (USDC)", _strategyFees / 1e6);
            console.log("  Bob's share of supply (bps)", _bobShares * 10_000 / _totalShares);
        }
        console.log("swaps replayed", swapsReplayed, "failed", swapsFailed);
        console.log("swaps skipped (scaled to zero)", swapsSkipped, "arbitrages failed", arbsFailed);
        console.log("swaps routed away (fee above 5 bps or price past market)", swapsRoutedAway);
        vm.writeJson(_out, outPath);
    }
}
