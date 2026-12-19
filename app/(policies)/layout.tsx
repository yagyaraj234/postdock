import { PageHeader, SiteFooter } from "../landing";

export default function PolicyLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-6xl px-3 pt-3 sm:px-6 sm:pt-6">
      <PageHeader />
      <main className="mx-auto max-w-2xl space-y-4 px-2 py-14 text-base leading-relaxed [&_h1]:text-4xl [&_h1]:font-semibold [&_h1]:tracking-tight [&_h2]:mt-8 [&_h2]:text-xl [&_h2]:font-medium">
        {children}
      </main>
      <SiteFooter base="/" />
    </div>
  );
}
