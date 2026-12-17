// Trades typed to the Telegram bot, one a line:
//
//   MEBL 50 543.92              a buy: quantity, then price
//   sell MEBL 50 550            a sale
//   bought 50 MEBL @ 543.92 yesterday
//   16 dec PAKT 10 1,500        a day: 16 dec, 16/12/2026, 2026-12-16, monday
//   MEBL 50 543.92 cheap after the results      words after it are the reason
//   deposit 200k                money in (withdraw 50000 for money out)
//
// A line with only a day sets it for the lines under it. Where the two
// numbers only make sense the other way round (the second is nowhere near
// the share's last price and the first is), they are swapped. Pure, so
// scripts/test-telegram-trades.ts runs it.

export type TypedRow =
  | { kind: "trade"; side: "BUY" | "SELL"; symbol: string; shares: number; price: number; fees: number | null; date: string | null; reason: string }
  | { kind: "cash"; type: "DEPOSIT" | "WITHDRAWAL"; amount: number; date: string | null };
export type TypedText = { rows: TypedRow[]; problems: string[] };

export type TypedContext = {
  today: string; // yyyy-mm-dd in Karachi
  known: (symbol: string) => boolean;
  close: (symbol: string) => number | null; // the last close
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const WEEKDAY = "(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:day)?";
const NOISE = new Set("a an and at of on for the from to in my i we shares share qty price rate rs pkr each per only cash total x".split(" "));
const SIDE = /^(?:buy|bought|buying|b|purchased?|add|added|sell|sold|selling|sale|s)$/i;

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number): string | null => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
};
const addDays = (day: string, n: number) => new Date(Date.parse(day + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

// A day and month with no year is the latest such day not after today.
function thisOrLastYear(m: number, d: number, today: string): string | null {
  const y = Number(today.slice(0, 4));
  const now = iso(y, m, d);
  return now && now <= today ? now : iso(y - 1, m, d);
}

// The day written in a line, and the line without it.
export function takeDate(line: string, today: string): { date: string | null; rest: string; bad?: string } {
  const cut = (m: RegExpExecArray, date: string | null) => ({ date, rest: `${line.slice(0, m.index)} ${line.slice(m.index + m[0].length)}`.replace(/\s+/g, " ").trim(), ...(date ? {} : { bad: m[0].trim() }) });
  let m: RegExpExecArray | null = /\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/.exec(line);
  if (m) return cut(m, iso(Number(m[1]), Number(m[2]), Number(m[3])));
  m = /\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2}|\d{2})\b/.exec(line); // day first, as Pakistan writes it
  if (m) return cut(m, iso(Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]), Number(m[2]), Number(m[1])));
  m = new RegExp(`(?<![\\d.,])(\\d{1,2})(?:st|nd|rd|th)?[\\s-]+(${MONTH})\\b\\.?(?:[\\s,-]+(20\\d{2})\\b)?`, "i").exec(line);
  if (m) {
    const mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1;
    return cut(m, m[3] ? iso(Number(m[3]), mo, Number(m[1])) : thisOrLastYear(mo, Number(m[1]), today));
  }
  m = new RegExp(`\\b(${MONTH})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?![.,]?\\d)(?:[\\s,]+(20\\d{2})\\b)?`, "i").exec(line);
  if (m) {
    const mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1;
    return cut(m, m[3] ? iso(Number(m[3]), mo, Number(m[2])) : thisOrLastYear(mo, Number(m[2]), today));
  }
  m = /\b(today|yesterday)\b/i.exec(line);
  if (m) return cut(m, m[1].toLowerCase() === "today" ? today : addDays(today, -1));
  m = new RegExp(`\\b(?:(?:last|on)\\s+)?(${WEEKDAY})\\b`, "i").exec(line);
  if (m) {
    const want = DAYS.indexOf(m[1].slice(0, 3).toLowerCase());
    const is = new Date(today + "T00:00:00Z").getUTCDay();
    return cut(m, addDays(today, -((is - want + 7) % 7)));
  }
  return { date: null, rest: line };
}

const SCALE: Record<string, number> = { k: 1e3, thousand: 1e3, lac: 1e5, lacs: 1e5, lakh: 1e5, lakhs: 1e5, m: 1e6, mn: 1e6, million: 1e6, cr: 1e7, crore: 1e7, crores: 1e7 };
// A number on its own: not the end of a word (AGICR2) nor a percentage.
const NUMBER = /(@\s*(?:rs\.?\s*)?|(?<![a-z0-9.])(?:at\s+)?(?:rs\.?\s*)?)(\d[\d,]*(?:\.\d+)?|\.\d+)\s*(k|thousand|lacs?|lakhs?|mn|million|m|crores?|cr)?(?![a-z0-9%])(?:\s*\/-)?/gi;
type Num = { value: number; priced: boolean; from: number; to: number };

const numbersIn = (text: string): Num[] =>
  [...text.matchAll(NUMBER)].map((m) => ({
    value: Number(m[2].replace(/,/g, "")) * (SCALE[(m[3] ?? "").toLowerCase()] ?? 1),
    priced: /@|at/i.test(m[1]),
    from: m.index ?? 0,
    to: (m.index ?? 0) + m[0].length,
  }));

const wordsIn = (text: string) => text.split(/[^A-Za-z0-9]+/).filter(Boolean);

// Within a fifth of the last close: a share moves 10% a day at most, and the
// close can be a day or two old.
const fits = (price: number, close: number) => price > close * 0.8 && price < close * 1.25;

function readLine(raw: string, o: TypedContext, day: string | null): TypedRow | string | null {
  const dated = takeDate(raw.trim(), o.today);
  const date = dated.date ?? day;
  let rest = dated.rest.replace(/(\d)\s*[x×*]\s*(?=\d)/gi, "$1 ");
  // "fee 46.91", for a charge that is not the broker's usual one.
  let fees: number | null = null;
  rest = rest.replace(/\bfees?\s*(?:of|:|=)?\s*(?:rs\.?\s*)?(\d[\d,]*(?:\.\d+)?)/i, (_m, v) => {
    fees = Number(String(v).replace(/,/g, ""));
    return " ";
  });
  const words = wordsIn(rest);
  const nums = numbersIn(rest);

  const out = words.some((w) => /^(withdraw(n|al|als)?|withdrew)$/i.test(w)) || /\b(cash|money)\s+out\b|\btook\s+out\b/i.test(rest);
  const into = words.some((w) => /^deposit(ed|s)?$/i.test(w)) || /\b(cash|money)\s+in\b|\btop(ped)?\s*-?up\b/i.test(rest);
  if (out || into) {
    if (nums.length !== 1 || !(nums[0].value > 0)) return nums.length ? "One amount a line, for example: deposit 200000" : null;
    if (dated.bad) return `“${dated.bad}” is not a day`;
    if (date && date > o.today) return "That day has not come yet";
    return { kind: "cash", type: out ? "WITHDRAWAL" : "DEPOSIT", amount: Math.round(nums[0].value * 100) / 100, date };
  }

  // The share: a symbol the exchange lists, one written in capitals first.
  const named = words.filter((w) => !NOISE.has(w.toLowerCase()) && !SIDE.test(w) && !/^\d/.test(w));
  const listed = [...named.filter((w) => w === w.toUpperCase()), ...named].find((w) => o.known(w.toUpperCase()));
  if (!listed) {
    // Nothing to do with a trade, unless it has the shape of one.
    const trade = nums.length >= 2 && named.length === 1 && /^[A-Za-z]{2,9}$/.test(named[0]);
    return trade || (nums.length && named.length === 1 && words.some((w) => SIDE.test(w) && w.length > 1)) ? `“${named[0].toUpperCase()}” is not a share I know` : null;
  }
  if (nums.length === 0) return null; // a sentence about a share
  const symbol = listed.toUpperCase();
  const close = o.close(symbol);

  // The first two numbers are the trade; a third can be what they come to,
  // and whatever words follow are the reason for it.
  const [a, b, c] = nums;
  if (nums.length === 1) return named.length > 2 ? null : `${symbol}: I need the shares and the price, for example: ${symbol} 50 ${(close ?? 543.92).toFixed(2)}`;
  const total = !!c && Math.abs(a.value * b.value - c.value) <= Math.max(1, c.value * 0.005);
  if (c && !total && !/[A-Za-z]/.test(rest.slice(b.to, c.from))) return `${symbol}: I see ${nums.length} numbers; send only the shares and the price`;
  const end = total ? c.to : b.to;
  const head = wordsIn(rest.slice(0, end)), tail = wordsIn(rest.slice(end));
  if (head.filter((w) => !NOISE.has(w.toLowerCase()) && !SIDE.test(w) && !/^\d/.test(w) && w !== listed).length > 2) return null; // a sentence
  const sideWord = head.find((w) => SIDE.test(w)) ?? (tail.filter((w) => w !== listed).length === 1 ? tail.find((w) => SIDE.test(w)) : undefined);
  const side = sideWord && /^s/i.test(sideWord) ? "SELL" : "BUY";
  const said = rest.slice(end).replace(new RegExp(`\\b${listed}\\b`), " ").replace(/^[\s\-–—:,.;/]+/, "").replace(/\s+/g, " ").trim();
  const reason = wordsIn(said).filter((w) => !NOISE.has(w.toLowerCase()) && !SIDE.test(w)).length ? said : "";

  if (dated.bad) return `${symbol}: “${dated.bad}” is not a day`;
  if (date && date > o.today) return `${symbol}: that day has not come yet`;
  let [qty, price] = a.priced && !b.priced ? [b, a] : [a, b];
  if (!a.priced && !b.priced && Number.isInteger(price.value) && close != null && fits(qty.value, close) && !fits(price.value, close)) [qty, price] = [price, qty];
  if (!Number.isInteger(qty.value) || !(qty.value > 0)) return `${symbol}: ${qty.value} is not a whole number of shares`;
  if (!(price.value > 0)) return `${symbol}: the price is missing`;
  return { kind: "trade", side, symbol, shares: qty.value, price: price.value, fees, date, reason };
}

export function parseTyped(text: string, o: TypedContext): TypedText {
  const out: TypedText = { rows: [], problems: [] };
  let day: string | null = null;
  const lines = text
    .split(/[\n;]+/)
    // "MEBL 50 543.92, MUREB 5 908.4": a comma between two trades.
    .flatMap((l) => {
      const parts = l.split(/,\s+(?=[A-Za-z])/);
      return parts.length > 1 && parts.every((p) => numbersIn(p).length >= 2) ? parts : [l];
    })
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines) {
    const only = takeDate(line, o.today);
    if (only.date && !/[A-Za-z0-9]/.test(only.rest)) {
      day = only.date;
      continue;
    }
    const r = readLine(line, o, day);
    if (typeof r === "string") out.problems.push(r);
    else if (r) out.rows.push(r);
  }
  return out;
}

// The day a trade with no day belongs to: today once the market has opened,
// otherwise the last trading day before it.
export function tradeDay(now: Date, holidays: Set<string>): string {
  const pk = new Date(now.getTime() + 5 * 3600_000);
  let day = pk.toISOString().slice(0, 10);
  const open = pk.getUTCHours() * 60 + pk.getUTCMinutes() >= 9 * 60;
  const trading = (d: string) => ![0, 6].includes(new Date(d + "T00:00:00Z").getUTCDay()) && !holidays.has(d);
  if (open && trading(day)) return day;
  for (let k = 0; k < 15; k++) {
    day = addDays(day, -1);
    if (trading(day)) return day;
  }
  return day;
}
