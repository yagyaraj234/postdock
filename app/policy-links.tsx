import Link from "next/link";

export function PolicyLinks() {
  return (
    <nav aria-label="Policies" className="flex justify-center gap-4 text-xs leading-7 text-muted-foreground underline underline-offset-4">
      <Link href="/privacy">Privacy</Link>
      <Link href="/terms">Terms</Link>
    </nav>
  );
}
