// The rules of loading a backup file back (lib/backup.ts does the reading and
// writing). A collection whose rows have a name of their own (a share's
// symbol, a portfolio's name, a month) must not end up with two of one.
// Pure.

export type Row = Record<string, unknown>;

// `one`: a user has a single row of it. `unique`: the field no two rows share.
export type Rule = { name: string; one?: boolean; unique?: string };

const idOf = (r: Row): string | null => (r?._id != null ? String(r._id) : null);
const named = (r: Row, rule: Rule): string | null => {
  if (rule.one) return "one";
  const v = rule.unique ? r?.[rule.unique] : null;
  return v == null || v === "" ? null : String(v).toLowerCase();
};

const plain = (v: unknown): v is Row => !!v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;

// A file's collections, when that is what it holds: lists of rows, and no more
// rows than an account could have. Stops at the first thing that is not one.
const MOST_ROWS = 100_000;
export function rowsIn(v: unknown): Record<string, Row[]> | null {
  if (!plain(v)) return null;
  let n = 0;
  for (const rows of Object.values(v)) {
    if (!Array.isArray(rows) || (n += rows.length) > MOST_ROWS || !rows.every(plain)) return null;
  }
  return v as Record<string, Row[]>;
}

// What makes a file unfit to load, found before anything is written.
export function faults(rule: Rule, rows: Row[]): string[] {
  const out: string[] = [];
  const ids = new Set<string>(), names = new Set<string>();
  for (const r of rows) {
    const id = idOf(r);
    if (id && ids.has(id)) out.push(`${rule.name}: duplicate _id ${id}`);
    if (id) ids.add(id);
    if (rule.one) continue;
    const n = named(r, rule);
    if (n && names.has(n)) out.push(`${rule.name}: duplicate ${rule.unique} "${n}"`);
    if (n) names.add(n);
  }
  if (rule.one && rows.length > 1) out.push(`${rule.name}: expected at most 1 document, found ${rows.length}`);
  return out;
}

// For a merge: the rows here that are the file's under another id, by the
// file's. One whose id here belongs to another row of the file is left out.
export function standIns(rule: Rule, here: Row[], file: Row[]): Map<string, string> {
  const at = new Map<string, string>();
  for (const r of here) {
    const n = named(r, rule), id = idOf(r);
    if (n && id) at.set(n, id);
  }
  const taken = new Set(file.map(idOf));
  const out = new Map<string, string>();
  for (const r of file) {
    const n = named(r, rule), id = idOf(r);
    const other = n ? at.get(n) : undefined;
    if (id && other && other !== id && !taken.has(other)) out.set(id, other);
  }
  return out;
}

// A row as it goes in: the account's own, and in the portfolio that stands
// for the file's.
export function claimed(row: Row, userId: string, portfolios: Map<string, string>): Row {
  const to = typeof row.portfolioId === "string" ? portfolios.get(row.portfolioId) : undefined;
  return { ...row, userId, ...(to ? { portfolioId: to } : {}) };
}

// The row as its schema reads it, with ids and dates real again, less what the
// schema adds: a field the file does not have stays missing.
export function sameShape(read: unknown, row: unknown): unknown {
  if (Array.isArray(read) && Array.isArray(row)) return read.map((x, i) => sameShape(x, row[i]));
  if (plain(read) && plain(row)) return Object.fromEntries(Object.entries(read).filter(([k]) => k in row).map(([k, x]) => [k, sameShape(x, row[k])]));
  return read;
}

// --- the copies

export type Copy = { file: string; bytes: number; at: string };
export type Copies = { server: Copy | null; pc: Copy | null };

const DAY = 86400000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pkDay = (iso: string) => new Date(Date.parse(iso) + 5 * 3600_000).toISOString().slice(0, 10);

// A reminder when the copies have stopped coming, and each week after that:
// the server's after two days, the home machine's after five (a weekend and
// a holiday are not late). Nothing for one that was never made.
export function copiesLate(today: string, c: Copies): Array<{ key: string; message: string }> {
  const out: Array<{ key: string; message: string }> = [];
  const say = (where: "server" | "pc", allowed: number, text: (day: string) => string) => {
    const at = c[where]?.at;
    if (!at) return;
    const day = pkDay(at);
    const days = Math.round((Date.parse(today + "T00:00:00Z") - Date.parse(day + "T00:00:00Z")) / DAY);
    if (days >= allowed) out.push({ key: `backup-late:${where}:${day}:${Math.floor((days - allowed) / 7)}`, message: `⚠️ <b>Backup</b> ${text(`${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`)}` });
  };
  say("server", 2, (d) => `The server has made no nightly copy since ${d}.`);
  say("pc", 5, (d) => `Your PC has had no new copy since ${d}. It takes one at 7 pm, Monday to Saturday, when it is on.`);
  return out;
}
