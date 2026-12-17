import { Schema, model, models, type InferSchemaType, type Model } from "mongoose";

// Cached company fundamentals (EPS / profit per fiscal year) scraped from PSX.
// One document per symbol, refreshed when stale. Used by the dividend forecast
// to ground projections in earnings.
const AnnualSchema = new Schema(
  {
    fiscalYear: { type: Number, required: true },
    eps: { type: Number, default: null },
    profitAfterTax: { type: Number, default: null },
    netMarginPct: { type: Number, default: null },
    revenue: { type: Number, default: null },
    grossMarginPct: { type: Number, default: null },
  },
  { _id: false }
);

// The statement of financial position read from the company's latest
// readable filed report (lib/prices/balance-sheet.ts). Rupees.
const BalanceSheetSchema = new Schema(
  {
    periodEnd: { type: String, required: true },
    equity: { type: Number, required: true },
    totalAssets: { type: Number, required: true },
    consolidated: { type: Boolean, default: false },
    method: { type: String, default: "" },
    unit: { type: Number, default: 1 },
    page: { type: Number, default: 0 },
    source: { type: String, default: "" }, // the filing's PDF
    reportTitle: { type: String, default: "" },
    readAt: { type: Date, default: () => new Date() },
  },
  { _id: false }
);

// Results by period, from the Quarterly and Annual tables or the letter
// (lib/calculations/results.ts). quarter 4 is the whole year; profit and
// sales in thousands.
const ResultSchema = new Schema(
  {
    fiscalYear: { type: Number, required: true },
    quarter: { type: Number, required: true },
    profit: { type: Number, default: null },
    eps: { type: Number, default: null },
    sales: { type: Number, default: null },
    source: { type: String, default: "psx" }, // psx | letter
    seenAt: { type: String, default: null }, // ISO; null for what was there at the first reading
  },
  { _id: false }
);

const PayoutSchema = new Schema(
  {
    date: { type: String, default: null }, // ISO; announcement date
    bookClosure: { type: String, default: null }, // ISO; book-closure (entitlement) date
    pctOfFace: { type: Number, required: true },
    cycle: { type: String, default: "" }, // F | i | ii | iii
    payoutType: { type: String, default: "cash" }, // cash | bonus | right | other
    source: { type: String, default: "" }, // "letter": read from the company's letter (lib/payout-letters)
  },
  { _id: false }
);

const FundamentalSchema = new Schema(
  {
    symbol: { type: String, required: true, uppercase: true, trim: true, unique: true },
    faceValue: { type: Number, default: 10 },
    sector: { type: String, default: "" }, // PSX sector name (for market sector weights)
    annual: { type: [AnnualSchema], default: [] },
    results: { type: [ResultSchema], default: [] }, // newest first
    latestEps: { type: Number, default: null },
    epsGrowthPct: { type: Number, default: null },
    // Richer fundamentals for sector-aware valuation + display.
    latestNetMarginPct: { type: Number, default: null },
    marginTrendPct: { type: Number, default: null },
    revenueGrowthPct: { type: Number, default: null },
    peTtm: { type: Number, default: null },
    pegTtm: { type: Number, default: null },
    sharesOutstanding: { type: Number, default: null },
    marketCapThousands: { type: Number, default: null },
    fiscalYearEndMonth: { type: Number, default: null },
    balanceSheet: { type: BalanceSheetSchema, default: null },
    // The newest report last tried for a balance sheet, so a scanned filing
    // is not downloaded again every run.
    balanceTried: { type: new Schema({ url: String, at: Date, ok: Boolean }, { _id: false }), default: null },
    qualityCheckedAt: { type: Date, default: null },
    payouts: { type: [PayoutSchema], default: [] }, // authoritative PSX payout history
    source: { type: String, default: "psx-dps" },
    fetchedAt: { type: Date, default: () => new Date() },
  },
  { timestamps: true }
);

export type Fundamental = InferSchemaType<typeof FundamentalSchema> & { _id: string };

export const FundamentalModel: Model<Fundamental> =
  (models.Fundamental as Model<Fundamental>) ||
  model<Fundamental>("Fundamental", FundamentalSchema);
