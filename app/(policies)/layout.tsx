import Link from "next/link";
import { Brand } from "../art";
import { PolicyLinks } from "../policy-links";

export default function PolicyLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-2xl px-5">
      <header className="flex items-center justify-between gap-4 border-b py-5">
        <Link href="/" aria-label="Postdock home">
          <Brand />
        </Link>
        <PolicyLinks />
      </header>
      <main className="space-y-4 py-10 text-base leading-relaxed [&_h1]:text-3xl [&_h1]:font-semibold [&_h2]:mt-8 [&_h2]:text-xl [&_h2]:font-medium">
        {children}
      </main>
    </div>
  );
}
