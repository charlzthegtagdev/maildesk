import type { Env } from "./types";

/**
 * Files (raw RFC822 messages, attachments, profile pictures) live in Workers KV
 * rather than R2: KV is included in the Workers Free plan and needs no payment
 * method, while enabling R2 requires billing details.
 *
 * KV values are capped at 25 MiB and metadata at 1 KiB, so only the content type
 * is kept alongside each value.
 */
export const KV_VALUE_LIMIT = 25 * 1024 * 1024;

export interface StoredFile {
  body: ReadableStream;
  contentType: string;
}

export function putFile(
  env: Env,
  key: string,
  data: ArrayBuffer | Uint8Array,
  contentType: string,
): Promise<void> {
  return env.FILES.put(key, data, { metadata: { contentType } });
}

/** KV's binding only deletes one key at a time, so fan out and wait. */
export async function deleteFiles(env: Env, keys: string[]): Promise<void> {
  await Promise.all(keys.map((key) => env.FILES.delete(key)));
}

export async function getFile(env: Env, key: string): Promise<StoredFile | null> {
  const stored = await env.FILES.getWithMetadata(key, { type: "stream" });
  if (!stored.value) return null;
  const metadata = stored.metadata as { contentType?: string } | null;
  return {
    body: stored.value,
    contentType: metadata?.contentType || "application/octet-stream",
  };
}
