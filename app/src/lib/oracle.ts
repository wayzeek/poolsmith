/**
 * The vault reports the oracle's age in millionths of a heartbeat (see PoolsmithVault.oraclePrice). Up to one heartbeat
 * the reading is fresh; up to two the royalty may still use it; beyond that exits are charged no royalty.
 */
export const FRESH_AGE = 1_000_000;
export const ROYALTY_GRACE_AGE = 2_000_000;

/**
 * Whether the zapper will still accept the oracle for its Poolsmith leg when the transaction lands. The zapper refuses
 * a reading older than one heartbeat, and the app's reading can be `windowSeconds` old by then (the time since it was
 * read plus how long the signed authorisation stays valid), so that window is added to the age first. `heartbeatSeconds`
 * is the shorter of the two feeds' heartbeats, the one whose age grows fastest in millionths.
 */
export function freshUntilLanding(age: number, heartbeatSeconds: number | undefined, windowSeconds: number): boolean {
  if (!heartbeatSeconds || !(heartbeatSeconds > 0) || !Number.isFinite(age)) return false;
  return age + Math.ceil((windowSeconds * FRESH_AGE) / heartbeatSeconds) <= FRESH_AGE;
}
