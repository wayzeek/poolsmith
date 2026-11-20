"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { splitNumbers } from "@/lib/mono";
import { explorerOf } from "@/lib/chains";
import { shortAddress } from "@/lib/format";
import { Portrait, StageCanvas } from "./art";

/** Text with its numbers set in Plex Mono, the rest in Plex Sans. */
export function M({ children }: { children: string | number }) {
  return (
    <>
      {splitNumbers(String(children)).map((p, i) =>
        p.num ? (
          <span key={i} className="n">
            {p.text}
          </span>
        ) : (
          p.text
        ),
      )}
    </>
  );
}

/** Label and value on the shared 200px label column, with an optional one-line note under the value. */
export function Row({ k, children, note }: { k: ReactNode; children?: ReactNode; note?: ReactNode }) {
  return (
    <div className="row">
      <div className="k">{k}</div>
      <div className="v">
        {children}
        {note ? <span className="vn">{note}</span> : null}
      </div>
    </div>
  );
}

export function Fold({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details className="why">
      <summary>{summary}</summary>
      <p>{children}</p>
    </details>
  );
}

export function Stat({ label, children, big }: { label: string; children: ReactNode; big?: boolean }) {
  return (
    <div className={`stat${big ? " big" : ""}`}>
      <div className="lbl">{label}</div>
      <div className="val">{children}</div>
    </div>
  );
}

/** A heading with a line under it and a way forward: used for loading, error, empty and not-found states. */
export function StateBlock({ title, children, action, role = "status", art }: { title: string; children?: ReactNode; action?: ReactNode; role?: "status" | "alert"; art?: boolean }) {
  const body = (
    <div>
      <h3>{title}</h3>
      {children ? <p className="muted" style={{ maxWidth: 520 }}>{children}</p> : null}
      {action}
    </div>
  );
  return (
    <div className="state" role={role}>
      {art ? (
        <div className="build" style={{ alignItems: "center" }}>
          {body}
          <StageCanvas kind="rack" />
        </div>
      ) : (
        body
      )}
    </div>
  );
}

export function Loading({ what }: { what: string }) {
  return (
    <div className="state" role="status" aria-live="polite">
      <h3>Loading {what}…</h3>
      <p className="muted">Reading from the network. This usually takes a few seconds.</p>
      <div className="skel" style={{ width: "92%" }} />
      <div className="skel" style={{ width: "78%" }} />
      <div className="skel" style={{ width: "85%" }} />
    </div>
  );
}

export function LoadError({ onRetry }: { onRetry?: () => void }) {
  return (
    <div className="state" role="alert">
      <h3>Can&apos;t reach the network</h3>
      <p className="muted" style={{ maxWidth: 520 }}>
        Nothing can be shown right now. Your funds are not affected, and withdrawals work as soon as the connection is back.
      </p>
      {onRetry ? (
        <button className="btn quiet" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

export const ETH_ICON = (
  <svg className="tok" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
    <circle cx="10" cy="10" r="10" fill="var(--ink)" />
    <path d="M10 3.5 5.6 10.2 10 12.8 14.4 10.2Z" fill="var(--paper)" />
    <path d="M10 13.8 5.6 11.2 10 16.5 14.4 11.2Z" fill="var(--paper)" fillOpacity=".7" />
  </svg>
);
export const USDC_ICON = (
  <svg className="tok" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
    <circle cx="10" cy="10" r="10" fill="#b9bac2" />
    <path d="M12.3 7.6c-.3-.9-1.2-1.4-2.3-1.4-1.3 0-2.2.6-2.2 1.6 0 2.2 4.6.9 4.6 3.2 0 1-.9 1.7-2.3 1.7-1.2 0-2.2-.5-2.5-1.5M10 5v10" stroke="var(--ink)" strokeWidth="1.3" fill="none" strokeLinecap="round" />
  </svg>
);

/** An address as a link to the explorer when the chain has one, otherwise plain mono text. */
export function AddressLink({ address, chainId, full = false }: { address: string; chainId: number; full?: boolean }) {
  const base = explorerOf(chainId);
  const text = full ? address : shortAddress(address);
  return base ? (
    <a className="link nn" href={`${base}/address/${address}`} target="_blank" rel="noopener">
      {text} ↗
    </a>
  ) : (
    <span className="nn">{text}</span>
  );
}

export function SmithLink({ address }: { address: string }) {
  return (
    <Link className="link nn" href={`/smith/${address}`}>
      {shortAddress(address)}
    </Link>
  );
}

/** A creator in a table row: their generated smith beside the short address, linking to their page. */
export function CreatorCell({ address }: { address: string }) {
  return (
    <div className="creatorcell">
      <Portrait address={address} />
      <SmithLink address={address} />
    </div>
  );
}

export const Crumb = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link className="crumb" href={href}>
    {children}
  </Link>
);
