/**
 * THROWAWAY AUTHENTICATION — case study only.
 *
 * There are no passwords. You pick a person and the app trusts you. The cookie
 * is signed so it cannot be edited client-side, which keeps the authorisation
 * layer honest during a demo, but anyone can sign in as anyone.
 *
 * In production this module is the only thing that gets replaced: everything
 * downstream depends on `Viewer`, not on how the viewer was identified.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { prisma } from "./db";
import type { Role, Viewer } from "./authz";

const COOKIE_NAME = "yards_demo_viewer";

function signingKey(): string {
  const secret = process.env.DEMO_SESSION_SECRET;
  if (!secret) {
    throw new Error(
      "DEMO_SESSION_SECRET is not set. Add it to .env.local — any random string will do.",
    );
  }
  return secret;
}

function sign(payload: string): string {
  return createHmac("sha256", signingKey()).update(payload).digest("hex");
}

function verify(payload: string, signature: string): boolean {
  const expected = Buffer.from(sign(payload));
  const actual = Buffer.from(signature);
  // Constant-time: a plain === leaks how much of the signature was correct.
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function encodeViewer(viewer: Viewer): string {
  const payload = `${viewer.personId}:${viewer.role}`;
  return `${payload}.${sign(payload)}`;
}

export function decodeViewer(raw: string | undefined): Viewer | null {
  if (!raw) return null;
  const lastDot = raw.lastIndexOf(".");
  if (lastDot <= 0) return null;

  const payload = raw.slice(0, lastDot);
  const signature = raw.slice(lastDot + 1);
  if (!verify(payload, signature)) return null;

  const [personId, role] = payload.split(":");
  if (!personId || (role !== "MEMBER" && role !== "PEOPLE_ADMIN")) return null;
  return { personId, role: role as Role };
}

/**
 * The signed cookie only proves the value was not tampered with, not that the
 * person still exists — reseeding the database invalidates every id. Checking
 * here means a stale session is treated as signed out, instead of failing
 * later on a foreign key when something is written.
 */
export async function getViewer(): Promise<Viewer | null> {
  const store = await cookies();
  const viewer = decodeViewer(store.get(COOKIE_NAME)?.value);
  if (!viewer) return null;

  const exists = await prisma.person.findUnique({
    where: { id: viewer.personId },
    select: { id: true },
  });
  return exists ? viewer : null;
}

/** Throws rather than returning null, so a missing check fails loudly. */
export async function requireViewer(): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) throw new Error("Not signed in.");
  return viewer;
}

export async function signInAs(personId: string, role: Role = "MEMBER") {
  const person = await prisma.person.findUnique({ where: { id: personId } });
  if (!person) throw new Error("No such person.");

  const store = await cookies();
  store.set(COOKIE_NAME, encodeViewer({ personId, role }), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 8,
  });
}

export async function signOut() {
  const store = await cookies();
  store.delete(COOKIE_NAME);
}
