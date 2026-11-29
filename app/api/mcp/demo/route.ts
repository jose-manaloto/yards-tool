import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { randomUUID } from "node:crypto";
import { createCalibrationMcpServer } from "@/lib/mcp/server";
import { recallSession, rememberSession } from "@/lib/mcp/session-store";

export const instant = false;

/**
 * Public MCP endpoint, for agents that accept a URL and nothing else — Grok's
 * connector among them. No bearer token, no headers to configure.
 *
 * The agent connects, calls sign_in_as, and the *server* remembers who that
 * connection is acting as, keyed by the transport session id. The agent never
 * holds or constructs an identity.
 *
 * What this removes is the outer gate. What it does not touch is the
 * permissions layer: an agent here still acts as a named person and sees
 * exactly what that person sees. Sign in as Ana and you get Ana's access,
 * which is almost nothing. Everything behind it is invented data.
 *
 * /api/mcp keeps its bearer token, so the authenticated path is still there.
 */
function errorResponse(status: number, message: string) {
  return Response.json(
    { jsonrpc: "2.0", error: { code: -32000, message }, id: null },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

async function handleRequest(request: Request) {
  if (request.method !== "POST") {
    return errorResponse(405, "This MCP endpoint supports POST requests only.");
  }

  // The client echoes the session id the transport issued on connect. Absent
  // on the first request, and absent for a client that ignores it — in which
  // case the agent simply stays signed out and the data tools refuse.
  const sessionId = request.headers.get("mcp-session-id") ?? undefined;
  const newSessionId = randomUUID();
  const viewer = await recallSession(sessionId);

  const server = createCalibrationMcpServer({
    viewer,
    async onSignIn(signedIn) {
      // Keyed to whatever id the response will carry, so the very first call
      // can sign in and the next request is already recognised.
      await rememberSession(sessionId ?? newSessionId, signedIn);
    },
  });

  // The transport stays stateless. Its own session handling validates against
  // instance state (`_initialized`, `sessionId`) that cannot survive a fresh
  // serverless process, so it would reject every request after the first.
  //
  // Instead the route owns the session: it reads the id the client already
  // holds, looks the identity up in the database, and stamps the id onto the
  // response so the client keeps returning it.
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    // Plain JSON rather than an SSE stream. A stream cannot be rebuilt to
    // attach the session header, and streaming buys nothing here — every
    // tool returns a single small result.
    enableJsonResponse: true,
  });

  await server.connect(transport);
  const response = await transport.handleRequest(request);

  const headers = new Headers(response.headers);
  headers.set("mcp-session-id", sessionId ?? newSessionId);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export const POST = handleRequest;
export const GET = handleRequest;
