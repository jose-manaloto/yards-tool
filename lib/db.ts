import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { Pool } from "pg";
import { attachDatabasePool } from "@vercel/functions";

// Pooled connection (-pooler host) for app queries. Migrations use
// DATABASE_URL_UNPOOLED — see scripts in package.json.
const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is not set. Run `neon deploy` to pull it into .env.local.");
}

const globalForDb = globalThis as unknown as {
  prisma?: PrismaClient;
  pool?: Pool;
};

function createPool() {
  const pool = new Pool({ connectionString });
  // Lets Vercel Fluid compute drain the pool before the instance is frozen,
  // so connections are not leaked across invocations.
  attachDatabasePool(pool);
  return pool;
}

const pool = globalForDb.pool ?? createPool();
export const prisma =
  globalForDb.prisma ?? new PrismaClient({ adapter: new PrismaPg(pool) });

if (process.env.NODE_ENV !== "production") {
  globalForDb.pool = pool;
  globalForDb.prisma = prisma;
}
