import { schedulerHealthy } from "../../../lib/queue";

export function GET() {
  return new Response(null, {
    status: schedulerHealthy() ? 204 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
