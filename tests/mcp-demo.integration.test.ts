/**
 * The public demo endpoint, exercised the way a headerless agent hits it:
 * a URL and nothing else.
 *
 *   npx dotenv -e .env.local -- npx tsx --test tests/mcp-demo.integration.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BASE = process.env.MCP_TEST_URL ?? "http://localhost:3000";

type Json = Record<string, unknown>;

function structured(result: unknown): Json {
  return ((result as { structuredContent?: unknown }).structuredContent ?? {}) as Json;
}

/** No headers: exactly what a connector that only accepts a URL sends. */
async function connect() {
  const client = new Client({ name: "headerless", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/api/mcp/demo`)));
  return client;
}

test("an agent can connect with no headers at all", async () => {
  const client = await connect();
  const names = (await client.listTools()).tools.map((t) => t.name).sort();
  assert.ok(names.includes("list_people"));
  assert.ok(names.includes("sign_in_as"));
  await client.close();
});

test("data tools refuse before signing in", async () => {
  const client = await connect();
  const result = await client.callTool({
    name: "get_department_view",
    arguments: { cycleName: "Q4 FY26", departmentName: "Product department" },
  });
  assert.equal(result.isError, true);
  await client.close();
});

test("signing in is held by the server, not handed to the agent", async () => {
  const client = await connect();
  const signedIn = structured(
    await client.callTool({
      name: "sign_in_as",
      arguments: { employeeId: "E0001", role: "MEMBER" },
    }),
  );

  assert.equal(signedIn.sessionHeld, true);
  // The agent is given no token to carry, because it has nowhere to put one.
  assert.equal(signedIn.actAsToken, undefined);

  const data = structured(
    await client.callTool({
      name: "get_department_view",
      arguments: { cycleName: "Q4 FY26", departmentName: "Product department" },
    }),
  );
  assert.ok((data.teams as Json[]).length >= 4, "the department leader sees every team");
  await client.close();
});

test("signing in as someone else switches scope on the same connection", async () => {
  const client = await connect();

  await client.callTool({ name: "sign_in_as", arguments: { employeeId: "E0001", role: "MEMBER" } });
  const asBelle = structured(
    await client.callTool({
      name: "get_department_view",
      arguments: { cycleName: "Q4 FY26", departmentName: "Product department" },
    }),
  );

  // Mara leads one team, so the same question returns far less.
  await client.callTool({ name: "sign_in_as", arguments: { employeeId: "E0003", role: "MEMBER" } });
  const asMara = structured(
    await client.callTool({
      name: "get_department_view",
      arguments: { cycleName: "Q4 FY26", departmentName: "Product department" },
    }),
  );

  assert.ok((asBelle.teams as Json[]).length > (asMara.teams as Json[]).length);
  assert.deepEqual((asMara.teams as Json[]).map((t) => t.name), ["Product"]);
  assert.equal(asMara.departmentHeadcount, null, "no roll-up for a team lead");
  await client.close();
});

test("signing in grants that person's access and no more", async () => {
  // Ana is an ordinary member: the open endpoint must not become a way in.
  const client = await connect();
  await client.callTool({ name: "sign_in_as", arguments: { employeeId: "E0004", role: "MEMBER" } });
  const result = await client.callTool({
    name: "get_department_view",
    arguments: { cycleName: "Q4 FY26", departmentName: "Product department" },
  });
  assert.equal(result.isError, true, "a member sees no department view");
  await client.close();
});

test("two connections do not share an identity", async () => {
  const a = await connect();
  const b = await connect();

  await a.callTool({ name: "sign_in_as", arguments: { employeeId: "E0001", role: "MEMBER" } });

  // b never signed in, so it must still be refused.
  const result = await b.callTool({
    name: "get_department_view",
    arguments: { cycleName: "Q4 FY26", departmentName: "Product department" },
  });
  assert.equal(result.isError, true);

  await a.close();
  await b.close();
});
