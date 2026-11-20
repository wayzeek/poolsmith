"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { allChains, deployments } from "@/lib/chains";
import { useDeployment } from "@/lib/hooks";
import { shortAddress } from "@/lib/format";
import { MakerMark } from "./MakerMark";

const links = [
  { href: "/", label: "Strategies" },
  { href: "/forge", label: "Forge" },
  { href: "/replay", label: "Replay" },
];

export function Header() {
  const path = usePathname();
  const { address, isConnected } = useAccount();
  const { connectors, connect, isPending, error } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();
  const { chainId, wrongChain } = useDeployment();
  const chainName = allChains.find((c) => c.id === chainId)?.name ?? `Chain ${chainId}`;
  const injected = connectors[0];

  return (
    <header className="site-header">
      <div className="wrap">
        <Link href="/" className="wordmark">
          <MakerMark />
          Poolsmith
        </Link>
        <nav className="nav" aria-label="Main">
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              aria-current={(l.href === "/" ? path === "/" || path.startsWith("/strategy") : path.startsWith(l.href)) ? "page" : undefined}
            >
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="wallet">
          <span className="net">{chainName}</span>
          {wrongChain && (
            <button className="btn small quiet" onClick={() => switchChain({ chainId })}>
              Switch network
            </button>
          )}
          {isConnected ? (
            <>
              <span className="num">{shortAddress(address!)}</span>
              <button className="btn small quiet" onClick={() => disconnect()}>
                Disconnect
              </button>
            </>
          ) : (
            <button className="btn small" disabled={isPending || !injected} onClick={() => injected && connect({ connector: injected })}>
              {isPending ? "Connecting" : "Connect wallet"}
            </button>
          )}
        </div>
        {error && (
          <p className="error" role="alert" style={{ flexBasis: "100%" }}>
            Could not connect: {error.message.split("\n")[0]} Install or unlock a browser wallet and try again.
          </p>
        )}
        {Object.keys(deployments).length === 0 && (
          <p className="error" role="alert" style={{ flexBasis: "100%" }}>
            No deployment file was found, so there is nothing to read yet.
          </p>
        )}
      </div>
    </header>
  );
}
