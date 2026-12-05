import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { createSession, currentUser, destroySession, requireAuth, setupRequired } from "../auth";
import { hashPassword, verifyPassword } from "../crypto";
import { getSetting, getUserById, logActivity, publicUser } from "../db";
import { isEmail, normalizeAddress } from "../utils";
import type { Env, UserRow } from "../types";

type App = { Bindings: Env; Variables: { user: UserRow } };

export const authRoutes = new Hono<App>();

authRoutes.get("/state", async (c) => {
  const user = await currentUser(c, c.env.DB);
  return c.json({
    setupRequired: await setupRequired(c.env.DB),
    user: user ? publicUser(user) : null,
    appName: (await getSetting(c.env.DB, "app_name")) || c.env.APP_NAME || "Maildesk",
  });
});

authRoutes.post("/setup", async (c) => {
  if (!(await setupRequired(c.env.DB))) {
    throw new HTTPException(400, { message: "This instance is already set up" });
  }
  const body = await c.req.json<{ name?: string; email?: string; password?: string }>();
  const email = normalizeAddress(body.email);
  const name = String(body.name ?? "").trim();
  const password = String(body.password ?? "");

  if (!name) throw new HTTPException(400, { message: "Enter your name" });
  if (!isEmail(email)) throw new HTTPException(400, { message: "Enter a valid email address" });
  if (password.length < 8) throw new HTTPException(400, { message: "Use at least 8 characters for the password" });

  const id = `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
  await c.env.DB.prepare(
    "INSERT INTO users (id, email, name, password_hash, role, disabled, created_at) VALUES (?, ?, ?, ?, 'owner', 0, ?)",
  )
    .bind(id, email, name, await hashPassword(password), new Date().toISOString())
    .run();

  await createSession(c, c.env.DB, id);
  await logActivity(c.env.DB, "account.setup", `${email} created the owner account`, email);

  const user = (await getUserById(c.env.DB, id))!;
  return c.json({ user: publicUser(user) }, 201);
});

authRoutes.post("/login", async (c) => {
  const body = await c.req.json<{ email?: string; password?: string }>();
  const email = normalizeAddress(body.email);
  const password = String(body.password ?? "");

  const user = await c.env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first<UserRow>();
  const valid = user ? await verifyPassword(password, user.password_hash) : false;

  if (!user || !valid) {
    await logActivity(c.env.DB, "auth.failed", `Failed sign-in for ${email || "unknown"}`, null, "warn");
    throw new HTTPException(401, { message: "Wrong email or password" });
  }
  if (user.disabled) throw new HTTPException(403, { message: "This account is disabled" });

  await c.env.DB.prepare("UPDATE users SET last_login_at = ? WHERE id = ?")
    .bind(new Date().toISOString(), user.id)
    .run();
  await createSession(c, c.env.DB, user.id);
  await logActivity(c.env.DB, "auth.login", `${user.email} signed in`, user.email);

  return c.json({ user: publicUser(user) });
});

authRoutes.post("/logout", async (c) => {
  await destroySession(c, c.env.DB);
  return c.json({ ok: true });
});

authRoutes.get("/me", requireAuth, async (c) => {
  return c.json({ user: publicUser(c.get("user")) });
});

authRoutes.patch("/me", requireAuth, async (c) => {
  const user = c.get("user");
  const body = await c.req.json<{ name?: string; currentPassword?: string; newPassword?: string }>();

  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (!name) throw new HTTPException(400, { message: "Name cannot be empty" });
    await c.env.DB.prepare("UPDATE users SET name = ? WHERE id = ?").bind(name, user.id).run();
  }

  if (body.newPassword) {
    if (String(body.newPassword).length < 8) {
      throw new HTTPException(400, { message: "Use at least 8 characters for the new password" });
    }
    const row = await c.env.DB.prepare("SELECT password_hash FROM users WHERE id = ?").bind(user.id).first<{
      password_hash: string;
    }>();
    if (!row || !(await verifyPassword(String(body.currentPassword ?? ""), row.password_hash))) {
      throw new HTTPException(400, { message: "Current password is incorrect" });
    }
    await c.env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?")
      .bind(await hashPassword(String(body.newPassword)), user.id)
      .run();
    await logActivity(c.env.DB, "account.password", `${user.email} changed their password`, user.email);
  }

  const updated = (await getUserById(c.env.DB, user.id))!;
  return c.json({ user: publicUser(updated) });
});
