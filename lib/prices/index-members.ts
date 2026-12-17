// Which shares are in the exchange's indices, from the index pages the daily
// read keeps (lib/prices/sweep). The KMI All-Share is not one of that read's
// pages: asking for it here puts it on the next read's list, and again once
// the copy kept is a week old.

import { relayedPage } from "@/lib/prices/dps";
import { fetchIndexConstituents, parseIndexConstituents } from "@/lib/timeseries/dps-indices";

const INDEX_NAMES = { KSE100: "KSE-100", KSE30: "KSE-30", KMI30: "KMI-30", KMIALLSHR: "KMI All-Share" };
export type IndexCode = keyof typeof INDEX_NAMES;
export const INDEX_CODES = Object.keys(INDEX_NAMES) as IndexCode[];
export const indexLabel = (code: IndexCode) => INDEX_NAMES[code];

const KEEP_MS = 30 * 60_000;
const OLDEST_MS = 120 * 86400000;
const kept = new Map<IndexCode, { at: number; shares: Set<string> }>();

async function read(code: IndexCode): Promise<Set<string> | null> {
  const seen = kept.get(code);
  if (seen && Date.now() - seen.at < KEEP_MS) return seen.shares;
  let rows = await fetchIndexConstituents(code);
  if (rows.length === 0) {
    // The lists change twice a year, so an old copy does until the next read.
    const html = await relayedPage(`/indices/${code}`, OLDEST_MS);
    rows = html ? parseIndexConstituents(html) : [];
  }
  if (rows.length === 0) return null;
  const shares = new Set(rows.map((r) => r.symbol));
  kept.set(code, { at: Date.now(), shares });
  return shares;
}

// An index's code to its shares. One whose page has never been read is left
// out: its members are not known, which is not the same as none.
export async function indexMembers(codes: IndexCode[] = INDEX_CODES): Promise<Map<IndexCode, Set<string>>> {
  const lists = await Promise.all(codes.map((c) => read(c).catch(() => null)));
  return new Map(codes.flatMap((c, i) => (lists[i] ? [[c, lists[i]!] as const] : [])));
}

// The KMI indices are screened by Meezan, so a member passes today. A share
// in neither did not; with the All-Share list missing, that is not known.
export function kmiStatus(symbol: string, members: Map<IndexCode, Set<string>>): { inKmi30: boolean; inKmiAllShare: boolean; compliant: boolean | null } {
  const inKmi30 = members.get("KMI30")?.has(symbol) ?? false;
  const all = members.get("KMIALLSHR");
  const inKmiAllShare = all?.has(symbol) ?? false;
  return { inKmi30, inKmiAllShare, compliant: inKmi30 || inKmiAllShare ? true : all ? false : null };
}
