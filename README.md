# Poolsmith

Poolsmith is a marketplace for Uniswap v4 LP strategies that can't be changed once they go live. A strategy's creator, the smith, sets its rules once: how wide the range is, when it re-centres, how often, how much stays full-range, how keepers are paid and what royalty the smith takes. One shared ETH/USDC pool on Unichain runs every strategy. Nobody can edit, pause or upgrade a strategy after it is forged, including the smith and us. A smith can only retire a strategy, which stops new deposits; withdrawals always work. The smith earns a royalty only on a depositor's realised gain over simply holding what they deposited, so a strategy that trails holding pays its smith nothing.

Every strategy carries a hallmark, the hash of its full rule set drawn as four punch marks. Forging the same rules again is allowed, but the copy is marked as a copy, so a record can't be borrowed.

Poolsmith is built for the Uniswap Hook Incubator (UHI11) hookathon, theme Active Management and Curated Liquidity. The full design, with the reasoning behind each choice and the open problems, is in [docs/design.md](docs/design.md).

## How it works

Three contracts share the work.

`PoolsmithHook` owns the pool's fees. It runs Uniswap Labs' VolatilePair fee engine: a resting spread, a skew toward the side that rebalances the pool, and a one-block surcharge that takes half of a backrun's move. Arbitrageurs who chase a price move therefore pay the LPs part of what they take. Only the vault can add or remove liquidity, so every position in the pool belongs to some strategy.

`PoolsmithVault` holds every strategy's positions in that one pool. Each strategy keeps a floor position across the full range, a base position centred on the price and a limit position for the leftover token. Anyone can call `poke` to re-centre a strategy. It succeeds only when the strategy's own trigger, cooldown and daily limit allow it, the Chainlink price is fresh and the pool price sits inside the no-arbitrage band around that oracle price. When the range actually moves, the caller is paid from the strategy's keeper budget for the gas used, a fixed overhead and the L1 data fee, up to what the budget holds. The vault also tracks each depositor's cost against holding and settles the royalty on withdrawal, with a high-water mark so a smith is never paid twice for the same gain.

`PoolsmithZapper` lets a depositor bring a single token. It splits the swap between Poolsmith's own pool and one pinned outside pool, checks the Poolsmith leg against the oracle band, and deposits through a signed EIP-712 authorisation. The vault itself never calls an outside router.

The repo also holds a keeper bot (`keeper/`) that simulates `poke` for every strategy each block and sends it only when the strategy's budget covers the gas, and a Next.js app (`app/`) with pages to forge a strategy, deposit and withdraw, and watch a replayed week.

## Results from replayed weeks

The two demo strategies, Active ETH (range ±1 day of ETH volatility) and Steady ETH (±1 week), are replayed against two real weeks of mainnet: every Chainlink ETH/USD round, and every swap on the Uniswap v3 USDC/WETH 0.05% pool, scaled down to Poolsmith's size. Their settings come from the 30 days of Chainlink history before each week, so nothing is fitted to the week being replayed. 9 to 16 November is the most recent full week before the build started. 2 to 9 November was added by a rule fixed before it was run, to cover a calmer week as well: the most recent earlier full week whose ETH move (6.6%) was smaller than one week of ETH volatility measured on 9 November (7.07%).

| Week | Strategy | Fees earned | Rebalances | Result vs holding | Royalty |
| --- | --- | --- | --- | --- | --- |
| 2 to 9 Nov 2026 | Active ETH | $1,046 | 3 | −5.6% | $0 |
| 2 to 9 Nov 2026 | Steady ETH | $410 | 2 | −3.5% | $0 |
| 9 to 16 Nov 2026 | Active ETH | $955 | 6 | −5.7% | $0 |
| 9 to 16 Nov 2026 | Steady ETH | $419 | 2 | −3.8% | $0 |

Both strategies trail holding in both weeks, so neither smith earns a royalty. ETH fell over both weeks, by 6.6% and 13.6%. An LP position buys ETH all the way down, so it ends holding more ETH at a lower price than a holder does, and fees have to outrun that loss. ETH/USDC is a hard pair for LPs (see Open problems in the design doc).

The replay is a model with these limits:

- Flow is mainnet's, scaled by the ratio of Poolsmith's liquidity to the mainnet pool's. A replayed swap fills in Poolsmith only while its all-in price beats mainnet's, and only up to mainnet's post-swap price; after each swap an arbitrageur moves Poolsmith's price back to the band around mainnet's.
- The arbitrageur pays no gas and has no competition, and mainnet's own arbitrage swaps are also in the replayed flow, so some arbitrage is counted twice. Both push the results down.
- Chainlink lags the market by up to its 0.5% deviation threshold, and the strategies only see Chainlink.
- Values are marked at the oracle price, and fees not yet collected are left out until the next rebalance or the exit.
- Each strategy's keeper share is calibrated from the gas its rebalances used at Unichain's base fee, without the L1 data fee, so it slightly underprices keepers.
- Other LPs in the pool and real routers are not modelled.

To reproduce a week:

```bash
python3 -I script/data/build_replay.py 2026-11-09          # timeline and settings, keeper share 0
REPLAY_WEEK=2026-11-09 FOUNDRY_PROFILE=sim forge test -vv  # first pass, measures rebalance gas
python3 -I script/data/calibrate_keeper.py 2026-11-09      # sets each keeper share from that gas
REPLAY_WEEK=2026-11-09 FOUNDRY_PROFILE=sim forge test -vv  # the run in the table
```

The settings in `data/` already hold the calibrated keeper shares, so the last command alone reproduces the table; `build_replay.py` resets them to zero. Results are written to `out-sim/`, which is not committed.

The raw data is in `data/`. The scripts that fetched it (`script/data/fetch_chainlink.py`, `script/data/fetch_swaps.py`) take an archive RPC URL.

## Running it

You need Foundry, Python 3, Node 22 and pnpm. Clone with submodules (`git clone --recursive`, or `git submodule update --init` after cloning), then:

```bash
pnpm install
forge test                                 # contract tests, including fuzz and invariant suites
pnpm abi                                   # build and export the ABIs the app and keeper use
```

For a local demo, start anvil and deploy everything with mock feeds at the start of the replayed week:

```bash
anvil
forge script script/LocalDemo.s.sol --rpc-url http://127.0.0.1:8545 --broadcast \
  --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 \
  --sender 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
pnpm app                                   # http://localhost:3000
```

The two demo strategies are forged by anvil accounts 2 and 3 (Active ETH and Steady ETH), so import one of those keys into your wallet to see a creator's page. The mock feeds go stale 24 hours after deployment, after which rebalances and deposits revert, so redeploy on a fresh anvil for a later session. The replay page reads the results in `out-sim/`, so run the replay first if you want it filled. The keeper runs with `RPC_URL`, `PRIVATE_KEY` and `VAULT` set: `pnpm keeper`.

To deploy on Unichain Sepolia, `script/Deploy.s.sol` takes a keystore account: `forge script script/Deploy.s.sol --rpc-url unichain_sepolia --account <keystore> --sender <address> --broadcast`.

## Partner integrations

No partner integrations.

## Credits

Poolsmith's fee engine is Uniswap Labs' VolatilePair code from [Uniswap/v4-hooks-public](https://github.com/Uniswap/v4-hooks-public) at commit `e354058` (MIT, audited by OpenZeppelin). The fee calculation libraries and HookMiner are vendored unmodified in `src/vendor/`, credited in `src/vendor/uniswap-volatile/README.md`. `PoolsmithHook` reimplements the upstream hook's per-block state machine as an immutable hook with no admin, and says so in its natspec.

The floor, base and limit position pattern comes from Charm Alpha Vaults. Other prior art that shaped the design: Bunni v2 (the hub and hook split, and its 2025 exploit as a rounding lesson), CuratedLP, LP Agent Copy LP, Arrakis, Gamma, Steer, Derive's benchmark-asset performance fees, hookforge EpochRebalance, Alucard from the UHI11 cohort, the Topaz Blue and Bancor and the Drossos et al. LP studies, and the LVR paper by Milionis et al.

The contracts build on Uniswap v4-core and v4-periphery, Solady (EIP-712 and signature checks), OpenZeppelin Contracts (token transfers and the reentrancy guard) and forge-std. All Poolsmith code is written for this project; none is copied from the incubator's workshops or curriculum.
