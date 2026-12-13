"use client";

import { usePathname, useRouter } from "next/navigation";
import { SidebarProvider } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { pageForPath, pageUrl } from "./dashboard-pages";
import { Navigation } from "./navigation";

export function LoadingRows() {
  return [0, 1, 2].map((i) => (
    <div key={i} className="flex items-center gap-3 border-b px-5 py-4">
      <Skeleton className="size-9 rounded-full" />
      <div className="grid flex-1 gap-2">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-3 w-2/3" />
      </div>
      <Skeleton className="h-7 w-16" />
    </div>
  ));
}

export function DashboardLoading({ email }: { email: string }) {
  const page = pageForPath(usePathname());
  const router = useRouter();
  return (
    <SidebarProvider>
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
          </div>
          {page === "Planner" && (
            <div className="grid grid-cols-7 gap-1 border-b px-5 py-4">
              {Array.from({ length: 7 }, (_, i) => <Skeleton key={i} className="h-16" />)}
            </div>
          )}
          <LoadingRows />
        </div>
      </Navigation>
    </SidebarProvider>
  );
}
