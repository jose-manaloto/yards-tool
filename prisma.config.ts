import "dotenv/config";
import { defineConfig } from "prisma/config";

// Migrations must use a direct (non-pooled) connection — the -pooler host
// cannot run DDL reliably. App queries use the pooled DATABASE_URL via lib/db.ts.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL ?? "",
  },
});
