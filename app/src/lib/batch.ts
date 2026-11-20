/**
 * Whether a wallet's EIP-5792 capabilities promise an atomic batch on a chain. `capabilities` is whatever the wallet's
 * wallet_getCapabilities returned for that chain, in the current ({atomic: {status}}) or the earlier
 * ({atomicBatch: {supported}}) shape; anything else means no.
 */
export function supportsAtomic(capabilities: unknown): boolean {
  if (!capabilities || typeof capabilities !== "object") return false;
  const c = capabilities as { atomic?: { status?: string }; atomicBatch?: { supported?: boolean } };
  if (c.atomic?.status === "supported" || c.atomic?.status === "ready") return true;
  return c.atomicBatch?.supported === true;
}

/** Picks one chain's capabilities out of a response keyed by chain id (hex or decimal), or passes a flat one through. */
export function capabilitiesFor(response: unknown, chainId: number): unknown {
  if (!response || typeof response !== "object") return undefined;
  const r = response as Record<string, unknown>;
  return r[`0x${chainId.toString(16)}`] ?? r[String(chainId)] ?? ("atomic" in r || "atomicBatch" in r ? r : undefined);
}
