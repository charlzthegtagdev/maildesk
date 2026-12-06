// Preflight for `npm run deploy`.
//
// A placeholder database_id makes `wrangler deploy` fail late (after the build and
// upload steps) with an opaque Cloudflare error, which looks like a stuck deploy.
// Catch it up front with instructions instead.
import { readFileSync } from "node:fs";

const ZERO_ID = "00000000-0000-0000-0000-000000000000";
const config = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");

function stringValue(key) {
  const match = config.match(new RegExp(`"${key}"\\s*:\\s*"([^"]*)"`));
  return match ? match[1] : null;
}

const problems = [];

const databaseId = stringValue("database_id");
if (!databaseId || databaseId === ZERO_ID) {
  problems.push(
    "wrangler.jsonc still has the placeholder database_id.\n" +
      "  Fix:  npx wrangler d1 create postfinch\n" +
      "        then paste the database_id it prints into wrangler.jsonc.",
  );
}

const name = stringValue("name");
const workerName = stringValue("WORKER_NAME");
if (name && workerName && name !== workerName) {
  problems.push(
    `"name" (${name}) and "WORKER_NAME" (${workerName}) must be identical —\n` +
      "  Email Routing rules point at WORKER_NAME, so mail stops arriving if they differ.",
  );
}

if (problems.length > 0) {
  console.error(
    "\nPostfinch deploy check failed:\n\n" +
      problems.map((problem) => `- ${problem}`).join("\n\n") +
      "\n",
  );
  process.exit(1);
}
