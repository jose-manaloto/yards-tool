/**
 * Server-held MCP sessions, for the public demo endpoint.
 *
 * Some agents — Grok's connector among them — accept a URL and nothing else:
 * no custom headers, no way to carry a token. For those, the server has to
 * remember who a connection signed in as.
 *
 * The transport issues a session id on connect and the client returns it on
 * every subsequent call. That id is the key. Serverless gives a fresh process
 * per request, so the mapping lives in the database rather than in memory.
 *
 * This is demo scaffolding, deliberately shallow: short expiry, no refresh,
 * no revocation beyond deletion. Production replaces it with OAuth, and every
 * tool already depends on a `Viewer` rather than on how one was obtained.
 */
import { prisma } from "../db";
import type { Role, Viewer } from "../authz";

/** Long enough for a demo, short enough that a stale id is useless. */
const TTL_MS = 2 * 60 * 60 * 1000;

export async function rememberSession(
  sessionId: string,
  viewer: Viewer,
): Promise<void> {
  const expiresAt = new Date(Date.now() + TTL_MS);
  await prisma.mcpSession.upsert({
    where: { id: sessionId },
    create: { id: sessionId, personId: viewer.personId, role: viewer.role, expiresAt },
    // Signing in again on the same connection switches identity, which is
    // exactly what someone demonstrating the permissions model wants to do.
    update: { personId: viewer.personId, role: viewer.role, expiresAt },
  });
}

export async function recallSession(sessionId: string | undefined): Promise<Viewer | null> {
  if (!sessionId) return null;

  const row = await prisma.mcpSession.findUnique({ where: { id: sessionId } });
  if (!row) return null;

  if (row.expiresAt.getTime() < Date.now()) {
    // Expired sessions are removed on read rather than by a scheduled job:
    // there is no scheduler here, and the table is tiny.
    await prisma.mcpSession.delete({ where: { id: sessionId } }).catch(() => {});
    return null;
  }

  // The person may have been removed by a reseed, which happens often in a
  // demo. Fail closed rather than handing out an id that no longer resolves.
  const person = await prisma.person.findUnique({
    where: { id: row.personId },
    select: { id: true },
  });
  if (!person) return null;

  return { personId: row.personId, role: row.role as Role };
}
