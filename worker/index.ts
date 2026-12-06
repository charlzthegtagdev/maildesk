import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { CloudflareError } from "./cloudflare";
import { ensureSchema } from "./db";
import { handleInbound } from "./email";
import { adminRoutes } from "./routes/admin";
import { authRoutes } from "./routes/auth";
import { calendarRoutes } from "./routes/calendar";
import { mailRoutes } from "./routes/mail";
import type { Env, UserRow } from "./types";

type App = { Bindings: Env; Variables: { user: UserRow } };

const app = new Hono<App>();

app.use("/api/*", async (c, next) => {
  await ensureSchema(c.env.DB);
  await next();
});

// Reject cross-origin writes (cookie-auth CSRF guard) and add basic hardening.
app.use("/api/*", async (c, next) => {
  const method = c.req.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    const origin = c.req.header("origin");
    if (origin) {
      let sameOrigin = false;
      try {
        sameOrigin = new URL(origin).host === new URL(c.req.url).host;
      } catch {
        sameOrigin = false;
      }
      if (!sameOrigin) return c.json({ error: "forbidden", message: "Cross-origin request blocked" }, 403);
    }
  }
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "same-origin");
  c.header("X-Frame-Options", "SAMEORIGIN");
  await next();
});

app.get("/api/health", (c) =>
  c.json({
    ok: true,
    app: "postfinch",
    worker: c.env.WORKER_NAME || "postfinch",
    time: new Date().toISOString(),
  }),
);

app.route("/api/auth", authRoutes);
// Mail and calendar mount before the admin console: its middleware covers every
// /api path, so mounting it first would answer members with a 403.
app.route("/api", mailRoutes);
app.route("/api", calendarRoutes);
app.route("/api", adminRoutes);

app.all("/api/*", (c) => c.json({ error: "not_found", message: "Unknown API route" }, 404));

app.notFound((c) => c.env.ASSETS.fetch(c.req.raw));

app.onError((error, c) => {
  if (error instanceof HTTPException) {
    return c.json({ error: "request_failed", message: error.message }, error.status);
  }
  if (error instanceof CloudflareError) {
    return c.json({ error: "cloudflare_error", message: error.message, details: error.errors }, 502);
  }
  console.error("Unhandled error", error);
  return c.json({ error: "server_error", message: error.message || "Something went wrong" }, 500);
});

export default {
  fetch: app.fetch,
  async email(message: ForwardableEmailMessage, env: Env, ctx: ExecutionContext) {
    await handleInbound(message, env, ctx);
  },
} satisfies ExportedHandler<Env>;
