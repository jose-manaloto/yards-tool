/**
 * Parity between the web API and the MCP service.
 *
 * Both go through lib/calibration.ts, but "they share a module" is a claim
 * about the code, not a guarantee about the bytes on the wire. These tests
 * read what each path actually sends — the server-rendered payload, not the
 * rendered page — so a rule enforced only in a component would fail here.
 *
 *   npx dotenv -e .env.local -- npx tsx --test tests/parity.integration.test.ts
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Pool } from "pg";

const BASE = process.env.MCP_TEST_URL ?? "http://localhost:3000";
const pool = new Pool({
  connectionString: process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL,
});

function actAs(personId: string, role = "MEMBER") {
  const payload = `${personId}:${role}`;
  return `${payload}.${createHmac("sha256", process.env.DEMO_SESSION_SECRET!).update(payload).digest("hex")}`;
}

let belle: string;
let mara: string;
let ana: string;
let productTeamId: string;
let researchTeamId: string;

before(async () => {
  const people = await pool.query(
    `select id, "firstName" from "Person" where "firstName" in ('Belle','Mara','Ana')`,
  );
  const byName = (n: string) => people.rows.find((r) => r.firstName === n).id;
  belle = actAs(byName("Belle"));
  mara = actAs(byName("Mara"));
  ana = actAs(byName("Ana"));

  const teams = await pool.query(`select id, name from "Team" where name in ('Product','Research')`);
  productTeamId = teams.rows.find((t) => t.name === "Product").id;
  researchTeamId = teams.rows.find((t) => t.name === "Research").id;
});

after(async () => {
  await pool.end();
});

/** The payload the server sent, before any component decided what to paint. */
async function webPayload(token: string, path: string): Promise<string> {
  const res = await fetch(`${BASE}${path}`, { headers: { cookie: `yards_demo_viewer=${token}` } });
  return res.text();
}

async function mcpPayload(token: string, call: { name: string; arguments: Record<string, unknown> }) {
  const client = new Client({ name: "parity", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/api/mcp`), {
      requestInit: {
        headers: { authorization: `Bearer ${process.env.MCP_TOKEN}`, "x-act-as": token },
      },
    }),
  );
  const result = await client.callTool(call);
  await client.close();
  return JSON.stringify(result.structuredContent ?? result);
}

const deptView = {
  name: "get_department_view",
  arguments: { cycleName: "Q4 FY26", departmentName: "Product department" },
};

test("a team lead's flag status is absent from both payloads, not just unrendered", async () => {
  const [html, mcp] = await Promise.all([
    webPayload(mara, `/team/${productTeamId}`),
    mcpPayload(mara, deptView),
  ]);

  for (const [label, payload] of [["web", html], ["mcp", mcp]] as const) {
    // The threshold itself, in any serialised form.
    assert.doesNotMatch(payload, /thresholdValue/, `${label} must not carry a threshold`);
    assert.doesNotMatch(payload, /triggered/, `${label} must not carry a triggered rule`);
    assert.doesNotMatch(payload, /"flagged"\s*:/, `${label} must not assert a flag status`);
  }
});

test("the Exceeding+ aggregate is absent from both payloads for a team lead", async () => {
  // The share exists to be measured against the guide. Sending it to someone
  // who cannot see the guide leaks the same fact, one subtraction away.
  const [html, mcp] = await Promise.all([
    webPayload(mara, `/team/${productTeamId}`),
    mcpPayload(mara, deptView),
  ]);

  assert.doesNotMatch(html, /exceedingPlusShare/, "web must not carry the share");
  assert.doesNotMatch(html, /Exceeding or above/, "web must not render the aggregate label");

  const parsed = JSON.parse(mcp);
  assert.equal(parsed.departmentExceedingPlusShare, null);
  for (const team of parsed.teams) {
    assert.equal(team.exceedingPlusShare, undefined, `${team.name} must omit the share`);
    // The level breakdown is still there: nothing useful was taken away.
    assert.ok(Array.isArray(team.levels) && team.levels.length === 5);
  }
});

test("the same request as a department leader does carry the flag", async () => {
  // Without this, the test above could pass because the feature is broken.
  const [html, mcp] = await Promise.all([
    webPayload(belle, `/team/${productTeamId}`),
    mcpPayload(belle, deptView),
  ]);
  assert.match(html, /flagged|Flagged/, "the web payload names the flag for Belle");
  assert.match(mcp, /"flagged"\s*:/, "the MCP payload names the flag for Belle");
  // And the aggregate the team lead was denied.
  assert.match(html, /Exceeding or above/, "Belle sees the aggregate label");
  assert.match(mcp, /exceedingPlusShare/, "Belle's payload carries the share");
});

test("a suppressed team's distribution is absent from both payloads", async () => {
  // Research has three people. Neither path may carry its level counts.
  const [html, mcp] = await Promise.all([
    webPayload(belle, `/team/${researchTeamId}`),
    mcpPayload(belle, { name: "get_department_view", arguments: { cycleName: "Q4 FY26", departmentName: "Research" } }),
  ]);
  assert.doesNotMatch(html, /exceedingPlusShare/, "web must not carry the suppressed share");
  assert.equal(JSON.parse(mcp).departmentExceedingPlusShare, null);
  assert.equal(JSON.parse(mcp).departmentHeadcount, null);
});

test("a member is refused by both paths, not shown an empty page", async () => {
  const [html, mcp] = await Promise.all([
    webPayload(ana, `/team/${productTeamId}`),
    mcpPayload(ana, deptView),
  ]);
  assert.match(html, /do not have access/i, "web says why rather than rendering nothing");
  assert.doesNotMatch(html, /exceedingPlusShare/, "web carries no distribution for a member");
  assert.match(mcp, /do not have access/i, "mcp refuses");
});

test("self-assessments reach neither payload", async () => {
  const { rows } = await pool.query(`select count(*)::int c from "Rating" where "isSelf"`);
  assert.ok(rows[0].c > 0, "the seed must contain self-ratings for this to mean anything");

  const [html, mcp] = await Promise.all([
    webPayload(belle, `/team/${productTeamId}`),
    mcpPayload(belle, { name: "get_team_ratings", arguments: { cycleName: "Q4 FY26", teamId: productTeamId } }),
  ]);
  for (const [label, payload] of [["web", html], ["mcp", mcp]] as const) {
    assert.doesNotMatch(payload, /Self-assessment submitted/i, `${label} must not carry self-ratings`);
    assert.doesNotMatch(payload, /isSelf/, `${label} must not expose the self flag`);
  }
});
