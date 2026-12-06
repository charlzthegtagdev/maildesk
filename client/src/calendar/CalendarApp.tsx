import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { apiDelete, apiGet, apiPost } from "../api";
import { AppLauncher } from "../AppLauncher";
import { Icon } from "../icons";
import { Button, InlineError, Spinner, useToast } from "../ui";
import type { CalendarEvent, Me } from "../types";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Monday-first start of the week that contains the 1st of the month. */
function startOfGrid(date: Date): Date {
  const first = new Date(date.getFullYear(), date.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  return new Date(first.getFullYear(), first.getMonth(), first.getDate() - offset);
}

function timeLabel(event: CalendarEvent): string {
  if (event.allDay) return "All day";
  return new Date(event.startsAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function CalendarApp({
  user,
  appName,
  onSignOut,
  navigate,
}: {
  user: Me;
  appName: string;
  onSignOut: () => void;
  navigate: (path: string) => void;
}) {
  const toast = useToast();
  const now = useMemo(() => new Date(), []);
  const [view, setView] = useState(() => new Date(now.getFullYear(), now.getMonth(), 1));
  const [selected, setSelected] = useState(() => dayKey(now));
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");
  const [time, setTime] = useState("09:00");
  const [notes, setNotes] = useState("");
  const [allDay, setAllDay] = useState(false);
  const [saving, setSaving] = useState(false);

  const days = useMemo(() => {
    const start = startOfGrid(view);
    return Array.from(
      { length: 42 },
      (_, index) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + index),
    );
  }, [view]);

  const range = useMemo(() => {
    const last = days[41];
    return {
      from: days[0].toISOString(),
      to: new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1).toISOString(),
    };
  }, [days]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await apiGet<{ events: CalendarEvent[] }>(
        `/api/calendar/events?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`,
      );
      setEvents(data.events);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load the calendar");
    } finally {
      setLoading(false);
    }
  }, [range.from, range.to]);

  useEffect(() => {
    void load();
  }, [load]);

  const byDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const event of events) {
      const key = dayKey(new Date(event.startsAt));
      const list = map.get(key) ?? [];
      list.push(event);
      map.set(key, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    return map;
  }, [events]);

  const dayEvents = byDay.get(selected) ?? [];
  const todayKey = dayKey(now);
  const monthLabel = view.toLocaleDateString([], { month: "long", year: "numeric" });
  const selectedLabel = new Date(`${selected}T00:00:00`).toLocaleDateString([], {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  function shiftMonth(offset: number) {
    setView((current) => new Date(current.getFullYear(), current.getMonth() + offset, 1));
  }

  function goToday() {
    const current = new Date();
    setView(new Date(current.getFullYear(), current.getMonth(), 1));
    setSelected(dayKey(current));
  }

  async function addEvent(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || saving) return;
    setSaving(true);
    try {
      const [year, month, day] = selected.split("-").map(Number);
      let startsAt: Date;
      let endsAt: Date;
      if (allDay) {
        startsAt = new Date(year, month - 1, day, 0, 0, 0, 0);
        endsAt = new Date(year, month - 1, day + 1, 0, 0, 0, 0);
      } else {
        const [hours, minutes] = (time || "09:00").split(":").map(Number);
        startsAt = new Date(year, month - 1, day, hours || 0, minutes || 0, 0, 0);
        endsAt = new Date(startsAt.getTime() + 60 * 60 * 1000);
      }
      const data = await apiPost<CalendarEvent>("/api/calendar/events", {
        title: title.trim(),
        notes,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        allDay,
      });
      setEvents((current) => [...current, data]);
      setTitle("");
      setNotes("");
      setAllDay(false);
      toast("Event added", "success");
    } catch (problem) {
      toast(problem instanceof Error ? problem.message : "Could not add the event", "error");
    } finally {
      setSaving(false);
    }
  }

  async function removeEvent(id: string) {
    try {
      await apiDelete(`/api/calendar/events/${id}`);
      setEvents((current) => current.filter((event) => event.id !== id));
      toast("Event deleted", "success");
    } catch (problem) {
      toast(problem instanceof Error ? problem.message : "Could not delete the event", "error");
    }
  }

  return (
    <div className="cal-shell">
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand">
            <span className="brand-mark">
              <Icon name="logo" size={18} />
            </span>
            <span>{appName}</span>
          </div>
          <span className="app-tag">Calendar</span>
        </div>
        <div className="topbar-center">
          <span className="cal-month-title">{monthLabel}</span>
        </div>
        <div className="topbar-right">
          <AppLauncher current="calendar" isAdmin={user.role !== "member"} onNavigate={navigate} />
          <Button variant="ghost" onClick={onSignOut}>
            Sign out
          </Button>
        </div>
      </header>

      <div className="cal-toolbar">
        <button className="cal-nav" onClick={() => shiftMonth(-1)} aria-label="Previous month">
          <Icon name="chevronRight" size={16} className="flip" />
        </button>
        <Button variant="secondary" size="sm" onClick={goToday}>
          Today
        </Button>
        <button className="cal-nav" onClick={() => shiftMonth(1)} aria-label="Next month">
          <Icon name="chevronRight" size={16} />
        </button>
        <span className="spacer" />
        <span className="cal-toolbar-hint">{loading ? "Loading…" : `${events.length} events in view`}</span>
      </div>

      <div className="cal-body">
        <div className="cal-grid-wrap">
          <div className="cal-weekdays">
            {WEEKDAYS.map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
          <div className="cal-grid">
            {days.map((date) => {
              const key = dayKey(date);
              const list = byDay.get(key) ?? [];
              const extra = list.length - 2;
              return (
                <button
                  key={key}
                  className={[
                    "cal-cell",
                    date.getMonth() !== view.getMonth() ? "muted" : "",
                    key === todayKey ? "today" : "",
                    key === selected ? "selected" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => setSelected(key)}
                >
                  <span className="cal-daynum">{date.getDate()}</span>
                  <span className="cal-events">
                    {list.slice(0, 2).map((event) => (
                      <span className="cal-chip" key={event.id} title={event.title}>
                        {timeLabel(event)} · {event.title}
                      </span>
                    ))}
                    {extra > 0 ? <span className="cal-more">+{extra} more</span> : null}
                  </span>
                </button>
              );
            })}
          </div>
          {loading ? (
            <div className="cal-loading">
              <Spinner />
            </div>
          ) : null}
        </div>

        <aside className="cal-side">
          <h2>{selectedLabel}</h2>
          {error ? <InlineError>{error}</InlineError> : null}

          <div className="cal-day-list">
            {dayEvents.length === 0 ? (
              <p className="cal-empty">Nothing planned.</p>
            ) : (
              dayEvents.map((event) => (
                <div className="cal-event" key={event.id}>
                  <div>
                    <strong>{event.title}</strong>
                    <span className="cal-event-time">
                      {timeLabel(event)}
                      {event.notes ? ` · ${event.notes}` : ""}
                    </span>
                  </div>
                  <button
                    className="cal-event-delete"
                    aria-label={`Delete ${event.title}`}
                    onClick={() => void removeEvent(event.id)}
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </div>
              ))
            )}
          </div>

          <form className="cal-form" onSubmit={(event) => void addEvent(event)}>
            <span className="cal-form-title">Add to this day</span>
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Event title"
              aria-label="Event title"
              maxLength={200}
            />
            <label className="cal-check">
              <input type="checkbox" checked={allDay} onChange={(event) => setAllDay(event.target.checked)} />
              All day
            </label>
            {!allDay ? (
              <input
                type="time"
                value={time}
                onChange={(event) => setTime(event.target.value)}
                aria-label="Start time"
              />
            ) : null}
            <input
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Notes (optional)"
              aria-label="Notes"
            />
            <Button variant="primary" type="submit" loading={saving} disabled={!title.trim()}>
              Add event
            </Button>
          </form>
        </aside>
      </div>
    </div>
  );
}
