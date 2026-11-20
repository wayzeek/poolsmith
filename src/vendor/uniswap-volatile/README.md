# Vendored: Uniswap Labs VolatilePair fee engine

These files are copied unmodified from [Uniswap/v4-hooks-public](https://github.com/Uniswap/v4-hooks-public) at commit `e354058156f8f4f1aff1594a932513e7064956c7` (MIT licence, audited by OpenZeppelin, `docs/audits/openzeppelin-volatile.pdf` in that repo):

- `src/volatile/interfaces/IVolatileFeeConfiguration.sol`
- `src/volatile/libraries/RelativeMoveLibrary.sol`
- `src/volatile/libraries/VolatileFeeCalculation.sol`

Upstream wraps this maths in an upgradeable, role-gated hook (`VolatilePairHook`). Poolsmith needs an immutable hook with no admin, so `PoolsmithHook` reimplements the per-block state machine from `VolatilePairHook._loadTopOfBlockState` and `_getFee` and the config checks from `VolatileFeeConfiguration`, credited in the hook's natspec.

HookMiner (`src/vendor/uniswap-hookminer/HookMiner.sol`) is copied unmodified from the same repo and commit (`src/utils/HookMiner.sol`).
