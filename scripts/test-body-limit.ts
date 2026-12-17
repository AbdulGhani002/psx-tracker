// The size limit on requests (lib/body-limit.ts).
//   npx tsx scripts/test-body-limit.ts
import { refuseBody } from "../lib/body-limit";

let failed = 0;
const check = (name: string, ok: boolean) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
};
const MB = 1024 * 1024;
const at = (path: string, length?: number, more: Record<string, string> = {}) =>
  refuseBody(path, new Headers({ ...(length == null ? {} : { "content-length": String(length) }), ...more }))?.status ?? null;

check("no body", at("/") === null && at("/api/transactions") === null && at("/api/transactions", 0) === null);
check("a form", at("/api/transactions", 900) === null && at("/api/settings", MB) === null);
check("a form over 1 MB", at("/api/transactions", MB + 1) === 413 && at("/api/auth/login", 5 * MB) === 413 && at("/api/telegram/webhook", 2 * MB) === 413);
check("a backup file", at("/api/backup", 9 * MB) === null && at("/api/backup", 10 * MB) === null && at("/api/backup", 10 * MB + 1) === 413);
check("PDFs and the CSV", ["/api/dividends/parse", "/api/transactions/parse-note", "/api/transactions/import", "/api/funds/statement"].every((p) => at(p, 4 * MB) === null && at(p, 11 * MB) === 413));
check("only the upload itself, not what is under it", at("/api/backup/x", 2 * MB) === 413 && at("/api/transactions/abc", 2 * MB) === 413);
check("the machine's routes", at("/api/cron/dps-relay", 4 * MB) === null && at("/api/cron/dps-relay", 11 * MB) === 413);
check("a page", at("/portfolio", 2 * MB) === 413);
check("no length given", at("/api/transactions", undefined, { "transfer-encoding": "chunked" }) === 411 && at("/api/cron/dps-relay", undefined, { "transfer-encoding": "chunked" }) === 411);
check("a length that is no number", at("/api/transactions", undefined, { "content-length": "lots" }) === 413);
check("says how much is allowed", refuseBody("/api/backup", new Headers({ "content-length": "99999999" }))?.error === "Too big: 10 MB at most.");

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
