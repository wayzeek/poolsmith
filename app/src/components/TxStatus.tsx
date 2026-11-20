import type { TxState } from "@/lib/tx";

export function TxStatus({ state }: { state: TxState }) {
  if (state.status === "working")
    return (
      <p className="hint in-flight" role="status">
        {state.step} Confirm in your wallet, then wait for the block.
      </p>
    );
  if (state.status === "done")
    return (
      <p className="ok" role="status">
        {state.message}
      </p>
    );
  if (state.status === "error")
    return (
      <p className="error" role="alert">
        {state.message}
      </p>
    );
  return null;
}
