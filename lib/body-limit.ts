// How big a request may be, read off its headers before anything reads the
// rest. What a page sends is a few kilobytes; a PDF, a broker's CSV, a backup
// file and what the machine hands over are the big ones, and Next cuts any
// body off at 10 MB. One that does not say its length is turned away too.
const SMALL = 1024 * 1024;
const BIG = 10 * SMALL;
const UPLOADS = new Set(["/api/backup", "/api/dividends/parse", "/api/transactions/parse-note", "/api/transactions/import", "/api/funds/statement"]);

export type Refusal = { status: 411 | 413; error: string };

export function refuseBody(pathname: string, headers: { get(name: string): string | null }): Refusal | null {
  if (headers.get("transfer-encoding")) return { status: 411, error: "The request must say its length." };
  const big = UPLOADS.has(pathname) || pathname.startsWith("/api/cron/");
  const most = big ? BIG : SMALL;
  const length = Number(headers.get("content-length") ?? 0);
  return length <= most ? null : { status: 413, error: `Too big: ${most / SMALL} MB at most.` };
}
