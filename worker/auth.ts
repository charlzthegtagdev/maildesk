import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import { countUsers, getUserById, publicUser } from "./db";
import { randomToken, sha256Hex } from "./crypto";
import type { Env, UserRow } from "./types";

const SESSION_COOKIE = "postfinch_session";
const SESSION_DAYS = 30;

export async function createSession(c: Context, db: D1Database, userId: string): Promise<void> {
  const token = randomToken(32);
  const id = await sha256Hex(token);
  const created = new Date();
  const expires = new Date(created.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000);

  await db
    .prepare("INSERT INTO sessions (id, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)")
    .bind(id, userId, created.toISOString(), expires.toISOString(), (c.req.header("user-agent") ?? "").slice(0, 200))
    .run();

  // Opportunistic cleanup of this user's expired sessions.
  await db.prepare("DELETE FROM sessions WHERE user_id = ? AND expires_at < ?").bind(userId, created.toISOString()).run();

  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    secure: new URL(c.req.url).protocol === "https:",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}

export async function destroySession(c: Context, db: D1Database): Promise<void> {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    const id = await sha256Hex(token);
    await db.prepare("DELETE FROM sessions WHERE id = ?").bind(id).run();
  }
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

export async function currentUser(c: Context, db: D1Database): Promise<UserRow | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;
  const id = await sha256Hex(token);
  const session = await db
    .prepare("SELECT user_id, expires_at FROM sessions WHERE id = ?")
    .bind(id)
    .first<{ user_id: string; expires_at: string }>();
  if (!session) return null;
  if (new Date(session.expires_at).getTime() < Date.now()) {
    await db.prepare("DELETE FROM sessions WHERE id = ?").bind(id).run();
    return null;
  }
  const user = await getUserById(db, session.user_id);
  if (!user || user.disabled) return null;
  return user;
}

/** Rejects the request unless a valid session cookie is present. */
export async function requireAuth(
  c: Context<{ Bindings: Env; Variables: { user: UserRow } }>,
  next: () => Promise<void>,
): Promise<void> {
  const user = await currentUser(c, c.env.DB);
  if (!user) throw new HTTPException(401, { message: "Sign in to continue" });
  if (user.must_change_password) {
    throw new HTTPException(403, { message: "Choose a new password before continuing" });
  }
  c.set("user", user);
  await next();
}

export async function setupRequired(db: D1Database): Promise<boolean> {
  return (await countUsers(db)) === 0;
}

export function authPayload(user: UserRow) {
  return publicUser(user);
}
