import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { timingSafeEqual } from "node:crypto";
import { createCalibrationMcpServer } from "@/lib/mcp/server";
import { decodeViewer } from "@/lib/session";

export const instant = false;

/**
 * MCP endpoint for an agent.
 *
 * Auth is a shared bearer token plus an explicit "act as" header, to match the
 * throwaway sign-in the UI uses. The agent never gets ambient access: it always
 * acts as a named person and sees exactly what that person would see.
 *
 * Production would replace this with the OAuth flow, issuing a token already
 * bound to a user. The tools below do not change.
 */

function errorResponse(status: number, message: string, headers?: Record<string, string>) {
  return Response.json(
    { jsonrpc: "2.0", error: { code: -32000, message }, id: null },
    { status, headers: { "Cache-Control": "no-store", ...headers } },
  );
}

function tokenMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handleRequest(request: Request) {
  const expected = process.env.MCP_TOKEN;
  if (!expected) return errorResponse(503, "MCP is not configured.");

  const header = request.headers.get("authorization") ?? "";
  const provided = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!provided || !tokenMatches(provided, expected)) {
    return errorResponse(401, "A valid bearer token is required.", {
      "WWW-Authenticate": 'Bearer realm="yards-calibration"',
    });
  }

  // The signed viewer token, passed as a header. The agent cannot forge one:
  // it is HMAC-signed with DEMO_SESSION_SECRET.
  //
  // Optional, because an agent may not have one yet. Without it the server
  // exposes only the sign-in tools, and every data tool refuses — the same
  // shape as an OAuth client before it has a token, with the consent step
  // stubbed out for the demo.
  const viewer = decodeViewer(request.headers.get("x-act-as") ?? undefined);

  if (request.method !== "POST") {
    return errorResponse(405, "This stateless MCP endpoint supports POST requests only.", {
      Allow: "POST",
    });
  }

  // A fresh server and transport per request keeps state isolated across
  // serverless instances.
  const server = createCalibrationMcpServer({ viewer });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  await server.connect(transport);
  // Note: do not close the transport here. The response is a stream, and
  // closing before the client has consumed it truncates the body. The
  // transport closes itself when the stream ends.
  return transport.handleRequest(request);
}

export const POST = handleRequest;
export const GET = handleRequest;
