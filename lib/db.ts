import { drizzle } from "drizzle-orm/postgres-js";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import postgres from "postgres";

// Next imports routes during builds. Postgres connects on the first query.
const url = process.env.DATABASE_URL;
if (!url && process.env.NEXT_PHASE !== PHASE_PRODUCTION_BUILD) throw Error("Set DATABASE_URL");
export const db = drizzle(
  postgres(url ?? "postgres://127.0.0.1:1/build", { prepare: false, max: 4, idle_timeout: 10 }),
);
