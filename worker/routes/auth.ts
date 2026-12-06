import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { createSession, currentUser, destroySession, requireAuth, setupRequired } from "../auth";
import { CloudflareError, isTokenRejected, listZones, resolveCfToken, TOKEN_REJECTED_MESSAGE } from "../cloudflare";
import { encryptSecret, hashPassword, verifyPassword } from "../crypto";
import { getSetting, getUserById, logActivity, publicUser, putSetting } from "../db";
import { getAppSecret } from "../secrets";
import { isEmail, normalizeAddress } from "../utils";
import type { Env, UserRow } from "../types";

type App = { Bindings: Env; Variables: { user: UserRow } };

export const authRoutes = new Hono<App>();

function normalizeSafeWord(value: unknown): string {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

authRoutes.get("/state", async (c) => {
  const user = await currentUser(c, c.env.DB);
  const { token, source } = await resolveCfToken(c.env);
  return c.json({
    setupRequired: await setupRequired(c.env.DB),
    user: user ? publicUser(user) : null,
    appName: (await getSetting(c.env.DB, "app_name")) || c.env.APP_NAME || "Postfinch",
    onboarding: {
      tokenReady: Boolean(token),
      tokenSource: source,
      safeWordReady: Boolean(await getSetting(c.env.DB, "safe_word_hash")),
      secretReady: true,
      secretSource: c.env.SECRET_KEY?.trim() ? "env" : "generated",
    },
  });
});

/* -------------------------------------------------------------- onboarding */

/** Step 1 of first-run setup: verify and store the Cloudflare API token. */
authRoutes.post("/onboarding/token", async (c) => {
  if (!(await setupRequired(c.env.DB))) {
    throw new HTTPException(400, { message: "This instance is already set up" });
  }
  const body = await c.req.json<{ token?: string }>();
  const token = String(body.token ?? "").trim();
  if (!token) throw new HTTPException(400, { message: "Paste a Cloudflare API token" });

  try {
    const zones = await listZones(token);
    await putSetting(c.env.DB, "cf_api_token", await encryptSecret(token, await getAppSecret(c.env)));
    await logActivity(
      c.env.DB,
      "cf.token_saved",
      `Token stored during onboarding (${zones.length} zones visible)`,
      null,
    );
    return c.json({ ok: true, zones: zones.length });
  } catch (error) {
    const message = isTokenRejected(error)
      ? TOKEN_REJECTED_MESSAGE
      : error instanceof CloudflareError
        ? `${error.message}. Check that the token has Zone Read, DNS Edit and Email Routing Edit.`
        : error instanceof Error
          ? error.message
          : "Cloudflare rejected the token";
    throw new HTTPException(400, { message });
  }
});

/** Step 2: the recovery safe word used when the owner forgets their password. */
authRoutes.post("/onboarding/safe-word", async (c) => {
  if (!(await setupRequired(c.env.DB))) {
    throw new HTTPException(400, { message: "This instance is already set up" });
  }
  const body = await c.req.json<{ safeWord?: string }>();
  const word = normalizeSafeWord(body.safeWord);
  if (word.length < 6) throw new HTTPException(400, { message: "Use at least 6 characters for the safe word" });
  if (word.length > 120) throw new HTTPException(400, { message: "Keep the safe word under 120 characters" });

  await putSetting(c.env.DB, "safe_word_hash", await hashPassword(word));
  await logActivity(c.env.DB, "account.safe_word", "Recovery safe word set during onboarding", null);
  return c.json({ ok: true });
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

  const { token } = await resolveCfToken(c.env);
  if (!token) {
    throw new HTTPException(400, { message: "Connect your Cloudflare API token before creating the account" });
  }
  if (!(await getSetting(c.env.DB, "safe_word_hash"))) {
    throw new HTTPException(400, { message: "Set your recovery safe word before creating the account" });
  }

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

/** Password recovery with the safe word. No email provider required. */
authRoutes.post("/recover", async (c) => {
  const body = await c.req.json<{ email?: string; safeWord?: string; newPassword?: string }>();
  const email = normalizeAddress(body.email);
  const safeWord = normalizeSafeWord(body.safeWord);
  const newPassword = String(body.newPassword ?? "");

  if (!isEmail(email)) throw new HTTPException(400, { message: "Enter the email on the account" });
  if (!safeWord) throw new HTTPException(400, { message: "Enter your recovery safe word" });
  if (newPassword.length < 8) {
    throw new HTTPException(400, { message: "Use at least 8 characters for the new password" });
  }

  const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const attempts = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM activity WHERE action = 'account.recover_failed' AND actor = ? AND at > ?",
  )
    .bind(email, since)
    .first<{ n: number }>();
  if ((attempts?.n ?? 0) >= 10) {
    throw new HTTPException(429, { message: "Too many attempts. Try again in 15 minutes." });
  }

  const stored = await getSetting(c.env.DB, "safe_word_hash");
  const wordOk = stored ? await verifyPassword(safeWord, stored) : false;
  const user = wordOk ? await c.env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first<UserRow>() : null;

  if (!wordOk || !user) {
    await logActivity(c.env.DB, "account.recover_failed", `Recovery failed for ${email}`, email, "warn");
    throw new HTTPException(401, { message: "Email or safe word is incorrect" });
  }

  await c.env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?")
    .bind(await hashPassword(newPassword), user.id)
    .run();
  await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id).run();
  await logActivity(c.env.DB, "account.recover", `${email} reset their password with the safe word`, email);

  return c.json({ ok: true });
});

authRoutes.post("/login", async (c) => {
  const body = await c.req.json<{ email?: string; username?: string; domain?: string; password?: string }>();
  const username = String(body.username ?? "").trim();
  const domain = String(body.domain ?? "").trim();
  const email = normalizeAddress(body.email) || (username && domain ? normalizeAddress(`${username}@${domain}`) : "");
  const password = String(body.password ?? "");

  const user = await c.env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first<UserRow>();
  const valid = user ? await verifyPassword(password, user.password_hash) : false;

  if (!user || !valid) {
    await logActivity(c.env.DB, "auth.failed", `Failed sign-in for ${email || "unknown"}`, null, "warn");
    throw new HTTPException(401, { message: username ? "Wrong username or password" : "Wrong email or password" });
  }
  if (user.disabled) throw new HTTPException(403, { message: "This account is disabled" });

  await c.env.DB.prepare("UPDATE users SET last_login_at = ? WHERE id = ?")
    .bind(new Date().toISOString(), user.id)
    .run();
  await createSession(c, c.env.DB, user.id);
  await logActivity(c.env.DB, "auth.login", `${user.email} signed in`, user.email);

  return c.json({ user: publicUser(user) });
});

/** Change your own password; also clears the first-sign-in requirement. */
authRoutes.post("/password", async (c) => {
  const user = await currentUser(c, c.env.DB);
  if (!user) throw new HTTPException(401, { message: "Sign in to continue" });

  const body = await c.req.json<{ currentPassword?: string; newPassword?: string }>();
  const newPassword = String(body.newPassword ?? "");
  if (newPassword.length < 8) throw new HTTPException(400, { message: "Use at least 8 characters for the new password" });

  if (!user.must_change_password) {
    const currentPassword = String(body.currentPassword ?? "");
    if (!(await verifyPassword(currentPassword, user.password_hash))) {
      throw new HTTPException(401, { message: "Current password is incorrect" });
    }
    if (currentPassword === newPassword) {
      throw new HTTPException(400, { message: "Choose a password you have not used here before" });
    }
  }

  await c.env.DB.prepare("UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?")
    .bind(await hashPassword(newPassword), user.id)
    .run();
  // Sign out other devices, then keep this one signed in.
  await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id).run();
  await createSession(c, c.env.DB, user.id);
  await logActivity(c.env.DB, "account.password", `${user.email} changed their password`, user.email);

  const updated = (await getUserById(c.env.DB, user.id))!;
  return c.json({ user: publicUser(updated) });
});

/* ------------------------------------------------------- account settings */

/** Your own profile and auto-reply settings. */
authRoutes.get("/account", requireAuth, async (c) => {
  const user = c.get("user");
  const sending = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM smtp_accounts").first<{ n: number }>();

  return c.json({
    user: publicUser(user),
    autoReply: {
      enabled: Boolean(user.auto_reply_enabled),
      subject: user.auto_reply_subject ?? "",
      message: user.auto_reply_message ?? "",
      // Auto-replies leave through the shared SMTP provider, so warn when none is set up.
      sendingReady: Number(sending?.n ?? 0) > 0,
    },
  });
});

authRoutes.patch("/account", requireAuth, async (c) => {
  const user = c.get("user");
  const body = await c.req.json<{
    name?: string;
    autoReply?: { enabled?: boolean; subject?: string; message?: string };
  }>();

  if (body.name !== undefined) {
    const name = String(body.name).trim().slice(0, 100);
    if (!name) throw new HTTPException(400, { message: "Name cannot be empty" });
    await c.env.DB.prepare("UPDATE users SET name = ? WHERE id = ?").bind(name, user.id).run();
  }

  if (body.autoReply !== undefined) {
    const enabled = Boolean(body.autoReply.enabled);
    const subject = String(body.autoReply.subject ?? "").trim().slice(0, 200);
    const message = String(body.autoReply.message ?? "").trim().slice(0, 5000);
    if (enabled && !message) {
      throw new HTTPException(400, { message: "Write the auto-reply message before turning it on" });
    }

    await c.env.DB.prepare(
      "UPDATE users SET auto_reply_enabled = ?, auto_reply_subject = ?, auto_reply_message = ? WHERE id = ?",
    )
      .bind(enabled ? 1 : 0, subject, message, user.id)
      .run();
    await logActivity(
      c.env.DB,
      "account.auto_reply",
      `${user.email} ${enabled ? "turned on" : "turned off"} their auto-reply`,
      user.email,
    );
  }

  const updated = (await getUserById(c.env.DB, user.id))!;
  return c.json({ user: publicUser(updated) });
});

/* ------------------------------------------------------------------ avatars */

const AVATAR_LIMIT_BYTES = 25 * 1024 * 1024;

/** Upload (or replace) your own profile picture. Any image type, up to 25 MB. */
authRoutes.post("/avatar", async (c) => {
  const user = await currentUser(c, c.env.DB);
  if (!user) throw new HTTPException(401, { message: "Sign in to continue" });

  const form = await c.req.formData();
  const file = form.get("avatar");
  if (!(file instanceof File)) throw new HTTPException(400, { message: "Choose an image first" });
  if (!file.type.startsWith("image/")) {
    throw new HTTPException(400, { message: "That file is not an image. Use a PNG, JPEG, GIF or WebP." });
  }
  if (file.size > AVATAR_LIMIT_BYTES) {
    throw new HTTPException(413, { message: "Profile pictures must be 25 MB or smaller" });
  }

  // A fresh key every time: the URL changes, so a cached picture cannot win.
  const key = `avatars/${user.id}/${Date.now().toString(36)}`;
  const previous = user.avatar_key;
  await c.env.FILES.put(key, await file.arrayBuffer(), {
    httpMetadata: { contentType: file.type, cacheControl: "private, max-age=300" },
  });
  await c.env.DB.prepare("UPDATE users SET avatar_key = ? WHERE id = ?").bind(key, user.id).run();
  if (previous && previous !== key) await c.env.FILES.delete(previous).catch(() => undefined);

  const updated = (await getUserById(c.env.DB, user.id))!;
  return c.json({ user: publicUser(updated) });
});

authRoutes.delete("/avatar", async (c) => {
  const user = await currentUser(c, c.env.DB);
  if (!user) throw new HTTPException(401, { message: "Sign in to continue" });
  if (user.avatar_key) await c.env.FILES.delete(user.avatar_key).catch(() => undefined);
  await c.env.DB.prepare("UPDATE users SET avatar_key = NULL WHERE id = ?").bind(user.id).run();
  const updated = (await getUserById(c.env.DB, user.id))!;
  return c.json({ user: publicUser(updated) });
});

/** Served from R2; signed-in readers only, so profile pictures are not public. */
authRoutes.get("/avatar/:userId", async (c) => {
  const viewer = await currentUser(c, c.env.DB);
  if (!viewer) throw new HTTPException(401, { message: "Sign in to continue" });
  const target = await getUserById(c.env.DB, c.req.param("userId"));
  if (!target?.avatar_key) throw new HTTPException(404, { message: "No profile picture" });

  const object = await c.env.FILES.get(target.avatar_key);
  if (!object) throw new HTTPException(404, { message: "No profile picture" });
  return new Response(object.body, {
    headers: {
      "Content-Type": object.httpMetadata?.contentType || "image/png",
      "Cache-Control": "private, no-store",
    },
  });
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
