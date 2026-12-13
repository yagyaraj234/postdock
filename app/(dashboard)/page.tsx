import { redirect } from "next/navigation";
import { pageForPath, pageUrl } from "../dashboard-pages";
import { Planner } from "./planner";

export default async function PlannerPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[]; connection?: string | string[] }>;
}) {
  const { page, connection } = await searchParams;
  if (typeof connection === "string" && connection)
    redirect("/accounts?connection=" + encodeURIComponent(connection));
  if (typeof page === "string")
    redirect(pageUrl(pageForPath("/" + page)));
  return <Planner />;
}
