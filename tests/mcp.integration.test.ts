/**
 * Connects a real MCP client to the running server and proves the agent is
 * subject to the same permissions as the web user.
 *
 * Requires the app running on MCP_TEST_URL (default http://localhost:3112).
 *   npx dotenv -e .env.local -- npx tsx --test tests/mcp.integration.test.ts
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Pool } from "pg";

const BASE = process.env.MCP_TEST_URL ?? "http://localhost:3112";
const TOKEN = process.env.MCP_TOKEN!;
const SECRET = process.env.DEMO_SESSION_SECRET!;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL,
});

function actAs(personId: string, role: "MEMBER" | "PEOPLE_ADMIN" = "MEMBER") {
  const payload = `${personId}:${role}`;
  return `${payload}.${createHmac("sha256", SECRET).update(payload).digest("hex")}`;
}

async function personIdByName(name: string): Promise<string> {
  const { rows } = await pool.query(
    `select id from "Person" where "firstName" ilike $1 limit 1`,
    [name],
  );
  if (!rows[0]) throw new Error(`No person named ${name}`);
  return rows[0].id;
}

async function connect(token: string) {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/api/mcp`), {
      requestInit: {
        headers: { authorization: `Bearer ${TOKEN}`, "x-act-as": token },
      },
    }),
  );
  return client;
}

let belleId: string;
let maraId: string;
let anaId: string;

before(async () => {
  belleId = await personIdByName("Belle");
  maraId = await personIdByName("Mara");
  const { rows } = await pool.query(
    `select p.id from "Person" p join "Team" t on t.id = p."teamId"
     where t.name = 'Product' and p.id <> $1 limit 1`,
    [maraId],
  );
  anaId = rows[0].id;
});

after(async () => {
  await pool.end();
});

test("an agent can list the calibration tools", async () => {
  const client = await connect(actAs(belleId));
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name).sort();
  assert.deepEqual(names, ["get_department_view", "get_rating_history", "get_team_ratings"]);
  // Every tool is read-only: the agent cannot change a rating.
  assert.equal(
    tools.every((t) => t.annotations?.readOnlyHint === true),
    true,
  );
  await client.close();
});

test("acting as a department leader returns every team", async () => {
  const client = await connect(actAs(belleId));
  const result = await client.callTool({
    name: "get_department_view",
    arguments: { cycleName: "Q4 FY26", departmentName: "Product department" },
  });
  const data = result.structuredContent as any;
  // Derived, not hardcoded: the seed gains teams as rules get demonstrated.
  const { rows: teamRows } = await pool.query(
    `select count(*)::int n from "Team" t
     join "Team" p on p.id = t."parentTeamId"
     where p.name = 'Product department'`,
  );
  assert.equal(data.teams.length, teamRows[0].n);
  const product = data.teams.find((t: any) => t.name === "Product");

  // Derived from the database rather than hardcoded: ratings change during a
  // demo, and a literal here would fail for reasons that are not bugs.
  const { rows } = await pool.query(
    `select
       count(*) filter (where l."isExceedingOrAbove")::int as above,
       count(*)::int as total
     from "Rating" r
     join "RatingLevel" l on l.id = r."levelId"
     join "Team" t on t.id = r."teamIdAtRating"
     where t.name = 'Product' and r."isActive" and not r."isSelf"`,
  );
  const expected = rows[0].above / rows[0].total;

  assert.equal(product.exceedingPlusShare, expected);
  assert.equal(product.flagged, expected > 0.4);
  assert.equal(product.headcount, rows[0].total);
  await client.close();
});

test("the suppressed team returns no numbers to the agent", async () => {
  const client = await connect(actAs(belleId));
  const result = await client.callTool({
    name: "get_department_view",
    arguments: { cycleName: "Q4 FY26", departmentName: "Product department" },
  });
  const research = (result.structuredContent as any).teams.find((t: any) => t.name === "Research");
  assert.equal(research.suppressed, true);
  assert.equal(research.headcount, undefined);
  assert.equal(research.exceedingPlusShare, undefined);
  await client.close();
});

test("acting as a team lead returns only their own team, with no department total", async () => {
  const client = await connect(actAs(maraId));
  const result = await client.callTool({
    name: "get_department_view",
    arguments: { cycleName: "Q4 FY26", departmentName: "Product department" },
  });
  const data = result.structuredContent as any;
  assert.deepEqual(data.teams.map((t: any) => t.name), ["Product"]);
  // The roll-up covers people outside Mara's line, so it must be withheld —
  // otherwise the teams she cannot see are recoverable by subtraction.
  assert.equal(data.departmentHeadcount, null);
  assert.equal(data.departmentExceedingPlusShare, null);
  await client.close();
});

test("acting as a team member denies the department view", async () => {
  const client = await connect(actAs(anaId));
  const result = await client.callTool({
    name: "get_department_view",
    arguments: { cycleName: "Q4 FY26", departmentName: "Product department" },
  });
  assert.equal(result.isError, true);
  await client.close();
});

test("self-ratings are never returned to the agent", async () => {
  const { rows } = await pool.query(
    `select count(*)::int c from "Rating" where "isSelf"`,
  );
  assert.ok(rows[0].c > 0, "seed should contain self-ratings for this test to mean anything");

  const client = await connect(actAs(belleId));
  const { rows: team } = await pool.query(`select id from "Team" where name = 'Product'`);
  const result = await client.callTool({
    name: "get_team_ratings",
    arguments: { cycleName: "Q4 FY26", teamId: team[0].id },
  });

  const data = result.structuredContent as any;
  // 8 people on the team, 8 ratings returned — not 8 + the self-ratings.
  assert.equal(data.ratings.length, 8);
  assert.equal(JSON.stringify(data).toLowerCase().includes("self-assessment"), false);
  await client.close();
});

test("a team hidden in the list is still hidden when opened directly", async () => {
  // Research has 3 people. It is suppressed in the department view; opening it
  // as a root must not hand over the distribution that suppression protects.
  const { rows } = await pool.query(`select id from "Team" where name = 'Research'`);
  const client = await connect(actAs(belleId));
  const result = await client.callTool({
    name: "get_department_view",
    arguments: { cycleName: "Q4 FY26", departmentName: "Research" },
  });
  const data = result.structuredContent as any;
  assert.equal(data.departmentHeadcount, null, "headcount must be withheld");
  assert.equal(data.departmentExceedingPlusShare, null, "share must be withheld");
  assert.ok(rows[0].id);
  await client.close();
});

test("rating history includes the written reason for a change", async () => {
  const client = await connect(actAs(belleId));
  const { rows } = await pool.query(
    `select "personId" from "Rating" where "modifiesRatingId" is not null limit 1`,
  );
  const result = await client.callTool({
    name: "get_rating_history",
    arguments: { cycleName: "Q4 FY26", personId: rows[0].personId },
  });
  const changes = (result.structuredContent as any).changes;
  // Length is not asserted: ratings change during a demo, and a literal here
  // would fail for reasons that are not bugs.
  assert.ok(changes.length >= 2, "an original proposal plus at least one change");
  assert.equal(changes.filter((c: any) => c.isCurrent).length, 1, "exactly one current");
  assert.equal(changes.at(-1).isCurrent, true, "the chain tail is current");
  assert.equal(changes[0].reason, null, "an original proposal carries no reason");
  assert.ok(
    changes.slice(1).every((c: any) => typeof c.reason === "string" && c.reason.trim().length > 0),
    "every superseding change carries a written reason",
  );
  await client.close();
});
