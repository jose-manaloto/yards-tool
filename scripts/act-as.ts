/**
 * Mints a signed viewer token for the MCP endpoint's x-act-as header.
 *
 *   npx dotenv -e .env.local -- npx tsx scripts/act-as.ts "Belle" PEOPLE_ADMIN
 *
 * Demo tooling only — this is the throwaway auth's equivalent of logging in.
 */
import { createHmac } from "node:crypto";
import { Pool } from "pg";

const [nameQuery = "Belle", role = "MEMBER"] = process.argv.slice(2);

const secret = process.env.DEMO_SESSION_SECRET;
if (!secret) throw new Error("DEMO_SESSION_SECRET is not set.");

async function main() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL,
  });

  const { rows } = await pool.query(
    `select id, "firstName", "lastName" from "Person"
     where "firstName" ilike $1 or "lastName" ilike $1 limit 1`,
    [nameQuery],
  );
  await pool.end();

  if (rows.length === 0) throw new Error(`No person matching "${nameQuery}".`);

  const payload = `${rows[0].id}:${role === "PEOPLE_ADMIN" ? "PEOPLE_ADMIN" : "MEMBER"}`;
  const token = `${payload}.${createHmac("sha256", secret!).update(payload).digest("hex")}`;

  console.error(`# ${rows[0].firstName} ${rows[0].lastName ?? ""} (${role})`);
  console.log(token);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
