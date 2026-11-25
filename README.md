# Poolsmith

Poolsmith is a marketplace for Uniswap v4 LP strategies that can't be changed once they go live. A strategy's creator, the smith, sets its rules once: how wide the range is, when it re-centres, how often, how much stays full-range, how keepers are paid and what royalty the smith takes. One shared ETH/USDC pool on Unichain runs every strategy. Nobody can edit, pause or upgrade a strategy after it is forged, including the smith and us. A smith can only retire a strategy, which stops new deposits; withdrawals always work. The smith earns a royalty only on a depositor's realised gain over simply holding what they deposited, so a strategy that trails holding pays its smith nothing.

Every strategy carries a hallmark, the hash of its full rule set drawn as four punch marks. Forging the same rules again is allowed, but the copy is marked as a copy, so a record can't be borrowed.

Poolsmith is built for the Uniswap Hook Incubator (UHI11) hookathon, theme Active Management and Curated Liquidity. The full design, with the reasoning behind each choice and the open problems, is in [docs/design.md](docs/design.md).

## How it works

Three contracts share the work.

`PoolsmithHook` owns the pool's fees. It runs Uniswap Labs' VolatilePair fee engine: a resting spread, a skew toward the side that rebalances the pool, and a one-block surcharge that takes half of a backrun's move. Arbitrageurs who chase a price move therefore pay the LPs part of what they take. Only the vault can add or remove liquidity, so every position in the pool belongs to some strategy.

`PoolsmithVault` holds every strategy's positions in that one pool. Each strategy keeps a floor position across the full range, a base position centred on the price and a limit position for the leftover token. Anyone can call `poke` to re-centre a strategy. It succeeds only when the strategy's own trigger, cooldown and daily limit allow it, the Chainlink price is fresh and the pool price sits inside the no-arbitrage band around that oracle price. When the range actually moves, the caller is paid from the strategy's keeper budget for the gas used, a fixed overhead and the L1 data fee, up to what the budget holds. The vault also tracks each depositor's cost against holding and settles the royalty on withdrawal, with a high-water mark so a smith is never paid twice for the same gain.

`PoolsmithZapper` lets a depositor bring a single token. It splits the swap between Poolsmith's own pool and one pinned outside pool, checks the Poolsmith leg against the oracle band, and deposits through a signed EIP-712 authorisation. The vault itself never calls an outside router.

The repo also holds a local service (`keeper/`) that indexes the vault's events and runs a keeper bot, which simulates `poke` for every strategy each block and sends it only when the strategy's budget covers the gas, and a Next.js app (`app/`) with pages to forge a strategy, deposit and withdraw, read each strategy's live record beside its backtest, and compare strategies and smiths on a leaderboard.

A strategy's live record is measured per share from its launch, the first deposit. The app shows it as $1,000 put in at launch: what it is worth now after the smith's royalty, what just holding the ETH and USDC behind one launch share would be worth at today's price, the difference between the two, and the fees earned. The fees include the part set aside for the keeper's gas budget, which still belongs to depositors. Later deposits and withdrawals do not move these figures. The local service takes an hourly snapshot of each strategy's value per share and holding per share, so the record's chart has history; without the service, the app draws a straight line from launch to now.

A strategy is ranked once it has been live a week and its band has moved at least once. A week covers one full cycle of weekday and weekend trading, and the band move guards against luck. In a week when ETH barely moves, a band earns fees without ever being tested, and that week says little about the rules. A move by a keeper or by a swap's autopilot counts; the seeding at forging does not. The same rule decides strategy ranks, smith ranks and the "Ranked" badge.

## Results from replayed weeks

The three demo strategies run once through three consecutive real weeks of mainnet: every Chainlink ETH/USD round, and every swap on the Uniswap v3 USDC/WETH 0.05% pool, scaled down to Poolsmith's size. Active ETH has a range of ±1 day of ETH volatility, Steady ETH ±1 week, and Balanced ETH the geometric mean of the two bands (the rule behind the app's Balanced preset). Their settings are fixed once, from the 30 days of Chainlink history before 26 October (a day of volatility is 2.38%, so the ranges are ±2.4%, ±3.8% and ±6.3%), and then never change, so no band, floor or royalty rule is fitted to the weeks replayed. The keeper shares are the exception: each is calibrated from the gas its rebalances used in this run, as a cost model and not a performance setting (3, 4 and 2 millionths of fees, too small to move the results).

The run is a sideways week followed by the two weeks after it, and it was assembled in that order after the fact. The two falling weeks, 2 and 9 November, were replayed first, because every week the build had data for had fallen. The sideways week was then added by a rule stated before it was run, to show a calm market as well as falling ones, and the run ends at 16 November, the last full week before the build. A sideways week is a full Monday-to-Monday week whose net ETH move is smaller than one day of ETH volatility, measured over the 30 days before it. `python3 -I script/data/build_replay.py --select` applies the rule to the Chainlink history and prints each week it can test. 26 October to 2 November is the most recent sideways one (ETH moved −2.2%, against 2.38% of daily volatility); the weeks after it do not qualify (ETH moved −6.6% and −13.6%, against 2.45% and 2.67%). The depositor puts in about $46,400, 10 ETH and the USDC to match at the 26 October price, and every figure below is that depositor's, valued at the oracle price. "Vs holding" is the depositor's value divided by what simply holding the deposit would be worth, minus one, compared at the end of the period against the start (for a week, that is 1 plus the depositor's return over 1 plus the holder's return, minus one; for the run, exit value over holding value, minus one). The dollar gap between the depositor's change and the holder's change over the period is in brackets. Fees are the depositor's share of what the strategy earned.

ETH moved −2.2%, −6.6% and −13.6% over the three weeks, −21.2% in all.

**Active ETH**

| | 26 Oct to 2 Nov | 2 to 9 Nov | 9 to 16 Nov | All three weeks |
| --- | --- | --- | --- | --- |
| Fees earned | $2,012 | $814 | $561 | $3,387 |
| Rebalances | 2 | 3 | 4 | 9 |
| Your money | +$833 (+1.8%) | −$4,526 (−9.6%) | −$5,020 (−11.8%) | −$8,714 (−18.8%) |
| Holding | −$522 (−1.1%) | −$1,498 (−3.3%) | −$2,888 (−6.5%) | −$4,908 (−10.6%) |
| Vs holding | +3.0% (+$1,354) | −6.5% (−$3,028) | −5.6% (−$2,132) | −9.2% (−$3,805) |

**Balanced ETH**

| | 26 Oct to 2 Nov | 2 to 9 Nov | 9 to 16 Nov | All three weeks |
| --- | --- | --- | --- | --- |
| Fees earned | $1,403 | $634 | $335 | $2,373 |
| Rebalances | 1 | 4 | 4 | 9 |
| Your money | +$564 (+1.2%) | −$3,664 (−7.8%) | −$5,178 (−12.0%) | −$8,279 (−17.8%) |
| Holding | −$522 (−1.1%) | −$1,498 (−3.3%) | −$2,888 (−6.5%) | −$4,908 (−10.6%) |
| Vs holding | +2.4% (+$1,086) | −4.7% (−$2,166) | −5.8% (−$2,290) | −8.1% (−$3,370) |

**Steady ETH**

| | 26 Oct to 2 Nov | 2 to 9 Nov | 9 to 16 Nov | All three weeks |
| --- | --- | --- | --- | --- |
| Fees earned | $849 | $494 | $169 | $1,512 |
| Rebalances | 0 | 1 | 2 | 3 |
| Your money | +$252 (+0.5%) | −$1,973 (−4.2%) | −$5,190 (−11.6%) | −$6,911 (−14.9%) |
| Holding | −$522 (−1.1%) | −$1,498 (−3.3%) | −$2,888 (−6.5%) | −$4,908 (−10.6%) |
| Vs holding | +1.7% (+$774) | −1.0% (−$475) | −5.5% (−$2,301) | −4.8% (−$2,002) |

Each strategy beats holding in the sideways week and trails it in both falling weeks, so over the three weeks none beats holding and no smith earns a royalty. The narrower the range, the more fees it earns, but over the three weeks the widest range trails holding least and the narrowest most. An LP position buys ETH all the way down, so it ends holding more ETH at a lower price than a holder does, and fees have to outrun that loss. ETH/USDC is a hard pair for LPs (see Open problems in the design doc).

The three strategies share one pool and split its flow by liquidity, so adding or removing one changes the others' fees. The replay is a model with these limits:

- Flow is mainnet's, scaled by the ratio of Poolsmith's liquidity to the mainnet pool's. A replayed swap fills in Poolsmith only while its all-in price beats mainnet's, and only up to mainnet's post-swap price; after each swap an arbitrageur moves Poolsmith's price back to the band around mainnet's.
- The arbitrageur pays no gas and has no competition, and mainnet's own arbitrage swaps are also in the replayed flow, so some arbitrage is counted twice. Both push the results down.
- Chainlink lags the market by up to its 0.5% deviation threshold, and the strategies only see Chainlink.
- Values are marked at the oracle price. The weekly and total figures count fees not yet collected; the hourly series in `out-sim/` leaves them out until the next rebalance or the exit.
- Each strategy's keeper share is calibrated from the gas its rebalances used at Unichain's base fee, without the L1 data fee, so it slightly underprices keepers.
- Other LPs in the pool and real routers are not modelled.

To reproduce the run:

```bash
python3 -I script/data/build_replay.py --from 2026-10-26 --weeks 3   # timeline and settings, keeper share 0
REPLAY_RUN=2026-10-26 FOUNDRY_PROFILE=sim forge test -vv             # first pass, measures rebalance gas
python3 -I script/data/calibrate_keeper.py run-2026-10-26            # sets each keeper share from that gas
REPLAY_RUN=2026-10-26 FOUNDRY_PROFILE=sim forge test -vv             # the run in the tables
python3 -I script/data/summarize_run.py run-2026-10-26               # adds the per-week summary to the output
python3 -I script/data/build_replay.py --select                      # the week-selection rule, with every week it tests
```

The settings in `data/` already hold the calibrated keeper shares, so the fourth and fifth commands alone reproduce the tables; `build_replay.py` resets them to zero. The sim records each strategy's value at every week boundary by exiting the depositor in a snapshot that it then reverts, so the weekly figures include fees not yet collected and the run itself is unchanged. Results are written to `out-sim/replay-run-2026-10-26.json` with hourly series, and `out-sim/` is not committed.

The raw data is in `data/`: Chainlink rounds from 26 September to 16 November, and the mainnet swaps for the three weeks. The scripts that fetched it (`script/data/fetch_chainlink.py`, `script/data/fetch_swaps.py`) take an archive RPC URL; MEV Blocker's public endpoint served it.

## Running it

You need Foundry, Python 3, Node 22 and pnpm. Clone with submodules (`git clone --recursive`, or `git submodule update --init` after cloning), then:

```bash
pnpm install
forge test                                 # contract tests, including fuzz and invariant suites
pnpm abi                                   # build and export the ABIs the app and keeper use
```

For a local demo, start anvil and deploy everything with mock feeds at the start of the replayed run:

```bash
anvil
forge script script/LocalDemo.s.sol --rpc-url http://127.0.0.1:8545 --broadcast \
  --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 \
  --sender 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
pnpm app                                   # http://localhost:3000
```

The three demo strategies are forged by anvil accounts 2, 3 and 4 (Active ETH, Balanced ETH and Steady ETH), with the settings in `data/replay-run-2026-10-26-settings.json`, so import one of those keys into your wallet to see a creator's page. The mock feeds go stale 24 hours after deployment, after which rebalances and deposits revert, so redeploy on a fresh anvil for a later session. The backtest results on strategy pages and How it works come from `out-sim/`, so run the replay first if you want them filled. The keeper runs inside the local service described below: `pnpm service`.

### Local service: indexer and keeper

The public Unichain Sepolia RPC refuses `eth_getLogs` over more than 1000 blocks, so the app cannot read the vault's history in one call once the chain has moved on from the deployment. `pnpm service` runs one small local process that fixes this. It reads the vault's events in 1000-block windows from the deploy block, keeps following the head, saves everything to a git-ignored file in `keeper/data/` so a restart resumes where it stopped, and serves the logs at `http://127.0.0.1:8787/logs` with open CORS. The same process runs the keeper.

To index only, which needs no key, run `pnpm service --no-keeper`. To run the keeper as well, point `KEYSTORE` at a Foundry keystore, either a name under `~/.foundry/keystores` or a file path, and type its password when asked. The password is read without echo, and the key is never printed or written anywhere. `PRIVATE_KEY` still works as an alternative. Add `--dry-run` with `KEEPER_ADDRESS` set to check what the keeper would poke without sending anything.

```bash
pnpm service --no-keeper                       # index and serve only
KEYSTORE=poolsmith-deployer pnpm service       # index, serve and keep (prompts for the password)
NEXT_PUBLIC_INDEXER_URL=http://127.0.0.1:8787 pnpm app
```

On Unichain Sepolia no arbitrageur trades the pool, so every Chainlink update leaves it off the oracle price, and while it sits outside the vault's band, forging and poking revert. `--align` makes the keeper close that gap itself: when the pool is outside the band (the vault's own check, with the hook's current fees), it swaps from the keeper's account through the deployed `PoolAligner` with the limit price at the edge of the band on the side the pool left, as the backtest's arbitrageur does, so it stops there and never overshoots. It checks on new blocks at most every `POLL_MS` (4 seconds by default), and when `--trade` runs in the same process the trader asks for a check as soon as each trade lands. It is off unless the flag is given. `ALIGN_MAX_ETH` and `ALIGN_MAX_USDC` cap what one trade may spend and have no defaults, so the flag fails without them. Selling ETH keeps back twice the estimated gas; selling USDC approves the aligner for that trade only and resets the allowance to zero afterwards. It does nothing while the oracle is stale or the account holds nothing to sell, sends one transaction at a time, and backs off (15 seconds, doubling to 5 minutes) after a failure. The aligner address comes from `poolAligner` in `deployments/unichain-sepolia.json`, or `ALIGNER`. Each alignment is logged with the pool price before and after and the amounts. After the Poolsmith pool each round it checks the outside pool the zapper is pinned to (the key comes from the zapper's `outsideKey`, read once at start), and trades it back to that fee's edge through `PoolAligner.align` under the same caps when it sits further from the oracle than that pool's own fee (0.045% by default), the point past which an arbitrageur would profit. The outside pool has no strategies, so nothing is offered to an autopilot. A failure there is logged and retried on its own backoff without holding up the Poolsmith pool, and when the zapper's pool cannot be read the aligner runs without it. With `--dry-run` it only simulates. The aligner and the keeper's pokes send from the same account with separate guards, so a poke and an alignment landing together can collide on the nonce; the one that loses retries on its next round.

```bash
KEYSTORE=poolsmith-deployer ALIGN_MAX_ETH=0.05 ALIGN_MAX_USDC=100 pnpm service --align
KEEPER_ADDRESS=0x... ALIGN_MAX_ETH=0.05 ALIGN_MAX_USDC=100 pnpm service --dry-run --align
```

### Replayed trades on testnet

Nobody else trades the testnet pool, so a strategy there would earn no fees and its band would rarely be tested. `--trade` starts a trader that replays the mainnet swaps in `data/univ3-usdc-weth-500-*.csv` into Poolsmith's pool in order, from the first swap of 26 October, at the same spacing in time as on mainnet. When the files run out after their 21 days, it starts again from the first. Swaps from one mainnet block become at most one buy and one sell, because the hook's fee engine treats a block as one moment. That comes to about three transactions a minute. Each trade keeps its direction and is scaled by the ratio of Poolsmith's active liquidity to the mainnet pool's liquidity on that row, the rule the backtest uses (`sim/ReplayWeek.t.sol`), so it moves Poolsmith's price as much as it moved mainnet's and fees per dollar of liquidity match mainnet. A swap too small to scale to one unit is skipped.

The replayed weeks had ETH near $2,300 while the testnet oracle is live Chainlink, so the trader replays size, direction and the size of each price move. Each trade moves Poolsmith's price as far as it moved mainnet's, the rule the backtest uses, with a backstop at 5% either side of the oracle price, and `--align` then pulls the pool back to the edge of the vault's no-arbitrage band. Forging and band moves are refused for the moment the pool is outside the band, and swaps and deposits still work while it is out. The pool's price follows Chainlink, and the replay supplies volume and order flow. Each swap names the strategies that are due in its hookData, as the app's swaps do, so the autopilot runs on replayed flow.

The trader sends from its own account, set with `TRADER_KEYSTORE` or `TRADER_PRIVATE_KEY`, so its nonces never collide with the keeper's. `TRADE_MAX_ETH` and `TRADE_MAX_USDC` cap one trade and have no defaults. A cursor in `keeper/data/` lets a restart carry on from the next trade instead of sending the backlog, and a failed swap is logged and dropped rather than sent late. The trader pays the pool's fees on its volume, a few dollars of testnet USDC a week at the demo's size, logs its spend each day and stops when its account cannot cover the next trade. On Unichain Sepolia the app's footer says that the pool's trades are replayed from real Uniswap mainnet weeks and repeat every 21 days.

```bash
KEYSTORE=poolsmith-deployer TRADER_KEYSTORE=<trader keystore> TRADE_MAX_ETH=<eth> TRADE_MAX_USDC=<usdc> \
  ALIGN_MAX_ETH=0.05 ALIGN_MAX_USDC=100 pnpm service --align --trade
KEEPER_ADDRESS=0x... TRADER_ADDRESS=0x... TRADE_MAX_ETH=<eth> TRADE_MAX_USDC=<usdc> pnpm service --dry-run --trade
```

The app reads from the service when `NEXT_PUBLIC_INDEXER_URL` is set. Without it, or if the service is down, the app reads the logs from the RPC itself in 1000-block windows, which works but is slower as the chain grows. The service takes `RPC_URL` (default the public Unichain Sepolia RPC), `VAULT` and `START_BLOCK` (both default from `deployments/` and `broadcast/`), `PORT` (default 8787) and `POLL_MS` (default 4000).

To deploy on Unichain Sepolia, `script/Deploy.s.sol` takes a keystore account: `forge script script/Deploy.s.sol --rpc-url unichain_sepolia --account <keystore> --sender <address> --broadcast`.

Paying with one token needs an outside ETH/USDC pool priced at the oracle. `script/DeployOutsidePool.s.sol` creates Poolsmith's own plain pool at the Chainlink price, seeds it with wide liquidity (20 USDC and the matching ETH by default, `SEED_USDC` to change it) and deploys a zapper pinned to it, rewriting the `zapper` address in `deployments/unichain-sepolia.json` on a broadcast only and keeping every other address, `poolAligner` included. Run it the same way as the deploy script, without `--broadcast` first. `app/scripts/zap-fork-check.ts` runs a USDC-only and an ETH-only deposit against an anvil fork of the chain.

## Partner integrations

No partner integrations.

## Credits

Poolsmith's fee engine is Uniswap Labs' VolatilePair code from [Uniswap/v4-hooks-public](https://github.com/Uniswap/v4-hooks-public) at commit `e354058` (MIT, audited by OpenZeppelin). The fee calculation libraries and HookMiner are vendored unmodified in `src/vendor/`, credited in `src/vendor/uniswap-volatile/README.md`. `PoolsmithHook` reimplements the upstream hook's per-block state machine as an immutable hook with no admin, and says so in its natspec.

The floor, base and limit position pattern comes from Charm Alpha Vaults. Other prior art that shaped the design: Bunni v2 (the hub and hook split, and its 2025 exploit as a rounding lesson), CuratedLP, LP Agent Copy LP, Arrakis, Gamma, Steer, Derive's benchmark-asset performance fees, hookforge EpochRebalance, Alucard from the UHI11 cohort, the Topaz Blue and Bancor and the Drossos et al. LP studies, and the LVR paper by Milionis et al.

The contracts build on Uniswap v4-core and v4-periphery, Solady (EIP-712 and signature checks), OpenZeppelin Contracts (token transfers and the reentrancy guard) and forge-std. All Poolsmith code is written for this project; none is copied from the incubator's workshops or curriculum.
