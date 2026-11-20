/**
 * The vault reports the oracle's age in millionths of a heartbeat (see PoolsmithVault.oraclePrice). Up to one heartbeat
 * the reading is fresh; up to two the royalty may still use it; beyond that exits are charged no royalty.
 */
export const FRESH_AGE = 1_000_000;
export const ROYALTY_GRACE_AGE = 2_000_000;
