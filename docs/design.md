# Poolsmith: design

Poolsmith lets anyone forge an LP strategy, publish it, and earn royalties when the people who deposit into it beat simply holding. A forged strategy's rules never change and nobody operates it. All strategies live as positions in one shared Uniswap v4 pool whose hook makes that pool Poolsmith's alone and prices every swap with Uniswap Labs' VolatilePair fee engine. A smith with a new idea forges a new version; depositors choose whether to move.

Tagline: "Forge an LP strategy once. It runs itself, nobody can change it, and you earn only when it beats holding."

Theme: UHI11 "Active Management & Curation": strategies LPs opt into, oracle-triggered rebalancing, and performance fees with strategy migration.

## The problem

Managed LP vaults ask depositors to trust a manager's judgement week to week. Managers can change strategy, cherry-pick backtests and take risks depositors never agreed to; the Stream Finance collapse (Nov 2025, about $93M) came from one external manager's discretion. Doing it yourself mostly loses: in the Topaz Blue/Bancor 2021 study of 17 Uniswap v3 pools, 49.5% of LPs did worse than holding, with about $199M of fees against $260M of impermanent loss, and Drossos et al. found ETH/USDC-type pools averaged -0.61% against holding over 700 days. Since v4 protocol fees went live on 27 Jul 2026, LP margins are thinner still.

Poolsmith removes discretion instead of insuring against it. What a depositor reads is what runs, and results are public from the first block.

## Who it helps

Depositors get managed LP exposure with rules they can read and nobody can change, and pay a royalty only on gains over holding. Smiths build a public record and earn without running a fund or taking custody. Token teams, later, can launch their main pool on Poolsmith and let smiths compete to manage its liquidity.

## How it works for people

A smith opens the forge and sets the template's sliders: range width, re-centre trigger (how far the oracle price may drift from the range centre), cooldown, maximum rebalances in any 24 hours, floor size (the share kept as full-range liquidity), keeper budget (the share of fees set aside to pay for rebalances), and royalty rate. They seed a first deposit and forge. The strategy gets a hallmark, a hash of its full configuration, which records when that exact configuration was first registered and labels later identical copies. The strategy page shows the smith's own deposit and how concentrated the strategy's funding is.

A depositor reads the rules in plain English, sees what $1,000 put in at the strategy's launch is worth now against just holding the same ETH and USDC, and deposits ETH and USDC, or just one of them. They can withdraw in any block after the one they deposited in. On each withdrawal, if they are ahead of simply holding what they deposited, counting earlier withdrawals, the smith earns the royalty rate of that gain; otherwise the smith gets nothing.

A smith who wants different rules reforges: a new strategy with a new hallmark, linked to its parent (only the parent's own smith can claim that link), with an empty record. The old one keeps running. Moving is a withdrawal (royalty settled) followed by a deposit. A smith can also retire a strategy, a one-way switch that closes it to new deposits; withdrawals stay open forever.

## Architecture

Two core contracts, split the way Bunni v2 splits its hub and hook (credited), plus a replaceable zapper for single-token deposits that holds no funds between transactions. The hook is deployed first, at a mined address, naming the vault's predicted address; the vault's constructor checks that the hook names it and initialises the pool at the oracle price, so no one else can initialise it first.

### PoolsmithHook

One non-upgradeable hook on one ETH/USDC dynamic-fee pool, at an address mined with Uniswap's HookMiner (v4-hooks-public). No admin, no setters; every setting is fixed in the constructor.

- `beforeInitialize`: accepts only the one fixed PoolKey (native ETH and USDC, dynamic-fee flag, tick spacing 2) and only from the vault, whose constructor initialises the pool at the oracle price in the same transaction it is deployed. `PoolManager.initialize` is public and passes the caller to the hook, so without this anyone could initialise the pool first at a bad price.
- `beforeAddLiquidity` and `beforeRemoveLiquidity`: revert unless the `sender` argument (the account that called the PoolManager) is the vault, so outside LPs cannot add liquidity directly.
- `beforeDonate`: always reverts, so nobody can inflate a strategy's fees by donating.
- `beforeSwap`: runs Uniswap's VolatilePair fee engine, the complete per-block state machine and not only the maths (`VolatileFeeCalculation`, `RelativeMoveLibrary` and the block-state handling, MIT, audited by OpenZeppelin in October 2026, credited). The fee is set per direction from the pool price, the block and the swap direction: a resting spread, a skew toward the side the price moved to, a one-block surcharge on backruns, and an in-block term that grows with displacement. It adds about 28k gas per swap.
- `afterSwap`: lets a swap carry rebalancing. A swapper lists up to two strategy ids in `hookData`, and the hook hands them to the vault's `onSwap`. The vault re-centres each one its rules allow, with the same checks as `poke` (fresh oracle, pool inside the band, trigger, cooldown, daily limit), and pays the swapper the cost of the move from that strategy's keeper budget, in the swap's own currency and never more than the swap's unspecified amount. A strategy that cannot move, or cannot pay in that currency, is skipped, and a failure inside `onSwap` is caught, so a named strategy can never make the swap revert.

### Fee engine settings

Uniswap runs the same rates on Ethereum (12 s blocks) and Robinhood Chain (about 0.1 s blocks) and scales caps and thresholds with block time, multiplicatively. Unichain's 1 s blocks sit between, so each cap and threshold is interpolated on a log scale, R × (E/R)^α with α = ln(10)/ln(120) ≈ 0.481:

`[restingSpread 390, backrunCapture 500000, midFadeRate 4000000, maxMidFade 97, skewRate 1000000, maxSkewStep 105, maxSkew 347, backrunThreshold 217, restoreFraction 1000000, restoreThreshold 217]` (millionths)

These pass the engine's own validators (`maxSkew` between half and all of the spread, `maxSkewStep ≤ 2·maxSkew − spread`). The backrun surcharge window is 1 block: Uniswap's Robinhood window of 2 blocks is about 0.2 s, and the smallest window Unichain can express is one 1 s block. These are a principled starting point, not a proven calibration; the demo tests them against a replayed week, and the engine's documented accepted behaviours (waiting past the window, tiny intervening trades) apply.

Tick spacing is 2, a design choice following Uniswap's own pattern rather than a derived invariant: its VolatilePair pools use 4 on Ethereum and 1 on Robinhood Chain, and on both one tick step is about half the resting spread; half of 390 millionths is about 2 ticks. The resulting 0.02% placement grid is far finer than strategy widths of several percent. The value is confirmed by a gas benchmark with many distinct strategy edges before deployment, since the pool's tick spacing can never change.

### PoolsmithVault

Owns every position in the pool and keeps each strategy's books.

**Positions.** Each strategy has up to three positions, told apart by salt (`keccak256(strategyId, kind)`): a full-range floor, a base range and a limit range. v4 tracks fees per position, so each strategy's earnings are separate by construction. ERC-6909 claims are per currency, so the vault keeps an internal ledger per strategy, plus the smiths' accrued royalties and keeper rewards, and reconciles every currency against its actual backing.

**Floor.** Every strategy keeps a full-range position with positive liquidity at all times; its size is a smith setting, shown on the strategy page. While any strategy exists, the pool has no empty price ranges, which removes the literal empty-tick weakness noted in the VolatilePair audit and prevents empty-position reverts. It does not make price manipulation expensive (a thin floor is cheap to move); that protection comes from the fee engine and the oracle guard, and its cost is measured in testing rather than claimed. The floor's inventory and its results count in the strategy's returns and royalties.

**Rebalancing: `poke(strategyId)`.** Permissionless. It rebalances when the strategy's range centre is further from the oracle price than its trigger, its cooldown has passed, its rolling 24-hour limit allows it, the oracle is fresh, and the pool price sits inside the no-arbitrage band the current fees allow: with oracle price Q and the current directional fees, `(1 − f_buy)·Q ≤ P ≤ Q / (1 − f_sell)`. Inside that band the gap is ordinary arbitrage friction; outside it, something is off, so the poke refuses.

**The move.** A rebalance never swaps. Following Charm Alpha Vaults (credited), it removes the base and limit positions (principal plus fees arrive in one delta), adds the new base position with as much of both tokens as fits, places the leftover single token in a limit position bounded against the oracle price, and settles per currency so that removal credits plus claims burned equal addition debits plus claims minted. The floor never moves.

**Paying for moves.** The caller is repaid the cost of a canonical poke: its metered gas plus a fixed overhead measured in tests, at the block's base fee, plus the L1 data fee the OP-stack gas price oracle quotes for the fixed canonical `poke` calldata (so padding a transaction earns nothing). Rewards come from a keeper budget: each time fees are collected, a fraction β of them (a smith setting, shown on the page, always below 1 so depositors always keep part of every fee) is credited to the budget, and a reward is paid only when the range actually changes and only up to what the budget holds, from its ETH first and then its USDC at the oracle price. Principal is never touched, and the budget stays the depositors' money: it counts in every share, deposits buy into it and withdrawals take their slice of it, so keepers and swappers can draw on it only through rewarded moves. The trigger must be at least one tick spacing, so every allowed poke moves the range. The meter runs inside the unlock callback, so the 1/64 of gas each outer call withholds cannot inflate it with a larger gas limit, and the fixed overhead (measured at about 52k gas) covers the rest of the transaction. The reward matches the gas before refunds, so a standalone poke covers its cost rather than turning a profit. A move can also ride inside a swap (see `afterSwap`), where a trader who is swapping anyway collects a similar reward, paid in the swap's own currency. On testnet, where nobody else trades, Poolsmith's own helper makes most moves; a priority-fee allowance and a bounded bounty for standalone keepers are on the roadmap.

**Oracle.** The reference price is ETH/USD divided by USDC/USD (both Chainlink feeds exist on Unichain Sepolia), normalised for decimals. A reading must be positive and no older than the feed's heartbeat (86,400 s for both), and a feed that reverts counts as no reading, so a broken feed can stop pokes but never withdrawals. `poke` refuses on a stale reading. The royalty uses the last valid reference price when the current one is stale, so exits never wait on the oracle; during an outage the royalty is priced at that last valid price. That fallback lasts at most one further heartbeat; beyond it no royalty is charged on the withdrawal, which a depositor could exploit only during a Chainlink outage of more than two days. Both rules are disclosed on the strategy page.

**Deposits and withdrawals.** The vault credits shares and basis only to the caller, or to a beneficiary who signed an authorisation for that exact deposit (see PoolsmithZapper), so no one can push a deposit into another account to reset its one-block lock or alter its basis. Before any deposit or withdrawal the vault collects the strategy's outstanding fees into its ledger (a zero-liquidity modification on each non-empty position; empty positions are skipped, since v4 reverts on them), so newcomers cannot buy earlier earnings. Deposits scale all of a strategy's positions proportionally and mint shares by liquidity fraction; the oracle plays no part in minting. A deposit can be withdrawn in any later block, which stops anyone wrapping a deposit and withdrawal around a single swap through the vault. Withdrawing q shares pays q / totalSupply of each of the strategy's assets in kind, with no oracle check. Each strategy's seed mints at least 10⁹ locked shares, so rounding on any deposit stays below one-billionth of its value; zero-share deposits revert, and deposits and withdrawals take user minimums. Shares round in the vault's favour. Bunni v2 lost about $8.4M in September 2025 to a withdraw rounding error compounded over 44 small withdrawals, so dust and extreme-imbalance states are fuzzed. Shares are non-transferable in v1.


**Royalty.** Each depositor has a basis (b0 ETH, b1 USDC, the amounts actually accepted, accumulated over deposits), a running realised result R in USDC, and a charged base C starting at 0, all kept after a full exit. On withdrawing q of their s shares, at reference price P:

- the basis slice is g = q / s of (b0, b1), and its value if held is H = g·b0·P + g·b1;
- the payout (p0, p1) has value A = p0·P + p1;
- R increases by A − H;
- the royalty is rate × max(0, R − C), taken pro rata from the payout and credited to the smith in the vault, which the smith withdraws separately; then C becomes max(C, R);
- the basis is reduced by g; the final exit consumes all remaining basis.

The rate is any value from 0 to 100% that the smith sets at forge; it can never change. C is a per-depositor high-water mark on realised results: a depositor who lost and later recovered pays nothing until they are above their lifetime break-even, and never pays twice on the same gain. A royalty already paid is not refunded if later withdrawals lose money. The basis rounds in the depositor's favour (rounding it down would invent gains), and fractional royalty carries forward rather than being rounded away. Royalties accrue in the vault and the smith pulls them, so a smith who cannot receive tokens can never block a withdrawal.

**Hallmarks.** `hallmark = keccak256(full configuration including royalty)`. The first registration is labelled as first registered (a pending forge can be copied from the mempool, so it is not proof of authorship); later identical ones are labelled as copies. Copying is treated as competition: a copy starts with an empty record.

**Records.** Every deposit, withdrawal, rebalance and fee change emits an event, and the app measures each strategy's record from them, per share from its launch, the first deposit. "$1,000 at launch" is a $1,000 deposit at that first share price: it is worth that many shares at today's value per share, against just holding the ETH and USDC behind one launch share at today's oracle price, and it has earned the fees accrued per share since. Those fees include the part set aside for the keeper's gas budget, which still belongs to depositors. Later deposits and withdrawals do not move the record, and a depositor's swap costs before their shares were minted are not part of it.

**Ranking.** A strategy is ranked once it has been live a week and its band has moved at least once. A week spans one full cycle of weekday and weekend trading. The band move guards against luck. In a week when ETH barely moves, a band earns fees without ever being tested, and that week alone says little about the rules. A move by a keeper or by a swap's autopilot counts; the seeding at forging does not. The same rule decides strategy ranks, smith ranks and the "Ranked" badge.

### PoolsmithZapper

A position needs both tokens in the strategy's current mix, so a depositor holding only USDC (or only ETH) needs part of it swapped first. The zapper does this in one transaction. It is separate from the vault so the immutable vault never calls external routers, and it can be replaced.

**Splitting the swap.** Part of the swap goes through the Poolsmith pool, called through the PoolManager directly, so its fee goes to Poolsmith strategies. The rest goes to one pinned outside ETH/USDC v4 pool, fixed when the zapper is deployed and checked not to be Poolsmith's; both legs run in the same PoolManager unlock, so no router is involved and the path can never route back through Poolsmith. The in-pool leg has two limits, and the tighter one becomes its swap price limit. The first is the outside pool's quote for the remainder, with fees counted on both sides, so a large deposit stops paying price impact in the Poolsmith pool once outside liquidity is cheaper; that extra impact would go to the arbitrageur who pushes the price back, not to Poolsmith depositors. The second is the no-arbitrage band edge on the swap's side (`Q / (1 − f_sell)` when buying ETH, `(1 − f_buy)·Q` when selling it), computed with the fees the hook would charge at that price. It keeps the in-pool leg from following an outside price the oracle disagrees with, and from leaving the pool outside the band `poke` requires. The band is narrower than Chainlink's 0.5% update threshold, so the in-pool share is often small and sometimes zero. When the oracle is stale, the zapper refuses an in-pool leg, so the whole swap goes to the outside pool. A leg whose pool already sits at or beyond its price limit is skipped and its input returned, rather than reverting. The frontend computes the split offchain from quotes and passes the in-pool price limit; the zapper checks that limit against the band edge onchain, and the signed minimums catch a stale or wrong quote.

**Depositing.** The user signs an EIP-712 authorisation naming the strategy, the zapper, the input token and the most they spend, the minimum amount of each token deposited, a nonce and a deadline. The vault itself checks the signature, the named zapper, the nonce, the deadline and the minimums, so no zapper can skip them, before crediting shares and basis to the user; the input token and spending cap are enforced by the zapper the user named, since the vault never sees the swap. A signer can cancel an unused nonce. The minimums are on the amounts the vault accepts, so they bound the outcome of both swap legs without needing a price. The vault records the accepted amounts as the basis, so the benchmark is holding the mix the depositor entered with, not the USDC they started from; otherwise a smith would earn royalties on ETH's price moves rather than on the strategy. Anything that does not fit is refunded.

**Withdrawing to one token.** The user signs an authorisation naming the strategy, the shares, the output token, the minimum output, the recipient, the zapper, a nonce and a deadline. The vault settles the royalty on the in-kind payout, updates its own state, sends the payout to the zapper, lets it swap, and reverts unless the recipient's balance of the output token rose by at least the minimum. The recipient can be neither the zapper nor the vault, so that balance check means something.

**Records.** The zapper emits a `Zapped` event, so the strategy page shows fees from zaps separately from other swap fees. A smith zapping in and out would otherwise inflate their own fee record, at a cost to themselves since those fees are shared with every strategy in range.

## Demo strategies

Smith settings are choices, not protocol values. The three demo strategies tie theirs to ETH's own volatility, measured once from the 30 days of Chainlink history before the replayed run begins on 26 October (2.38% a day):

- **Active ETH**: range ±1 day of volatility, re-centre when the price moves half the width from the centre, cooldown of one Chainlink update, 24-hour limit set from the expected number of such moves per day, floor 10%, royalty 20%.
- **Balanced ETH**: range at the geometric mean of the other two widths, since a band's width grows with the square root of the time it covers, taken as the even number of ticks at or below it; the same trigger, cooldown and limit rules, and the midpoints of the other two's floor and royalty, 17.5% and 15%.
- **Steady ETH**: range ±1 week of volatility (daily × √7), the same trigger, cooldown and limit rules, floor 25%, royalty 10%.

The run replays every full Monday-to-Monday week from 26 October to 30 November, the last full week before submission, with these settings fixed. The first week is calm (ETH −2.2%), and ETH then falls four weeks running, 28.9% over the run. Each strategy's keeper budget is set to the share of fees its rebalances cost over the run, so the keeper shares are calibrated on the run itself; the band, floor and royalty rules are fixed before it. The app's backtest shows the first three of these weeks (26 October to 16 November), the build's original run; the testnet trader replays all five. The floor and royalty values only make the strategies differ for the demo.

## Open problems

- **Cold start and routing.** The pool starts empty and must win flow from the large ETH/USDC pools. Uniswap's router routes no hooks on Unichain Sepolia, and on mainnet a hook with swap callbacks or dynamic fees needs Uniswap Labs' allowlist review (verified source, not upgradeable, not extractive), which this hook is built to meet. Go-to-market: start with new tokens that have no dominant pool, then seek allowlisting. Aggregator hooks pull outside liquidity into v4 and do not help here.
- **ETH/USDC is a hard pair for LPs.** Most strategies may trail holding; the fee engine reduces arbitrage leakage but does not remove it. In the replayed run all three demo strategies beat holding in the calm first week and trail it over the five weeks, since ETH fell 28.9% across them.
- **Oracle lag.** Chainlink updates on a 0.5% move or daily, so in fast markets the guard can refuse rebalances exactly when they are needed. v1 checks only that answers are positive and within the heartbeat; round completeness, price bounds and an L2 sequencer-uptime check are not yet applied.
- **Slow JIT.** No finite lock makes it impossible to park liquidity before a predictable trade; the one-block lock only removes the single-swap version.
- **Immutable means bugs are immutable.** No pause and no upgrade; withdrawals always work, and fixes ship as new versions depositors move to.
- **Gas per strategy.** Each strategy adds range edges for swaps to cross; to be measured.
- **MEV around pokes** is bounded by the guard and the fee engine, not removed.
- **Self-funded records.** A smith who supplies most of a strategy's liquidity can wash-trade fees back to themselves cheaply and lift its rank. Ranks do not guard against this yet. The "Beat holding" badge counts only from the first deposit by someone other than the creator, but ranks have no such limit.
- **Smiths are paid only at withdrawal**, so long-term holders pay late.
- **No organic flow on testnet.** Nobody else trades the Unichain Sepolia pool, so the keeper's trader replays the mainnet swaps of 26 October to 30 November into it at their real spacing, scaled to Poolsmith's liquidity as the backtest scales them, and loops every 35 days. Each trade moves Poolsmith's price as far as it moved mainnet's, with a backstop at 5% either side of the oracle price, and the aligner then pulls the pool back to the edge of the vault's band and keeps the outside pool within its fee of the Chainlink price. Forging and band moves are refused for the moment the pool is outside the band, and swaps and deposits still work while it is out. So the replay supplies real-sized volume, order flow and price moves, and the fees it pays are realistic, but the price itself follows Chainlink rather than mainnet's path. The losses LPs take to better-informed traders come from the aligner's trades, not from mainnet's flow. The app's footer on testnet says that its trades are replayed from real Uniswap mainnet weeks.
- **Outside liquidity on testnet.** The zapper's outside leg needs outside ETH/USDC liquidity; on Unichain Sepolia that may be thin, so the demo deploys a plain ETH/USDC pool as the outside liquidity.
- **Regulation.** A share of other people's gains resembles a curator or adviser fee.

## What's next

Patient single-token deposits, where the leftover token waits as a limit range that other swaps fill and joins the strategy at the next poke (this needs oracle-priced shares, which v1 avoids), third-party rule modules, a social layer and following smiths, guilds (curators allocating across strategies), transferable shares, multi-pool strategies, a stablecoin version on StablePair's fee logic, and an optional protocol cut of royalties.

## Credits and prior art

Uniswap Labs VolatilePairHook fee engine and HookMiner (v4-hooks-public, MIT), Charm Alpha Vaults (base and limit positions), Bunni v2 (hub and hook split; its 2025 exploit as a rounding lesson), CuratedLP, LP Agent Copy LP, Arrakis, Gamma, Steer, Derive vault fees (benchmark-asset performance fees), hookforge EpochRebalance, Alucard (UHI11 cohort), Topaz Blue/Bancor and Drossos et al. LP studies, the LVR paper (Milionis et al.).
