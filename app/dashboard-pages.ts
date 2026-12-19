const routes = {
  Planner: "/",
  Automations: "/automations",
  Accounts: "/accounts",
  Analytics: "/analytics",
  "MCP server": "/mcp-server",
  "Profile settings": "/settings",
} as const;

export type Page = keyof typeof routes;
export const pageNames = Object.keys(routes) as Page[];

export function pageUrl(page: Page) {
  return routes[page];
}

export function pageForPath(pathname: string) {
  return pageNames.find((page) => routes[page] === pathname) ?? "Planner";
}
