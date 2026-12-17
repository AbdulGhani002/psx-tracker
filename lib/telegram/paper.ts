// A PDF sent to the bot, read into rows: BMA's cashbook, a BMA confirmation,
// or another broker's contract note. Nothing is taken from one that does not
// add up (each reader has its own checks).

import { extractPages } from "@/lib/pdf/pos-text";
import { parseBmaCashbook } from "@/lib/brokers/bma-cashbook";
import { parseBmaNote, toImportRows } from "@/lib/brokers/bma-note";
import { genericToImportRows, parseGenericNote } from "@/lib/brokers/generic-note";
import { cashbookRows, type DraftRow } from "./plan";

export type Paper = {
  kind: "cashbook" | "note" | "unknown";
  rows: DraftRow[];
  left: string[]; // left out, and why
  problems: string[]; // it does not add up: nothing is taken
  closing: number | null; // the cash the cashbook ends with
  closingDay: string;
  caution: string; // what to check, when the layout is not one known here
};

const asRows = (rows: Array<{ symbol: string; type: string; date: string | null; shares: number; price: number; fees: number; notes: string }>): DraftRow[] =>
  rows.filter((r) => r.date).map((r) => ({ kind: "trade", side: r.type === "SELL" ? "SELL" : "BUY", symbol: r.symbol, date: r.date as string, shares: r.shares, price: r.price, fees: r.fees, notes: r.notes }));

export async function readPaper(bytes: Uint8Array): Promise<Paper> {
  const out: Paper = { kind: "unknown", rows: [], left: [], problems: [], closing: null, closingDay: "", caution: "" };
  const pages = await extractPages(bytes);
  const book = parseBmaCashbook(pages.map((p) => p.items));
  if (book) {
    const { rows, left } = cashbookRows(book);
    return { ...out, kind: "cashbook", rows: book.problems.length ? [] : rows, left, problems: book.problems, closing: book.closing, closingDay: book.to };
  }
  const lines = pages.map((p) => p.lines);
  const notes = parseBmaNote(lines);
  if (notes.length) return { ...out, kind: "note", rows: asRows(notes.flatMap((c) => toImportRows(c))), problems: notes.flatMap((c) => c.problems) };
  const generic = parseGenericNote(lines);
  const rows = asRows(genericToImportRows(generic));
  return rows.length ? { ...out, kind: "note", rows, caution: "I do not know this broker's layout, so check these against the note" } : out;
}
