"use client";

import { usePathname, useRouter } from "next/navigation";
import { SidebarProvider } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { pageForPath, pageUrl } from "./dashboard-pages";
import { Navigation } from "./navigation";

/** Same 44px rhythm as the real rows, so content replaces it without a jump. */
export function LoadingRows() {
  return [0, 1, 2, 3].map((i) => (
    <div key={i} className="flex h-11 items-center gap-3 border-b px-5">
      <Skeleton className="size-5 rounded-full" />
      <Skeleton className="h-3.5 w-28" />
      <Skeleton className="h-3.5 flex-1" style={{ maxWidth: `${60 - i * 9}%` }} />
      <Skeleton className="ml-auto h-3.5 w-24" />
    </div>
  ));
}

/** Empty week grid: the planner's real frame, which events then fill in. */
export function LoadingWeek() {
  return (
    <div className="max-h-[calc(100dvh-7.5rem)] overflow-hidden">
      <div className="grid h-[67px] grid-cols-[3.5rem_repeat(7,1fr)] border-b">
        <span />
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className="flex flex-col items-center justify-center gap-1.5">
            <Skeleton className="h-2.5 w-7" />
            <Skeleton className="size-7 rounded-full" />
          </div>
        ))}
      </div>
      <div className="grid h-[calc(100dvh-12rem)] grid-cols-[3.5rem_repeat(7,1fr)]">
        <span />
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className="border-l bg-[repeating-linear-gradient(to_bottom,transparent_0_47px,var(--line)_47px_48px)]" />
        ))}
      </div>
    </div>
  );
}

export function DashboardLoading({ email, sidebarOpen = true }: { email: string; sidebarOpen?: boolean }) {
  const page = pageForPath(usePathname());
  const router = useRouter();
  return (
    <SidebarProvider defaultOpen={sidebarOpen}>
      <Navigation
        page={page}
        email={email}
        go={(p) => router.push(pageUrl(p))}
        selectedChannel=""
        selectChannel={() => {}}
        blocked={false}
      >
        <div role="status" aria-label={"Loading " + page}>
          <div className="tools">
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-8 w-24" />
            {page === "Planner" && <Skeleton className="ml-auto h-8 w-56" />}
          </div>
          {page === "Planner" ? <LoadingWeek /> : <LoadingRows />}
        </div>
      </Navigation>
    </SidebarProvider>
  );
}
