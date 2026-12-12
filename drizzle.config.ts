import "dotenv/config";
import { defineConfig } from "drizzle-kit";
export default defineConfig({
  dialect: "postgresql",
  schema: "./lib/schema.ts",
  dbCredentials: { url: process.env.DIRECT_URL || process.env.DATABASE_URL! },
});
