import { charter, type Rules } from "@/lib/rules";

export function Charter({ rules, small = false }: { rules: Rules; small?: boolean }) {
  return (
    <div className={`charter${small ? " small" : ""}`}>
      {charter(rules).map((s, i) => (
        <p key={i}>{s}</p>
      ))}
    </div>
  );
}
