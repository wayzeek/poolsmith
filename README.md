<p align="center">
  <img src="docs/readme/banner.png" alt="Poolsmith: earn on your ETH and USDC, with no manager" width="100%">
</p>

<p align="center">
  <a href="https://poolsmith.xyz"><b>poolsmith.xyz</b></a> · <a href="docs/design.md">Design doc</a> · <a href="#try-it">Try it</a>
</p>

About half of Uniswap v3 LPs did worse than if they had simply held their two tokens (Topaz Blue and Bancor, 17 pools, 2021). Providing liquidity well takes skill and constant attention, so most people hand it to a managed vault instead, and then they are trusting a person who can change the strategy whenever they like and is paid whether depositors win or lose. In November 2025 Stream Finance lost about $93M on one outside manager's calls.

Poolsmith is a market of LP strategies with no manager. An expert, a **smith**, writes a strategy's rules once, and nobody can change them afterwards, the smith included. You deposit into the strategy you like, anyone can keep it running, and the smith is paid only when you beat simply holding your tokens.

All of it is onchain. The rules, every strategy's record and every payout to a smith live in the contracts, so anyone can check them, and no server or person can change them.

<p align="center">
  <img src="docs/readme/strategies.png" alt="poolsmith.xyz: the strategies on offer, each with its creator and its result against just holding" width="100%">
</p>

## How it works

A smith forges a strategy by choosing its rules: how wide its price range is, when the range moves to follow the price, how often it may move, how much of the money stays spread across every price, a small budget to pay for gas, and the smith's cut. Forging locks the rules and stamps them with a **hallmark**, a fingerprint of those exact rules. Anyone who copies the rules gets the same hallmark, marked as a copy, with a fresh record.

<p align="center">
  <img src="docs/readme/forge.png" alt="Forging a strategy: the rules, a replay of the band on real ETH prices, and the locked summary" width="100%">
</p>

Every strategy lives in one shared ETH/USDC pool on Uniswap v4, and **the Poolsmith hook is what makes "no manager" enforceable**:

| Hook callback | What it guarantees |
| --- | --- |
| `beforeInitialize` | Only the vault can open the pool, so nobody picks its starting price. |
| `beforeAddLiquidity`, `beforeRemoveLiquidity` | Only the vault can provide liquidity, so every position in the pool is a strategy with locked rules. |
| `beforeSwap` | Every swap pays a fee built on Uniswap Labs' VolatilePair design, which rises when the price runs, so arbitrageurs pay LPs more. |
| `afterSwap` | A swap can name strategies that are due to move. The hook moves them inside that swap and pays the swapper from their gas budgets, so rebalancing rides on ordinary trading. |
| `beforeDonate` | Donations are refused, so nobody can pad a strategy's record. |

Anyone can also ask the vault to move a strategy directly. Either way it moves only when its own rules allow it and the pool's price agrees with Chainlink's. The hook has no owner, no settings anyone can change and no way to upgrade it.

```mermaid
flowchart TB
  Smith -- "forges locked rules" --> Vault[PoolsmithVault]
  Depositor -- "USDC or ETH" --> Zapper[PoolsmithZapper] --> Vault
  Vault -- "the only LP allowed" --> Pool[Uniswap v4 ETH/USDC pool]
  Swapper -- "swaps, naming due strategies" --> Pool
  Pool <--> Hook[PoolsmithHook]
  Hook -- "re-centres due strategies" --> Vault
  Hook -- "gas reward from their budgets" --> Swapper
  Zapper -- "swaps part of the deposit" --> Outside[Outside ETH/USDC pool]
  Chainlink -- "ETH/USD, USDC/USD" --> Vault
```

When you withdraw, the vault compares what you get with what holding the same ETH and USDC would be worth. If you are ahead, the smith takes their cut of the difference. If you are behind, they get nothing, and they have to win back your earlier losses before they earn again.

<p align="center">
  <img src="docs/readme/strategy.png" alt="A strategy page: what $1,000 at launch would be worth against just holding, and the deposit panel" width="100%">
</p>

## How it compares

Managed LP vaults such as Arrakis, Gamma and Charm already move liquidity for you. Poolsmith changes who you are trusting.

| | Managed LP vault | Poolsmith |
| --- | --- | --- |
| Where the liquidity sits | A manager decides, and can change the strategy at any time | Fixed by rules locked at forging; nobody can change them |
| When the strategist is paid | Usually a cut of trading fees, whether or not you beat holding | Only on your gain over holding, after earlier losses are won back |
| Who rebalances | The manager or their keeper | Anyone, from any wallet or inside any swap, only when the rules allow and the price agrees with Chainlink |
| What the track record means | One vault's history, even if its strategy changed | One exact set of rules; copies get the same hallmark and a fresh record |
| Who else can LP in the pool | Anyone | Nobody: the hook only lets the vault add liquidity |

Bunni v2 and Arrakis's v4 modules also automate liquidity through hooks, but they are built around a pool's settings or a manager. What Poolsmith adds is a strategy as a published, unchangeable rule set from one smith, paid only on gains over holding, with its rebalancing paid for inside ordinary swaps.

## Does it work?

I replayed the three demo strategies through every Chainlink ETH/USD update and every swap on the mainnet USDC/WETH 0.05% pool from 26 October to 30 November 2026, scaled to Poolsmith's size, with their settings fixed from the 30 days before. Each figure is the result against holding the same deposit untouched.

| Strategy | Range | 26 Oct | 2 Nov | 9 Nov | 16 Nov | 23 Nov | All five weeks | Fees earned |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Active ETH | ±2.4% | **+3.0%** | −6.5% | −5.6% | −2.7% | −0.1% | −11.7% | $4,991 |
| Balanced ETH | ±3.8% | **+2.4%** | −4.7% | −5.8% | −3.6% | −4.6% | −15.5% | $3,643 |
| Steady ETH | ±6.3% | **+1.7%** | −1.0% | −5.5% | −2.8% | −3.3% | −10.5% | $2,167 |
| *ETH price* | | *−2.2%* | *−6.6%* | *−13.6%* | *−5.9%* | *−4.2%* | *−28.9%* | |

In the calm first week every strategy beat holding. Then ETH fell four weeks in a row, 28.9% in all. Any LP position trails holding in a fall like that, because it keeps buying ETH on the way down. A depositor ended 23% to 28% down, against 14.5% for holding and 28.9% for ETH alone. Everyone finished behind holding, so no smith was paid, where a managed vault would still have charged its fees.

<details>
<summary><b>Method, limits and how to reproduce</b></summary>

Each strategy's range comes from how much ETH moved in the 30 days before the run: Active ETH covers about one day's typical move (2.38%), Steady ETH about one week's, and Balanced ETH sits between the two. The gas budgets are the only setting taken from the run itself, sized to what each strategy's moves cost.

The replay is a model, and it leans against the strategies. Mainnet's trades are scaled down to Poolsmith's size, and an arbitrageur with no gas cost pulls the price back after every swap, while mainnet's own arbitrage trades are replayed too, so some arbitrage is counted twice. Strategies only see Chainlink's price, which can lag the market by up to 0.5%. Other LPs and real routers are not modelled.

```bash
REPLAY_RUN=2026-10-26-5w FOUNDRY_PROFILE=sim forge test -vv
python3 -I script/data/summarize_run.py run-2026-10-26-5w
```

The raw data and the fetch and calibration scripts are in `data/` and `script/data/`.

</details>

## Try it

The app is live at **[poolsmith.xyz](https://poolsmith.xyz)** on Unichain Sepolia. A testnet has no real traders, so a bot replays every swap from those five mainnet weeks into the pool at real speed. The testnet strategies earn realistic fees and their ranges really get tested.

| Contract | Address |
| --- | --- |
| PoolsmithHook | [`0x2E839451833dBCdFD7B4A61B50cB0f5FbE816Ae4`](https://sepolia.uniscan.xyz/address/0x2E839451833dBCdFD7B4A61B50cB0f5FbE816Ae4) |
| PoolsmithVault | [`0xaD9a595021630A5FabBc381459e958Ea0467978B`](https://sepolia.uniscan.xyz/address/0xaD9a595021630A5FabBc381459e958Ea0467978B) |
| PoolsmithZapper | [`0x27A94FB522728A2e35FFc3732d32Ecc72813b8C4`](https://sepolia.uniscan.xyz/address/0x27A94FB522728A2e35FFc3732d32Ecc72813b8C4) |

To run it yourself you need Foundry, Node 22 and pnpm:

```bash
git clone --recursive https://github.com/wayzeek/poolsmith && cd poolsmith
pnpm install
forge test
pnpm app          # http://localhost:3000, against the Sepolia deployment
```

<details>
<summary><b>Under the hood: the contracts, the keeper and a local demo</b></summary>

`PoolsmithVault` holds every strategy's positions in the one pool: a slice spread across every price, a main position around the current price, and a smaller one for leftover tokens, the layout Charm Alpha Vaults uses. It tracks each depositor's result against holding and settles the smith's cut when they withdraw. `PoolsmithZapper` lets you deposit or withdraw with a single token in a single transaction (USDC is spent through a permit signature, so there is no separate approval transaction), and checks the swap it makes against Chainlink's price. Every address is in [`deployments/unichain-sepolia.json`](deployments/unichain-sepolia.json), and the reasoning behind each choice is in [docs/design.md](docs/design.md).

`pnpm service` runs the helper process behind the live app. It reads the vault's history for the app's charts, moves strategies when their rules allow it (any wallet could do this job), and on testnet replays the mainnet trades and keeps the pool's price in line with Chainlink, since testnet has no arbitrageurs. The app works without it too, reading straight from the chain.

```bash
KEYSTORE=<keystore> TRADER_KEYSTORE=<keystore> pnpm service --align --trade
```

For a fully local demo with mock price feeds:

```bash
anvil
forge script script/LocalDemo.s.sol --rpc-url http://127.0.0.1:8545 --broadcast \
  --unlocked --sender 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
pnpm app
```

To deploy: `forge script script/Deploy.s.sol --rpc-url unichain_sepolia --account <keystore> --sender <address> --broadcast`, then `script/DeployOutsidePool.s.sol` for the outside pool and zapper. `script/DeployZapper.s.sol` replaces the zapper alone.

</details>

## Tests and safety

`forge test` runs 125 tests, and [CI](https://github.com/wayzeek/poolsmith/actions/workflows/ci.yml) runs them on every push along with the app's and the keeper's own tests. They include fuzz tests on the royalty, share and rounding maths, integration tests against a real v4 PoolManager for forging, depositing, swapping, moving and withdrawing, and an invariant suite that checks, after random sequences of deposits, withdrawals, swaps, moves and claims, that the vault's books match the PoolManager, shares add up, the hook holds nothing and no tokens are left loose.

The contracts are unaudited and deployed only on testnet. Nobody holds an admin key: the hook and the vault have no owner, no settings and no upgrade path. The one outside dependency is Chainlink. A stale or failing feed stops strategies from moving, and it can never block a withdrawal: if the feed misses two of its normal updates in a row, you still withdraw and the smith takes no cut.

## What's next

**Tokenized stocks.** Stock tokens on Robinhood Chain passed $1B of swaps on Uniswap within about seven weeks of launch (Crypto Briefing), while users held only about $13M of them in the first weeks (a Bernstein-cited report, via Tokenist): they trade far more than they are held. A stock's price is set on its exchange, so onchain LPs mostly trade against people who already know it, which is the loss an oracle check and the VolatilePair fee push back on once stock price feeds are wired in. Those pieces exist: Chainlink publishes tokenized-equity feeds, and Uniswap has launched VolatilePair on Robinhood Chain, starting with ETH/USDG. Issuers could let smiths compete to run their stock's liquidity under rules nobody can change, and weekend gaps, when a stock reopens at a different price, could become one more rule smiths compete on. On Elysium, a chain that settles to Hyperliquid's HyperEVM, the hook could read Hyperliquid's stock prices directly, so its price check keeps working on weekends while stock exchanges are closed.

**Morpho, for liquidity.** On Morpho, depositors pick a curator's vault instead of choosing loans themselves. On Poolsmith they pick a smith's strategy instead of managing positions, with one difference: a Morpho curator keeps steering, while a smith sets the rules once and lets go. Next come curators who spread deposits across strategies they can't change, profiles for following the best smiths, and open modules for new strategy types and pairs.

## Partner integrations

**Chainlink.** The vault reads Chainlink's ETH/USD and USDC/USD price feeds on Unichain Sepolia to decide when a strategy may move, to check that the pool's price agrees with the market before any strategy is forged or moved, and to value a withdrawal against simply holding the deposited tokens, which sets the smith's cut (`ETH_USD_FEED`, `USDC_USD_FEED`, `_readFeed` and `oraclePrice` in [`src/contracts/PoolsmithVault.sol`](src/contracts/PoolsmithVault.sol)). The zapper keeps the Poolsmith-pool leg of a single-token deposit inside the band around that price (`_bandLimit` in [`src/contracts/PoolsmithZapper.sol`](src/contracts/PoolsmithZapper.sol)).

**Unichain.** The hook, vault and zapper are deployed on Unichain Sepolia, with the addresses in [`deployments/unichain-sepolia.json`](deployments/unichain-sepolia.json) and the deploy script in [`script/Deploy.s.sol`](script/Deploy.s.sol), and the live app at poolsmith.xyz runs against them.

## Credits

The fee engine is Uniswap Labs' VolatilePair code from [Uniswap/v4-hooks-public](https://github.com/Uniswap/v4-hooks-public) at commit `e354058` (MIT, audited by OpenZeppelin). Its fee libraries and HookMiner are vendored unmodified in `src/vendor/` and credited in [`src/vendor/uniswap-volatile/README.md`](src/vendor/uniswap-volatile/README.md); `PoolsmithHook` reimplements the upstream per-block state machine as an immutable hook. The position pattern follows Charm Alpha Vaults and the split between vault and hook follows Bunni v2. The contracts build on Uniswap v4-core and v4-periphery, Solady, OpenZeppelin Contracts and forge-std.

All Poolsmith code was written for this project, and none is copied from the Uniswap Hook Incubator's workshops or curriculum. Released under the [Business Source License 1.1](LICENSE), which becomes GPL-2.0-or-later on 1 December 2028. The vendored Uniswap Labs code in `src/vendor/` stays under its [MIT licence](src/vendor/LICENSE).
