<p align="center">
  <img src="docs/readme/banner.png" alt="Poolsmith: earn on your ETH and USDC, with no manager" width="100%">
</p>

<p align="center">
  <b>Earn on your ETH and USDC with no manager. Strategies are forged once and nobody can change them.</b><br>
  A Uniswap v4 hook and vault on Unichain, built for the Uniswap Hook Incubator (UHI11).
</p>

<p align="center">
  <a href="#results-from-five-real-weeks">Results</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#deployed-on-unichain-sepolia">Contracts</a> ·
  <a href="#run-it">Run it</a> ·
  <a href="docs/design.md">Design doc</a>
</p>

| | |
| --- | --- |
| **No manager** | Anyone can trigger a rebalance, and it happens only when the strategy's own rules allow it. |
| **Rules locked forever** | Nobody can edit, pause or upgrade a strategy once it is forged, its creator included. |
| **Paid only on gains over holding** | The creator's royalty comes only from a depositor's gain over simply holding. |
| **Live on Unichain Sepolia** | Hook, vault and zapper deployed, with 114 Foundry tests including fuzz and invariant suites. |

About half of Uniswap v3 LPs ended up worse off than if they had simply held their two tokens (Topaz Blue and Bancor, 17 pools, 2021). Managed vaults fix the effort but ask you to trust a manager who can change course at will and is paid whether you win or lose, the discretion behind the Stream Finance collapse in November 2025 (about $93M). On Poolsmith an expert, the **smith**, publishes a strategy's rules once, and every strategy's record is public from its first block.

## Results from five real weeks

The three demo strategies were replayed through every Chainlink ETH/USD update and every swap on the mainnet USDC/WETH 0.05% pool from 26 October to 30 November 2026, scaled down to Poolsmith's size. Their settings were fixed from the 30 days before the run and never tuned to it. Each figure is a $46,400 depositor's result against simply holding the same deposit.

| Strategy, vs holding | Range | 26 Oct | 2 Nov | 9 Nov | 16 Nov | 23 Nov | All five weeks | Fees earned |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Active ETH | ±2.4% | **+3.0%** | −6.5% | −5.6% | −2.7% | −0.1% | −11.7% | $4,991 |
| Balanced ETH | ±3.8% | **+2.4%** | −4.7% | −5.8% | −3.6% | −4.6% | −15.5% | $3,643 |
| Steady ETH | ±6.3% | **+1.7%** | −1.0% | −5.5% | −2.8% | −3.3% | −10.5% | $2,167 |
| *ETH price (for context)* | | *−2.2%* | *−6.6%* | *−13.6%* | *−5.9%* | *−4.2%* | *−28.9%* | |

Each column is the week starting that Monday. Holding means the same 50/50 deposit left untouched, which is a strict benchmark. Any LP position, Poolsmith's or a plain Uniswap one, trails it when the price trends one way, because the position sells ETH as it rises and buys it as it falls, and fees have to outrun that. In the calm first week, when ETH moved 2.2%, all three strategies beat holding by 1.7% to 3.0%. ETH then fell four weeks running, 28.9% over the run. A depositor ended 23.4% (Steady ETH) to 27.7% (Balanced ETH) down, against 14.5% for holding and 28.9% for ETH alone. Every depositor finished behind holding, so no smith earned a royalty.

<details>
<summary><b>Method, limits and how to reproduce</b></summary>

Active ETH's range is ±1 day of ETH volatility, Steady ETH's ±1 week, and Balanced ETH's the geometric mean of the two, all measured on the 30 days of Chainlink history before 26 October (one day of volatility was 2.38%). The keeper shares are the one calibrated setting: each is set from the gas its rebalances used in the run, as a cost model, at 3 to 4 millionths of fees.

The replay is a model. Flow is mainnet's, scaled by the ratio of liquidity, and fills in Poolsmith only while its price beats mainnet's. An arbitrageur with no gas cost and no competition pulls Poolsmith back to mainnet's band after each swap, and mainnet's own arbitrage swaps are also in the flow, so some arbitrage is counted twice; both push the results down. Strategies see only Chainlink, which lags by up to its 0.5% price deviation threshold. Values are marked at the oracle price and include fees not yet collected. Other LPs and real routers are not modelled.

```bash
REPLAY_RUN=2026-10-26-5w FOUNDRY_PROFILE=sim forge test -vv     # the run in the table
python3 -I script/data/summarize_run.py run-2026-10-26-5w       # per-week summary
```

The settings in `data/` already hold the calibrated keeper shares, so these two commands reproduce the table. The raw data (Chainlink rounds from 26 September to 30 November and the mainnet swaps for each week) is in `data/`, and the fetch and calibration scripts are in `script/data/`. Results go to `out-sim/`, which is not committed.

</details>


## How it works

<p align="center">
  <img src="docs/readme/strategy.png" alt="A strategy page: the rules in plain words, $1,000 at launch against holding, and the deposit panel" width="100%">
</p>

All strategies live as positions in **one shared ETH/USDC pool**. Its hook makes the pool Poolsmith's alone (only the vault can add or remove liquidity) and prices every swap with Uniswap Labs' VolatilePair fee engine, which charges arbitrageurs who chase a price move and hands part of what they take back to the LPs.

A smith sets seven rules on the forge page: range width, how far the price may drift before the range re-centres, cooldown, maximum moves per day, how much stays full-range, the keeper budget and the royalty rate. Forging locks them and gives the strategy a hallmark, the hash of its rules drawn as four punch marks. Forging the same rules again is allowed, but the copy is labelled as one and starts with an empty record.

Rebalancing has no privileged keeper. Anyone can call `poke`, and it succeeds only when the strategy is due, the Chainlink price is fresh and the pool sits inside the no-arbitrage band around that price. A swap can also carry the ids of due strategies in its hookData, and the hook re-centres them inside the swap and pays the swapper from those strategies' keeper budgets. Either way the caller is paid back its gas from the strategy's keeper budget.

```mermaid
flowchart TB
  users([Smith, depositor, anyone]) -- "forge, deposit, poke" --> vault
  users -- "one token" --> zapper[PoolsmithZapper]
  zapper --> vault
  zapper -- "swap leg" --> outside[(Outside pool)]
  chainlink[[Chainlink]] -- "price check" --> vault
  vault[PoolsmithVault] -- "only LP" --> pm[(Poolsmith pool<br/>in PoolManager)]
  swapper([Swapper]) -- "swap" --> pm
  pm --> hook[PoolsmithHook<br/>fees, autopilot]
  hook -- "re-centre due strategies" --> vault
  classDef ink fill:#0b0c10,stroke:#0b0c10,color:#fafaf7
  classDef paper fill:#fafaf7,stroke:#0b0c10,color:#0b0c10
  classDef blue fill:#2338d9,stroke:#2338d9,color:#fafaf7
  class vault,hook ink
  class zapper,pm,outside,chainlink paper
  class users,swapper blue
```

<p align="center">
  <img src="docs/readme/home.png" alt="Home page: strategies ranked against holding, with their creators and records" width="100%">
</p>

The app lets a smith forge a strategy, lets depositors deposit and withdraw with one token or two, shows each strategy's live record beside its backtest, and compares strategies and smiths on a leaderboard. On Unichain Sepolia the pool trades real mainnet order flow: a trader replays every swap from five weeks of the mainnet USDC/WETH 0.05% pool at real speed, scaled to Poolsmith's liquidity, so testnet strategies earn real-shaped fees and their bands get tested.

<details>
<summary><b>The three contracts in more detail</b></summary>

`PoolsmithHook` owns the pool's fees. It runs the VolatilePair per-block state machine as an immutable hook with no admin: a resting spread, a skew toward the side that rebalances the pool, and a one-block surcharge that takes half of a backrun's move. It refuses liquidity changes from anyone but the vault, refuses donations, and runs the autopilot after a swap that names strategy ids. A failed autopilot never reverts the swap.

`PoolsmithVault` holds every strategy's positions in that one pool. Each strategy keeps a floor position across the full range, a base position centred on the price and a limit position for the leftover token (the Charm Alpha Vaults pattern). It tracks each depositor's cost against holding and settles the royalty on withdrawal, with a high-water mark so a smith is never paid twice for the same gain and earlier losses are made back first. A keeper is paid for the gas used, a fixed overhead and the L1 data fee, up to what the strategy's budget holds.

`PoolsmithZapper` lets a depositor bring a single token, or withdraw into one. It splits the swap between Poolsmith's pool and one pinned outside pool, checks the Poolsmith leg against the oracle band, and deposits through a signed EIP-712 authorisation. The vault never calls an outside router.

The full design, with the reasoning behind each choice and the open problems, is in [docs/design.md](docs/design.md).

</details>

<details>
<summary><b>How performance is measured and ranked</b></summary>

A strategy's live record is measured per share from its launch. The app shows it as $1,000 put in at launch: what it is worth now after the royalty, what holding the ETH and USDC behind one launch share would be worth at today's price, the difference, and the fees earned. Later deposits and withdrawals do not move these figures.

A strategy is ranked once it has been live for a week and its band has moved at least once. A week covers weekday and weekend trading, and the band move guards against luck: in a week when ETH barely moves, a band earns fees without ever being tested.

</details>

## Deployed on Unichain Sepolia

| Contract | Address |
| --- | --- |
| PoolsmithVault | [`0xaD9a595021630A5FabBc381459e958Ea0467978B`](https://sepolia.uniscan.xyz/address/0xaD9a595021630A5FabBc381459e958Ea0467978B) |
| PoolsmithHook | [`0x2E839451833dBCdFD7B4A61B50cB0f5FbE816Ae4`](https://sepolia.uniscan.xyz/address/0x2E839451833dBCdFD7B4A61B50cB0f5FbE816Ae4) |
| PoolsmithZapper | [`0xA29A1631ed04e3EB0DBc47338Cf122eD915d5b38`](https://sepolia.uniscan.xyz/address/0xA29A1631ed04e3EB0DBc47338Cf122eD915d5b38) |
| PoolAligner | [`0x5BE6639A89c1181425B34a23bc76E47CCF21eb3D`](https://sepolia.uniscan.xyz/address/0x5BE6639A89c1181425B34a23bc76E47CCF21eb3D) |

The pool uses Unichain Sepolia's PoolManager, USDC and Chainlink ETH/USD and USDC/USD feeds; every address is in [`deployments/unichain-sepolia.json`](deployments/unichain-sepolia.json). Testnet has no arbitrageurs, so the keeper's `--align` mode keeps both Poolsmith's pool and the outside pool near the oracle price, as an arbitrageur would on mainnet.

## Run it

You need Foundry, Python 3, Node 22 and pnpm.

```bash
git clone --recursive https://github.com/wayzeek/poolsmith && cd poolsmith
pnpm install
forge test        # 114 tests, including fuzz and invariant suites
pnpm abi          # build and export the ABIs the app and keeper use
```

For a local demo with mock feeds at the start of the replayed run:

```bash
anvil
forge script script/LocalDemo.s.sol --rpc-url http://127.0.0.1:8545 --broadcast \
  --unlocked --sender 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
pnpm app          # http://localhost:3000
```

The script broadcasts from anvil's default account 0, and the demo strategies are forged by accounts 2, 3 and 4, so import one of those keys (anvil prints them at start) to see a creator's page. The mock feeds go stale after 24 hours; redeploy on a fresh anvil after that.

<details>
<summary><b>Indexer, keeper and testnet trader</b></summary>

`pnpm service` runs one local process that indexes the vault's events (the public Unichain Sepolia RPC limits `eth_getLogs` to 1000 blocks), serves them at `http://127.0.0.1:8787/logs`, takes an hourly snapshot of every strategy for the app's charts, and runs the keeper. The app reads from it when `NEXT_PUBLIC_INDEXER_URL` is set and falls back to the RPC otherwise.

```bash
pnpm service --no-keeper                                   # index and serve only, no key needed
KEYSTORE=<foundry keystore> pnpm service                   # index, serve and keep (prompts for the password)
KEYSTORE=<keystore> TRADER_KEYSTORE=<keystore> \
  TRADE_MAX_ETH=<eth> TRADE_MAX_USDC=<usdc> ALIGN_MAX_ETH=<eth> ALIGN_MAX_USDC=<usdc> \
  pnpm service --align --trade                             # also align pools and replay mainnet trades
NEXT_PUBLIC_INDEXER_URL=http://127.0.0.1:8787 pnpm app
```

The keeper simulates `poke` for every strategy and sends it only when the budget covers the gas. `--align` trades a pool back to the edge of its band when it drifts past it, capped per trade by `ALIGN_MAX_ETH` and `ALIGN_MAX_USDC`. `--trade` replays the mainnet swaps in `data/` into the testnet pool at their original spacing, at most one buy and one sell per mainnet block, restarting after 35 days. Each replayed swap names the due strategies, so the autopilot runs on replayed flow. The trader sends from its own account and stops when it can no longer pay. `--dry-run` with `KEEPER_ADDRESS` (and `TRADER_ADDRESS`) simulates without sending.

To deploy: `forge script script/Deploy.s.sol --rpc-url unichain_sepolia --account <keystore> --sender <address> --broadcast`. `script/DeployOutsidePool.s.sol` then creates the outside pool at the Chainlink price and deploys a zapper pinned to it.

</details>

## What's next

Poolsmith is built for ETH/USDC today. The next market is tokenized stocks: their price is set on an exchange, so on-chain LPs mostly trade against arbitrageurs who already know it, which is the loss the oracle check and the VolatilePair fees reduce, and Chainlink already publishes feeds for them. Stocks stop trading at weekends and some issuers restrict who may hold them, so strategies will need rules for that first. After that come new pairs, smith profiles and following, and curators who spread deposits across strategies.

## Partner integrations

No partner integrations.

## Credits

The fee engine is Uniswap Labs' VolatilePair code from [Uniswap/v4-hooks-public](https://github.com/Uniswap/v4-hooks-public) at commit `e354058` (MIT, audited by OpenZeppelin). Its fee libraries and HookMiner are vendored unmodified in `src/vendor/` and credited in [`src/vendor/uniswap-volatile/README.md`](src/vendor/uniswap-volatile/README.md). `PoolsmithHook` reimplements the upstream hook's per-block state machine as an immutable hook with no admin, and says so in its natspec.

The base and limit position pattern follows Charm Alpha Vaults, and the split between the vault and the hook follows Bunni v2.

The contracts build on Uniswap v4-core and v4-periphery, Solady, OpenZeppelin Contracts and forge-std. All Poolsmith code is written for this project; none is copied from the incubator's workshops or curriculum.
