import { Missing } from "@/components/ui";

export default function NotFound() {
  return (
    <Missing title="This page was never forged" back={{ href: "/", label: "See all strategies" }}>
      The link may be old or mistyped. Every strategy is still on the rack.
    </Missing>
  );
}
