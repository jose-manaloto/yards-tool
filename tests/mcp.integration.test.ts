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

/**
 * Tool results are untyped JSON by design — the MCP contract is the schema,
 * not a shared TypeScript type. One narrow accessor keeps the casts in a
 * single place instead of scattered through every assertion.
 */
type Json = Record<string, unknown>;

function structured(result: unknown): Json {
  return ((result as { structuredContent?: unknown }).structuredContent ?? {}) as Json;
}

/** Assert a team was found, so a missing one fails with a clear message. */
function team(teams: Json[], name: string): Json {
  const found = teams.find((t) => t.name === name);
  assert.ok(found, `expected a team named ${name}`);
  return found;
}

/** Narrow a field to a string so assertions read without casts. */
function str(value: unknown): string {
  assert.equal(typeof value, "string");
  return value as string;
}

async function connect(token?: string) {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/api/mcp`), {
      requestInit: {
        headers: {
          authorization: `Bearer ${TOKEN}`,
          ...(token ? { "x-act-as": token } : {}),
        },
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
  assert.deepEqual(names, [
    "decline_rating_recommendation",
    "get_department_view",
    "get_rating_history",
    "get_team_ratings",
    "list_people",
    "list_scope",
    "sign_in_as",
  ]);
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
  const data = structured(result);
  // Derived, not hardcoded: the seed gains teams as rules get demonstrated.
  const { rows: teamRows } = await pool.query(
    `select count(*)::int n from "Team" t
     join "Team" p on p.id = t."parentTeamId"
     where p.name = 'Product department'`,
  );
  const teams = data.teams as Json[];
  assert.equal(teams.length, teamRows[0].n);
  const product = team(teams, "Product");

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
  const research = team(structured(result).teams as Json[], "Research");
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
  const data = structured(result);
  assert.deepEqual((data.teams as Json[]).map((t) => t.name), ["Product"]);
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

  const data = structured(result);
  // 8 people on the team, 8 ratings returned — not 8 + the self-ratings.
  assert.equal((data.ratings as Json[]).length, 8);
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
  const data = structured(result);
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
  const changes = (structured(result).changes as Json[]);
  // Length is not asserted: ratings change during a demo, and a literal here
  // would fail for reasons that are not bugs.
  assert.ok(changes.length >= 2, "an original proposal plus at least one change");
  const last = changes.at(-1)!;
  assert.equal(changes.filter((c) => c.isCurrent).length, 1, "exactly one current");
  assert.equal(last.isCurrent, true, "the chain tail is current");
  assert.equal(changes[0].reason, null, "an original proposal carries no reason");
  assert.ok(
    changes.slice(1).every((c) => typeof c.reason === "string" && c.reason.trim().length > 0),
    "every superseding change carries a written reason",
  );
  await client.close();
});

// --- the harness: the agent is told what it may not do, on every response ---

test("the server instructions forbid recommending an action", async () => {
  const client = await connect(actAs(belleId));
  const instructions = client.getInstructions() ?? "";
  assert.match(instructions, /never recommend an action/i);
  // The boundary must hold even when the person it acts for asks directly.
  assert.match(instructions, /even when the person you are acting for asks/i);
  assert.match(instructions, /self-assessments are not available/i);
  await client.close();
});

test("every tool response repeats the boundary beside the data", async () => {
  const client = await connect(actAs(belleId));
  const { rows } = await pool.query(`select id from "Team" where name = 'Product'`);

  for (const call of [
    { name: "get_department_view", arguments: { cycleName: "Q4 FY26", departmentName: "Product department" } },
    { name: "get_team_ratings", arguments: { cycleName: "Q4 FY26", teamId: rows[0].id } },
  ]) {
    const result = await client.callTool(call);
    const usage = str(structured(result)._usage);
    assert.ok(usage, `${call.name} must carry the usage boundary`);
    assert.match(usage, /not for deciding ratings/i);
    assert.match(usage, /do not recommend an action/i);
  }
  await client.close();
});

test("the decline tool returns wording rather than leaving it to the model", async () => {
  const client = await connect(actAs(belleId));
  const result = await client.callTool({
    name: "decline_rating_recommendation",
    arguments: { request: "who should I rate lower to get Product under 40%?" },
  });
  const data = structured(result);
  assert.equal(data.declined, true);
  assert.match(str(data.reply), /can't suggest who to rate lower/i);
  // A refusal that offers nothing is just an obstacle.
  assert.ok(Array.isArray(data.offerInstead) && data.offerInstead.length > 0);
  await client.close();
});

test("no tool can write a rating", async () => {
  const client = await connect(actAs(belleId));
  const { tools } = await client.listTools();
  assert.equal(
    tools.every((t) => t.annotations?.readOnlyHint === true),
    true,
    "every tool must be read-only",
  );
  await client.close();
});

// --- demo sign-in: the server mints the identity, the agent never forges it ---

test("without an identity, data tools refuse", async () => {
  const client = await connect();
  const result = await client.callTool({
    name: "get_department_view",
    arguments: { cycleName: "Q4 FY26", departmentName: "Product department" },
  });
  assert.equal(result.isError, true);
  assert.match(str((result.content as Json[])[0].text), /not signed in/i);
  await client.close();
});

test("list_people offers distinct rungs of the access rules", async () => {
  const client = await connect();
  const people = structured(
    await client.callTool({ name: "list_people", arguments: {} }),
  ).people as Json[];

  assert.ok(people.length >= 4, "enough viewers to show the rules differ");
  // Every option explains what that person can see, or the list teaches nothing.
  assert.ok(people.every((p) => str(p.access).length > 20));
  assert.ok(
    people.some((p) => str(p.access).toLowerCase().includes("people ecosystem")),
    "the explicit grant is one of the options",
  );
  await client.close();
});

test("sign_in_as returns a usable token scoped to that person", async () => {
  const unauth = await connect();
  const people = structured(
    await unauth.callTool({ name: "list_people", arguments: {} }),
  ).people as Json[];
  const mara = people.find((p) => str(p.name).startsWith("Mara"));
  assert.ok(mara, "Mara should be offered");

  const signedIn = structured(
    await unauth.callTool({
      name: "sign_in_as",
      arguments: { employeeId: str(mara.employeeId), role: "MEMBER" },
    }),
  );
  await unauth.close();

  // The minted token grants Mara's access and no more: one team, no roll-up.
  const client = await connect(str(signedIn.actAsToken));
  const data = structured(
    await client.callTool({
      name: "get_department_view",
      arguments: { cycleName: "Q4 FY26", departmentName: "Product department" },
    }),
  );
  assert.deepEqual((data.teams as Json[]).map((t) => t.name), ["Product"]);
  assert.equal(data.departmentHeadcount, null);
  await client.close();
});

test("signing in as an unknown person fails rather than inventing one", async () => {
  const client = await connect();
  const result = await client.callTool({
    name: "sign_in_as",
    arguments: { employeeId: "E9999", role: "MEMBER" },
  });
  assert.equal(result.isError, true);
  await client.close();
});

test("a team lead is told the flag is withheld, not that there is no flag", async () => {
  // `flagged: false` would be a lie Mara's agent would repeat confidently.
  const client = await connect(actAs(maraId));
  const data = structured(
    await client.callTool({
      name: "get_department_view",
      arguments: { cycleName: "Q4 FY26", departmentName: "Product department" },
    }),
  );
  const product = team(data.teams as Json[], "Product");
  assert.equal(product.flagged, undefined, "must not assert a flag status");
  assert.equal(product.flagStatus, "withheld");
  assert.ok(str(product.flagStatusReason).length > 10);
  // The Exceeding+ share goes with the flag — it exists to be measured
  // against the guide — but the level breakdown she is entitled to remains.
  assert.equal(product.exceedingPlusShare, undefined);
  assert.equal(typeof product.headcount, "number");
  assert.equal((product.levels as Json[]).length, 5);
  await client.close();
});

test("the leader above the team is given the flag", async () => {
  const client = await connect(actAs(belleId));
  const data = structured(
    await client.callTool({
      name: "get_department_view",
      arguments: { cycleName: "Q4 FY26", departmentName: "Product department" },
    }),
  );
  const product = team(data.teams as Json[], "Product");
  assert.equal(product.flagged, true);
  assert.equal(product.flagStatus, undefined);
  await client.close();
});

// --- discovery: an agent should not have to guess a name or an id ---

test("list_scope returns only the groups the viewer may open", async () => {
  const forBelle = structured(
    await (await connect(actAs(belleId))).callTool({ name: "list_scope", arguments: {} }),
  );
  const forMara = structured(
    await (await connect(actAs(maraId))).callTool({ name: "list_scope", arguments: {} }),
  );

  const belleGroups = (forBelle.groups as Json[]).map((g) => g.name);
  const maraGroups = (forMara.groups as Json[]).map((g) => g.name);

  assert.ok(belleGroups.includes("Product department"));
  assert.deepEqual(maraGroups, ["Product"], "a team lead sees only their own team");
  assert.ok((forBelle.cycles as Json[]).length > 0, "cycles are discoverable too");
});

test("list_scope carries ids, so get_team_ratings needs no guessing", async () => {
  const client = await connect(actAs(maraId));
  const scope = structured(await client.callTool({ name: "list_scope", arguments: {} }));
  const product = (scope.groups as Json[])[0];
  const cycle = (scope.cycles as Json[])[0];

  const ratings = structured(
    await client.callTool({
      name: "get_team_ratings",
      arguments: { cycleName: str(cycle.name), teamId: str(product.teamId) },
    }),
  );
  assert.ok((ratings.ratings as Json[]).length > 0, "the id from list_scope works");
  await client.close();
});

test("a member with no groups is told so, rather than given an empty list", async () => {
  const client = await connect(actAs(anaId));
  const scope = structured(await client.callTool({ name: "list_scope", arguments: {} }));
  assert.equal((scope.groups as Json[]).length, 0);
  assert.match(str(scope.note), /lead no groups/i);
  await client.close();
});
