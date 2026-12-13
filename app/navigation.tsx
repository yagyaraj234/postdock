import { useEffect, useState } from "react";
import {
  CalendarDays,
  ChartColumn,
  ChevronsUpDown,
  LogOut,
  Plug,
  Plus,
  Search,
  UsersRound,
  Zap,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarHeader,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarFooter,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Command,
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from "@/components/ui/command";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Breadcrumb, BreadcrumbItem, BreadcrumbList } from "@/components/ui/breadcrumb";
import { Badge } from "@/components/ui/badge";
import { PolicyLinks } from "./policy-links";
import { Brand, Icon, setTheme } from "./art";
import { signOut } from "./actions";
import { channels, type Channel, names } from "../lib/channels";
import type { Account } from "../lib/schema";

const pages = { Planner: CalendarDays, Automations: Zap, Accounts: UsersRound, Analytics: ChartColumn, "MCP server": Plug };
export type Page = keyof typeof pages;
const pageNames = Object.keys(pages) as Page[];
export function pageFromUrl() {
  const slug = new URLSearchParams(location.search).get("page");
  return pageNames.find((p) => slugFor(p) === slug) ?? "Planner";
}
function slugFor(page: Page) {
  return page.toLowerCase().replace(" ", "-");
}
export function pageUrl(page: Page) {
  return page === "Planner" ? "/" : "?page=" + slugFor(page);
}

export function Navigation({
  page,
  go,
  active,
  selectChannel,
  selectedChannel,
  email,
  actions,
  count,
  blocked,
  children,
}: {
  children: React.ReactNode;
  page: Page;
  go: (page: Page) => void;
  active?: Account[];
  selectedChannel: string;
  selectChannel: (channel: Channel) => void;
  email: string;
  actions: Record<Exclude<Page, "MCP server" | "Analytics">, { label: string; run: () => void; disabled: boolean }>;
  count?: number;
  blocked: boolean;
}) {
  const { setOpenMobile, openMobile } = useSidebar();
  const [palette, setPalette] = useState(false);
  const [appearance, setAppearance] = useState("system");
  useEffect(() => {
    setAppearance(document.documentElement.dataset.theme ?? "system");
    function shortcut(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && !openMobile) {
        e.preventDefault();
        if (!blocked) setPalette((open) => !open);
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [blocked, openMobile]);
  function navigate(p: Page) {
    setOpenMobile(false);
    setPalette(false);
    go(p);
  }
  function nav(p: Page) {
    const Glyph = pages[p];
    return (
      <SidebarMenuItem key={p}>
        <SidebarMenuButton
          isActive={page === p}
          aria-current={page === p ? "page" : undefined}
          tooltip={p}
          aria-label={p}
          onClick={() => navigate(p)}
        >
          <Glyph />
          <span>{p}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  }
  const action = page === "MCP server" || page === "Analytics" ? undefined : actions[page];
  return (
    <>
      <Sidebar>
        <SidebarHeader className="h-14 justify-center border-b px-4">
          <Brand />
        </SidebarHeader>
        <SidebarContent className="gap-2 p-1">
          <SidebarGroup>
            <SidebarMenu>{pageNames.filter((p) => p !== "MCP server").map(nav)}</SidebarMenu>
          </SidebarGroup>
          <SidebarGroup>
            <SidebarGroupLabel>Channels</SidebarGroupLabel>
            <SidebarMenu>
              {channels.map((c) => {
                const n = active?.filter((a) => a.channel === c).length;
                return (
                  <SidebarMenuItem key={c}>
                    <SidebarMenuButton
                      disabled={!active}
                      aria-pressed={n ? selectedChannel === c : undefined}
                      aria-label={!active ? names[c] : (n ? "Filter by " : "Connect ") + names[c]}
                      onClick={() => {
                        setOpenMobile(false);
                        selectChannel(c);
                      }}
                    >
                      <Icon channel={c} />
                      <span>{names[c]}</span>
                      <span className="ml-auto font-mono text-xs text-muted-foreground">
                        {active && (n || <Plus className="size-4" />)}
                      </span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroup>
          <SidebarGroup>
            <SidebarGroupLabel>Developers</SidebarGroupLabel>
            <SidebarMenu>{nav("MCP server")}</SidebarMenu>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter className="border-t">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <SidebarMenuButton size="lg" aria-label="Personal menu">
                <Avatar>
                  <AvatarFallback>{email[0].toUpperCase()}</AvatarFallback>
                </Avatar>
                <span className="min-w-0">
                  Personal<small className="block truncate">{email}</small>
                </span>
                <ChevronsUpDown className="ml-auto" />
              </SidebarMenuButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="top" className="w-52">
              <DropdownMenuLabel>Appearance</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={appearance}
                onValueChange={(v) => {
                  setTheme(v);
                  setAppearance(v);
                }}
              >
                {["light", "dark", "system"].map((v) => (
                  <DropdownMenuRadioItem key={v} value={v} className="capitalize">
                    {v}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <form action={signOut}>
                <DropdownMenuItem asChild>
                  <button className="w-full" type="submit">
                    <LogOut />
                    Sign out
                  </button>
                </DropdownMenuItem>
              </form>
            </DropdownMenuContent>
          </DropdownMenu>
          <PolicyLinks />
        </SidebarFooter>
      </Sidebar>
      <div className="min-w-0 flex-1">
        <header className="flex h-14 items-center gap-1.5 border-b px-2 sm:gap-3 sm:px-5">
          <SidebarTrigger />
          <Breadcrumb className="min-w-0">
            <BreadcrumbList>
              <BreadcrumbItem className="min-w-0" aria-current="page">
                <h1 className="truncate font-medium text-foreground">{page}</h1>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
          {count !== undefined && (
            <Badge variant="outline" className="hidden font-mono sm:inline-flex">
              {count}
            </Badge>
          )}
          <Button
            variant="outline"
            id="workspace-search"
            aria-label="Search workspace"
            className="ml-auto max-sm:size-8 sm:w-48 sm:justify-start"
            onClick={() => setPalette(true)}
          >
            <Search />
            <span className="hidden sm:inline">Search…</span>
            <kbd className="ml-auto hidden rounded border px-1 font-mono text-xs sm:inline">
              ⌘ K
            </kbd>
          </Button>
          {action && (
            <Button disabled={action.disabled} onClick={action.run}>
              <Plus />
              {action.label}
            </Button>
          )}
        </header>
        {children}
      </div>
      <CommandDialog open={palette} onOpenChange={setPalette}>
        <Command>
          <CommandInput placeholder="Search pages and actions…" />
          <CommandList>
            <CommandEmpty>No matches</CommandEmpty>
            <CommandGroup heading="Pages">
              {pageNames.map((p) => (
                <CommandItem key={p} onSelect={() => navigate(p)}>
                  {p}
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandGroup heading="Actions">
              {Object.values(actions).map((a) => (
                <CommandItem
                  key={a.label}
                  disabled={a.disabled}
                  onSelect={() => {
                    setPalette(false);
                    a.run();
                  }}
                >
                  <Plus />
                  {a.label}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  );
}
