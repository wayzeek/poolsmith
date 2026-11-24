import Link from "next/link";
import { StateBlock } from "@/components/ui";

export default function NotFound() {
  return (
    <main id="main">
      <div className="wrap">
        <StateBlock title="Nothing here" art action={<Link className="btn quiet" style={{ marginTop: "var(--s2)" }} href="/">See all strategies</Link>} />
      </div>
    </main>
  );
}
