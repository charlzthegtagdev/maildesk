import { decryptSecret, randomToken } from "./crypto";
import { getSetting } from "./db";
import { nowIso } from "./utils";
import type { Env } from "./types";

const INSTALL_KEY = "install_key";

/**
 * Encryption material for stored provider secrets.
 *
 * If the operator set SECRET_KEY, that wins. Otherwise a random install key is
 * generated once and kept in D1, so first-run setup needs no wrangler commands.
 * Setting SECRET_KEY later keeps using it, but secrets encrypted with the
 * install key become unreadable, so set it before adding providers if possible.
 */
export async function getAppSecret(env: Env): Promise<string> {
  const configured = env.SECRET_KEY?.trim();
  if (configured) return configured;

  const existing = await getSetting(env.DB, INSTALL_KEY);
  if (existing) return existing;

  const generated = randomToken(32);
  await env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING",
  )
    .bind(INSTALL_KEY, generated, nowIso())
    .run();

  const stored = await getSetting(env.DB, INSTALL_KEY);
  if (!stored) throw new Error("Could not initialize the encryption key");
  return stored;
}

/**
 * Reads a stored secret with whichever key encrypted it, so adding SECRET_KEY
 * to an existing install keeps working.
 */
export async function decryptStoredSecret(env: Env, payload: string): Promise<string> {
  const candidates: string[] = [];
  const configured = env.SECRET_KEY?.trim();
  if (configured) candidates.push(configured);
  const installKey = await getSetting(env.DB, INSTALL_KEY);
  if (installKey && !candidates.includes(installKey)) candidates.push(installKey);

  for (const key of candidates) {
    try {
      return await decryptSecret(payload, key);
    } catch {
      // Try the next key.
    }
  }
  throw new Error("Stored secret is not readable");
}
