# Poolsmith

Poolsmith is a marketplace for Uniswap v4 LP strategies that can't be changed once they go live. A strategy's creator, the smith, sets its rules up front, one shared ETH/USDC pool on Unichain runs every strategy, and the smith earns a royalty only on depositors' gains over simply holding their tokens.

It is being built for the Uniswap Hook Incubator (UHI11) hookathon, 16 November to 3 December 2026, on the theme Active Management and Curated Liquidity. The design is in [docs/design.md](docs/design.md); code starts when the build window opens.

## Credits

Poolsmith builds on Uniswap Labs' VolatilePair fee engine and HookMiner from [v4-hooks-public](https://github.com/Uniswap/v4-hooks-public) (MIT) and borrows the base and limit position pattern from Charm Alpha Vaults. The design doc lists all prior art.
