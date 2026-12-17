import "server-only";
import { connectDb } from "@/lib/db";
import { AnnouncementModel, FundamentalModel, HoldingModel } from "@/lib/models";
import { getCurrentPrices } from "@/lib/data";
import { fetchBoardFile, type BoardFile } from "@/lib/calculations/announcements";
import { findPeriod, letterResult, mergeResults, periodEnd, periodsBefore, printsLastYear, resultMessage, trailingEps, yearBefore, type LetterFigures, type Period, type Result } from "@/lib/calculations/results";
import { ocrPage, pageTexts } from "@/lib/pdf/letter-pages";

// Results of the companies held, the day they are out: profit and EPS
// against the same period a year before. The nightly read of the exchange's
// company pages keeps each period as its table shows it
// (lib/fundamentals/refresh.ts); a results letter is read sooner, a page at a
// time, and its figures are kept only when last year's beside them are the
// ones on file (lib/calculations/results.ts). Either way a period new here
// sends one message. A letter that cannot be read waits for the table.

const MAX_PAGES = 16;
const NEWS_DAYS = 7;
const DAY = 86400000;
const pkDay = (d: Date) => new Date(d.getTime() + 5 * 3600_000).toISOString().slice(0, 10);
const isResultsLetter = (title: string) => /financial\s+results?/i.test(title) && !/transmission|board\s+meeting|other\s+than|briefing/i.test(title);

type Try = { period: Period; last: Result };

async function readLetter(bytes: Buffer, tries: Try[], shares: number | null): Promise<{ period: Period; figures: LetterFigures; pages: number } | null> {
  const own = await pageTexts(bytes);
  const count = Math.min(own.length || 3, MAX_PAGES);
  const pages: string[] = [];
  const scanned: boolean[] = [];
  const look = (all = false) => {
    for (const t of tries) {
      const figures = letterResult(pages, t.last, shares, all);
      if (figures) return { period: t.period, figures, pages: pages.length };
    }
    return null;
  };
  const again = async (n: number) => {
    pages[n] += `\n${(await ocrPage(bytes, n + 1, 6)) ?? ""}`;
    scanned[n] = false;
  };
  for (let n = 0; n < count; n++) {
    const text = own[n] ?? "";
    scanned.push(text.replace(/\s+/g, "").length < 200);
    pages.push(scanned[n] ? (await ocrPage(bytes, n + 1)) ?? "" : text);
    let got = look();
    // Last year's profit is on this page, so this is the statement: the
    // other layout may have the row this one lost.
    if (!got && scanned[n] && tries.some((t) => printsLastYear(pages[n], t.last))) {
      await again(n);
      got = look();
    }
    if (got) return got;
  }
  const got = look(true);
  if (got) return got;
  for (let n = 0; n < pages.length; n++) if (scanned[n] && /per\s+share/i.test(pages[n])) await again(n);
  return look(true);
}

export type ResultRead = { symbol: string; day: string; title: string; status: string; period?: string; profit?: number; eps?: number; how?: string; pages?: number; seconds?: number; table?: { profit: number | null; eps: number | null } | null };

// The results letters of the companies held, newest figures first into the
// company's results. `check` reads letters again, whatever was done with
// them, and says what the exchange's table has beside it; it keeps nothing.
export async function readResultLetters(opts: { files?: Map<string, BoardFile | null>; limit?: number; sinceDays?: number; check?: boolean } = {}): Promise<ResultRead[]> {
  await connectDb();
  const held = (await HoldingModel.distinct("symbol", { currentShares: { $gt: 0 } })) as string[];
  const rows = (await AnnouncementModel.find({
    symbol: { $in: held },
    title: { $regex: "financial\\s+results?", $options: "i" },
    pdfPath: { $regex: "\\.pdf$" },
    announcedAt: { $gte: new Date(Date.now() - (opts.sinceDays ?? 10) * DAY) },
    ...(opts.check ? {} : { $or: [{ resultRead: { $exists: false } }, { resultRead: null }, { "resultRead.status": "unfetched", "resultRead.attempts": { $lt: 3 } }] }),
  })
    .sort({ announcedAt: 1 })
    .lean()) as any[];

  const out: ResultRead[] = [];
  let read = 0;
  for (const a of rows) {
    if (!isResultsLetter(a.title)) continue;
    if (read >= (opts.limit ?? 2)) break;
    const day = pkDay(new Date(a.announcedAt));
    const base = { symbol: a.symbol as string, day, title: String(a.title).slice(0, 90) };
    const mark = async (status: string, more: Record<string, unknown> = {}) => {
      if (!opts.check) await AnnouncementModel.updateOne({ _id: a._id }, { $set: { resultRead: { status, at: new Date(), ...more } } });
    };
    const f: any = await FundamentalModel.findOne({ symbol: a.symbol }, { results: 1, sharesOutstanding: 1, fiscalYearEndMonth: 1 }).lean();
    const yearEnd = Number(f?.fiscalYearEndMonth ?? 0);
    const kept: Result[] = f?.results ?? [];
    if (!yearEnd || kept.length === 0) {
      // Nothing to check a letter against until the company's page is read.
      out.push({ ...base, status: "no figures on file yet" });
      continue;
    }
    const open = periodsBefore(day, yearEnd).filter((p) => opts.check || !findPeriod(kept, p));
    const tries = open.map((period) => ({ period, last: findPeriod(kept, yearBefore(period)) })).filter((t): t is Try => t.last?.profit != null && t.last.eps != null);
    if (tries.length === 0) {
      const status = open.length === 0 ? "on file" : "last year not on file";
      await mark(status);
      out.push({ ...base, status });
      continue;
    }
    read++;
    const started = Date.now();
    let file = opts.files?.get(a.annId) ?? null;
    if (!file) {
      file = await fetchBoardFile(a.pdfPath);
      opts.files?.set(a.annId, file);
    }
    if (!file) {
      await mark("unfetched", { attempts: Number(a.resultRead?.attempts ?? 0) + 1 });
      out.push({ ...base, status: "unfetched" });
      continue;
    }
    const got = await readLetter(file.bytes, tries, Number(f?.sharesOutstanding ?? 0) || null);
    const seconds = Math.round((Date.now() - started) / 1000);
    if (!got) {
      await mark("unread");
      out.push({ ...base, status: "unread", seconds, table: opts.check ? tableOf(kept, tries[0].period) : undefined });
      continue;
    }
    const period = periodEnd(got.period, yearEnd);
    if (!opts.check) {
      const now: any = await FundamentalModel.findOne({ symbol: a.symbol }, { results: 1 }).lean();
      if (!findPeriod(now?.results ?? [], got.period)) {
        const results = mergeResults(now?.results ?? [], [{ ...got.period, profit: got.figures.profit, eps: got.figures.eps, sales: null, source: "letter" }], new Date().toISOString(), yearEnd);
        await FundamentalModel.updateOne({ symbol: a.symbol }, { $set: { results } });
      }
      await mark("read", { period, how: got.figures.how, pages: got.pages });
    }
    out.push({ ...base, status: "read", period, profit: got.figures.profit, eps: got.figures.eps, how: got.figures.how, pages: got.pages, seconds, ...(opts.check ? { table: tableOf(kept, got.period) } : {}) });
  }
  return out;
}

const tableOf = (rows: Result[], p: Period) => {
  const r = findPeriod(rows, p);
  return r ? { profit: r.profit, eps: r.eps } : null;
};

// For the alerts job: a message for each held company whose results turned up
// in the last days. The alert log sends each period once.
export async function resultAlerts(userId: string, now = Date.now()): Promise<Array<{ key: string; message: string }>> {
  await connectDb();
  const since = new Date(now - NEWS_DAYS * DAY).toISOString();
  const held = (await HoldingModel.distinct("symbol", { userId, currentShares: { $gt: 0 } })) as string[];
  const docs = (await FundamentalModel.find({ symbol: { $in: held }, "results.seenAt": { $gt: since } }, { symbol: 1, results: 1, fiscalYearEndMonth: 1, faceValue: 1 }).lean()) as any[];
  if (docs.length === 0) return [];
  const prices = await getCurrentPrices(docs.map((d) => d.symbol));
  const out: Array<{ key: string; message: string }> = [];
  for (const d of docs) {
    const rows: Result[] = d.results ?? [];
    const yearEnd = Number(d.fiscalYearEndMonth ?? 0);
    const news = rows.filter((r) => r.seenAt && r.seenAt > since).sort((a, b) => periodEnd(b, yearEnd).localeCompare(periodEnd(a, yearEnd)))[0];
    if (!news || !yearEnd) continue;
    const period = { fiscalYear: news.fiscalYear, quarter: news.quarter };
    const end = periodEnd(period, yearEnd);
    const letter: any = await AnnouncementModel.findOne({ symbol: d.symbol, title: { $regex: "financial\\s+results?", $options: "i" }, announcedAt: { $gt: new Date(`${end}T19:00:00Z`) }, "payoutRead.status": { $in: ["dividend", "nil"] } }, { payoutRead: 1 })
      .sort({ announcedAt: -1 })
      .lean();
    const p = letter?.payoutRead;
    const rs = p?.rs ?? (p?.pct != null ? (p.pct / 100) * Number(p.faceValue ?? d.faceValue ?? 10) : null);
    out.push({
      key: `results:${d.symbol}:${period.fiscalYear}-${period.quarter}`,
      message: resultMessage({
        symbol: d.symbol,
        period,
        end,
        now: news,
        then: findPeriod(rows, yearBefore(period)),
        trailing: trailingEps(rows, period),
        price: prices.get(d.symbol) ?? null,
        dividend: p ? { rsPerShare: p.status === "nil" ? null : rs, bookClosure: p.bookClosure ?? null } : null,
      }),
    });
  }
  return out;
}
