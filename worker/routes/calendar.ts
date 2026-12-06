import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { requireAuth } from "../auth";
import { nowIso, randomId } from "../utils";
import type { CalendarEventRow, Env, UserRow } from "../types";

type App = { Bindings: Env; Variables: { user: UserRow } };

export const calendarRoutes = new Hono<App>();

calendarRoutes.use("*", requireAuth);

const MAX_RANGE_DAYS = 400;

function asIso(value: unknown, field: string): string {
  const text = typeof value === "string" ? value.trim() : "";
  const time = text ? new Date(text) : null;
  if (!time || Number.isNaN(time.getTime())) {
    throw new HTTPException(400, { message: `${field} is not a valid date` });
  }
  return time.toISOString();
}

function publicEvent(row: CalendarEventRow) {
  return {
    id: row.id,
    title: row.title,
    notes: row.notes ?? "",
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    allDay: Boolean(row.all_day),
  };
}

async function requireEvent(c: Context<App>, id: string): Promise<CalendarEventRow> {
  const row = await c.env.DB.prepare("SELECT * FROM calendar_events WHERE id = ? AND user_id = ?")
    .bind(id, c.get("user").id)
    .first<CalendarEventRow>();
  if (!row) throw new HTTPException(404, { message: "Event not found" });
  return row;
}

calendarRoutes.get("/calendar/events", async (c) => {
  const from = asIso(c.req.query("from") ?? new Date().toISOString(), "from");
  const to = asIso(c.req.query("to") ?? new Date().toISOString(), "to");
  const span = (new Date(to).getTime() - new Date(from).getTime()) / 86_400_000;
  if (span < 0) throw new HTTPException(400, { message: "The end of the range is before its start" });
  if (span > MAX_RANGE_DAYS) throw new HTTPException(400, { message: "Ask for a shorter date range" });

  const rows = await c.env.DB.prepare(
    `SELECT * FROM calendar_events
     WHERE user_id = ? AND starts_at < ? AND ends_at > ?
     ORDER BY all_day DESC, starts_at ASC LIMIT 1000`,
  )
    .bind(c.get("user").id, to, from)
    .all<CalendarEventRow>();

  return c.json({ events: (rows.results ?? []).map(publicEvent) });
});

calendarRoutes.post("/calendar/events", async (c) => {
  const body = await c.req.json<{
    title?: string;
    notes?: string;
    startsAt?: string;
    endsAt?: string;
    allDay?: boolean;
  }>();

  const title = String(body.title ?? "").trim().slice(0, 200);
  if (!title) throw new HTTPException(400, { message: "Give the event a title" });

  const startsAt = asIso(body.startsAt, "Start");
  let endsAt = body.endsAt ? asIso(body.endsAt, "End") : new Date(new Date(startsAt).getTime() + 3_600_000).toISOString();
  if (new Date(endsAt).getTime() < new Date(startsAt).getTime()) endsAt = startsAt;

  const id = randomId("evt");
  const now = nowIso();
  await c.env.DB.prepare(
    `INSERT INTO calendar_events (id, user_id, title, notes, starts_at, ends_at, all_day, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      c.get("user").id,
      title,
      String(body.notes ?? "").slice(0, 4000),
      startsAt,
      endsAt,
      body.allDay ? 1 : 0,
      now,
      now,
    )
    .run();

  return c.json(
    { id, title, notes: String(body.notes ?? "").slice(0, 4000), startsAt, endsAt, allDay: Boolean(body.allDay) },
    201,
  );
});

calendarRoutes.patch("/calendar/events/:id", async (c) => {
  const event = await requireEvent(c, c.req.param("id"));
  const body = await c.req.json<{
    title?: string;
    notes?: string;
    startsAt?: string;
    endsAt?: string;
    allDay?: boolean;
  }>();

  const sets: string[] = [];
  const params: unknown[] = [];

  if (body.title !== undefined) {
    const title = String(body.title).trim().slice(0, 200);
    if (!title) throw new HTTPException(400, { message: "Give the event a title" });
    sets.push("title = ?");
    params.push(title);
  }
  if (body.notes !== undefined) {
    sets.push("notes = ?");
    params.push(String(body.notes).slice(0, 4000));
  }
  if (body.startsAt !== undefined) {
    sets.push("starts_at = ?");
    params.push(asIso(body.startsAt, "Start"));
  }
  if (body.endsAt !== undefined) {
    sets.push("ends_at = ?");
    params.push(asIso(body.endsAt, "End"));
  }
  if (body.allDay !== undefined) {
    sets.push("all_day = ?");
    params.push(body.allDay ? 1 : 0);
  }
  if (!sets.length) return c.json({ ok: true });

  sets.push("updated_at = ?");
  params.push(nowIso());
  await c.env.DB.prepare(`UPDATE calendar_events SET ${sets.join(", ")} WHERE id = ?`)
    .bind(...params, event.id)
    .run();

  return c.json({ ok: true });
});

calendarRoutes.delete("/calendar/events/:id", async (c) => {
  const event = await requireEvent(c, c.req.param("id"));
  await c.env.DB.prepare("DELETE FROM calendar_events WHERE id = ?").bind(event.id).run();
  return c.json({ ok: true });
});
