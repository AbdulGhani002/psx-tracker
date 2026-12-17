"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { NumberInput } from "@/components/ui/NumberInput";
import { TextInput } from "@/components/ui/TextInput";
import { Toggle } from "@/components/ui/Toggle";

type Settings = {
  filerStatus: string;
  dividendWhtFiler: number;
  dividendWhtNonFiler: number;
  cgtRateFiler: number;
  cgtRateNonFiler: number;
  brokeragePct?: number;
  podWhtFiler: number;
  podWhtNonFiler: number;
  pmexCommissionPerLot: number;
  pmexCgtPercent: number;
  mfCashReservePct: number;
  inflationPct: number;
  equityRiskPremiumPct: number;
  defaultFairPE: number;
  targetMonthlyIncome: number;
  telegramBotToken: string;
  telegramChatId: string;
  alertsEnabled: boolean;
  autoDividends: boolean;
  autoBonus: boolean;
  zakatOnDividends: string;
  bonusTaxWithheld: boolean;
  bonusTaxFiler: number;
  bonusTaxNonFiler: number;
  announceTelegram?: boolean;
  announceEmail?: boolean;
  announceEmailTo?: string;
  announceTelegramLevel?: string;
  announceEmailLevel?: string;
  alertPrices?: boolean;
  alertLists?: boolean;
  alertExDates?: boolean;
  alertDaily?: boolean;
  alertEvents?: boolean;
  alertBoardMeetings?: boolean;
  alertWeeklyDigest?: boolean;
  telegramQuant?: boolean;
  telegramTrades?: boolean;
  strategyRisk?: string;
  strategyHorizon?: string;
  ratesDay?: number;
};

const ANNOUNCE_LEVELS: Array<{ value: string; label: string }> = [
  { value: "off", label: "Nothing" },
  { value: "board", label: "Board meetings" },
  { value: "key", label: "Board, results, payouts" },
  { value: "all", label: "Everything" },
];

export function AppSettingsManager({ initial, telegramConfigured }: { initial: Settings; telegramConfigured?: boolean }) {
  const router = useRouter();
  const [s, setS] = useState<Settings>(initial);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sendingAnn, setSendingAnn] = useState(false);
  const [annMsg, setAnnMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function set<K extends keyof Settings>(k: K, v: Settings[K]) {
    setS((prev) => ({ ...prev, [k]: v }));
  }

  async function sendTest() {
    setTesting(true);
    setTestMsg(null);
    try {
      // Save first so the server has the latest token/chat id.
      await fetch("/api/settings", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(s) });
      const res = await fetch("/api/alerts/test", { method: "POST" });
      const d = await res.json().catch(() => ({}));
      setTestMsg(res.ok ? { ok: true, text: "Sent — check Telegram." } : { ok: false, text: d?.detail ?? "Failed." });
    } finally {
      setTesting(false);
    }
  }

  async function sendLatestAnnouncement() {
    setSendingAnn(true);
    setAnnMsg(null);
    try {
      await fetch("/api/settings", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(s) });
      const res = await fetch("/api/announcements/test", { method: "POST" });
      const d = await res.json().catch(() => ({}));
      setAnnMsg(res.ok ? { ok: true, text: `${d?.detail ?? "Sent."} (Telegram: ${d?.telegram ?? "off"}, email: ${d?.email ?? "off"})` } : { ok: false, text: d?.detail ?? "Failed." });
    } finally {
      setSendingAnn(false);
    }
  }

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(s),
      });
      if (res.ok) {
        setSavedAt(Date.now());
        const d = await res.json().catch(() => ({}));
        setTestMsg(d?.telegramProblem ? { ok: false, text: `The bot cannot take trades: ${d.telegramProblem}` } : null);
        router.refresh();
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-x-6 gap-y-5">
        <Select
          label="Tax filer status"
          value={s.filerStatus}
          onChange={(v) => set("filerStatus", v)}
          options={[
            { value: "filer", label: "Filer (on ATL)" },
            { value: "non-filer", label: "Non-filer" },
          ]}
          hint="Drives the tax report and the filer/non-filer meter."
        />
        <NumberInput label="Fund cash reserve (%)" value={s.mfCashReservePct ?? 5} onChange={(v) => set("mfCashReservePct", v)} min={0} max={100} step={0.5} suffix="%" hint="Share of total wealth that never leaves the money-market fund. Buy-zone deployment plans subtract it before anything is spendable." />
        <NumberInput label="Inflation (CPI) %" value={s.inflationPct} onChange={(v) => set("inflationPct", v)} min={0} max={100} step={0.5} suffix="%" hint="0 = automatic (live PBS CPI, computed from the official index). Set a value only to OVERRIDE the feed." />

        <NumberInput label="Dividend WHT — filer (%)" value={s.dividendWhtFiler} onChange={(v) => set("dividendWhtFiler", v)} min={0} max={100} step={0.5} suffix="%" />
        <NumberInput label="Dividend WHT — non-filer (%)" value={s.dividendWhtNonFiler} onChange={(v) => set("dividendWhtNonFiler", v)} min={0} max={100} step={0.5} suffix="%" />
        <div />

        <NumberInput label="CGT — filer (%)" value={s.cgtRateFiler} onChange={(v) => set("cgtRateFiler", v)} min={0} max={100} step={0.5} suffix="%" hint="Equities; verify against the current FBR schedule." />
        <NumberInput label="CGT — non-filer (%)" value={s.cgtRateNonFiler} onChange={(v) => set("cgtRateNonFiler", v)} min={0} max={100} step={0.5} suffix="%" />
        <NumberInput label="Brokerage commission (% of value; 3 paisa a share floor, 15% SST added)" value={s.brokeragePct ?? 0.15} onChange={(v) => set("brokeragePct", v)} min={0} max={5} step={0.01} suffix="%" />
        <NumberInput label="Profit-on-debt WHT — filer (%)" value={s.podWhtFiler ?? 15} onChange={(v) => set("podWhtFiler", v)} min={0} max={100} step={0.5} suffix="%" hint="Bank/savings profit and T-bills (Sec 151); withheld at source." />
        <NumberInput label="Profit-on-debt WHT — non-filer (%)" value={s.podWhtNonFiler ?? 35} onChange={(v) => set("podWhtNonFiler", v)} min={0} max={100} step={0.5} suffix="%" />
        <div />

        <NumberInput label="PMEX commission / lot (Rs)" value={s.pmexCommissionPerLot} onChange={(v) => set("pmexCommissionPerLot", v)} min={0} step={10} hint="Round-turn, from your broker schedule." />
        <NumberInput label="PMEX CGT (%)" value={s.pmexCgtPercent} onChange={(v) => set("pmexCgtPercent", v)} min={0} max={100} step={0.5} suffix="%" />
        <div />

        <NumberInput label="Equity risk premium (%)" value={s.equityRiskPremiumPct} onChange={(v) => set("equityRiskPremiumPct", v)} min={0} max={30} step={0.5} suffix="%" hint="Added to the SBP rate for the fair-value required return." />
        <NumberInput label="Default fair P/E" value={s.defaultFairPE} onChange={(v) => set("defaultFairPE", v)} min={1} max={40} step={0.5} hint="Used for the earnings-based fair value." />
        <NumberInput label="Target income (Rs/mo)" value={s.targetMonthlyIncome} onChange={(v) => set("targetMonthlyIncome", v)} min={0} step={10000} hint="For the income planner & passive-income coverage." />
      </div>

      <div className="mt-6 pt-5 border-t border-rule">
        <div className="label-cap mb-3">Telegram alerts</div>
        <p className="text-[12px] text-muted mb-4 max-w-[60ch]">
          Create a bot with @BotFather, paste its token, and your chat id (message @userinfobot to get yours).
          Pick below what the bot sends. The weekly plan and the monthly statement are sent whatever is set here.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
          <TextInput
            label="Bot token"
            value={s.telegramBotToken}
            onChange={(e) => set("telegramBotToken", e.target.value)}
            placeholder={telegramConfigured ? "•••• configured — paste to change" : "123456:ABC-..."}
            hint={telegramConfigured ? "Saved. Leave blank to keep it." : undefined}
          />
          <TextInput label="Chat id" value={s.telegramChatId} onChange={(e) => set("telegramChatId", e.target.value)} placeholder="123456789" />
          <Toggle label="Enable alerts" value={s.alertsEnabled} onChange={(v) => set("alertsEnabled", v)} hint="The master switch for everything below." />
          <div className="flex items-end">
            <Button variant="outline" onClick={sendTest} disabled={testing}>
              {testing ? "Sending…" : "Send test message"}
            </Button>
          </div>
        </div>
        {testMsg && <div className="text-[12px] mt-2" style={{ color: testMsg.ok ? "var(--positive)" : "var(--negative)" }}>{testMsg.text}</div>}

        <div className="text-[13px] font-medium mt-5 mb-2">What you can send the bot</div>
        <Toggle label="Trades and payments" value={s.telegramTrades ?? true} onChange={(v) => set("telegramTrades", v)} hint={'In that chat, type "MEBL 50 543.92", "sell MEBL 50 550" or "deposit 200000", or send the broker\'s cashbook or confirmation PDF. It shows what it will add and waits for you to tap Add.'} />

        <div className="text-[13px] font-medium mt-5 mb-2">What the bot sends</div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
          <Toggle label="Board meetings and results" value={s.alertBoardMeetings ?? true} onChange={(v) => set("alertBoardMeetings", v)} hint="A held company's board meeting up to a week ahead, then its profit and EPS against the year before." />
          <Toggle label="Weekly portfolio digest" value={s.alertWeeklyDigest ?? true} onChange={(v) => set("alertWeeklyDigest", v)} hint="Friday: net worth, unrealised, XIRR, best and worst." />
          <Toggle label="Your lists and rules" value={s.alertLists ?? true} onChange={(v) => set("alertLists", v)} hint="Buy list and price rules when a price is reached, and Friday's index levels." />
          <Toggle label="Market and plan alerts" value={s.alertPrices ?? true} onChange={(v) => set("alertPrices", v)} hint="Rebalance drift, foreign flows, KMI changes, sell discipline." />
          <Toggle label="Ex-dividend reminders" value={s.alertExDates ?? true} onChange={(v) => set("alertExDates", v)} hint="Book closures in the next two weeks, and dividends declared by shares on your buy list." />
          <Toggle label="Evening brief" value={s.alertDaily ?? true} onChange={(v) => set("alertDaily", v)} hint="After the close: the market against a normal day, your shares, rates and the week's dates." />
          <Toggle label="Market dates" value={s.alertEvents ?? true} onChange={(v) => set("alertEvents", v)} hint="The evening before: MPC, CPI, futures expiry, results deadlines, index reviews, T-bill auctions, holidays." />
          <Toggle label="Model charts and the next-day read" value={s.telegramQuant ?? true} onChange={(v) => set("telegramQuant", v)} hint="The daily album of charts and the model's verdict." />
        </div>
      </div>

      <div className="mt-6 pt-4 border-t border-rule">
        <div className="text-[14px] font-semibold">Strategy</div>
        <p className="text-[12.5px] text-muted mt-1 mb-3">
          For the weekly plan and the KSE-100 step alerts. Telegram reminds you to enter rates on the day set here.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-x-6 gap-y-4">
          <div>
            <div className="text-[13px] font-medium">Risk</div>
            <div className="seg mt-1.5 flex-wrap">
              {(["defensive", "balanced", "aggressive"] as const).map((k) => (
                <button key={k} type="button" data-active={(s.strategyRisk ?? "balanced") === k} onClick={() => set("strategyRisk", k)}>
                  {k === "defensive" ? "Defensive" : k === "balanced" ? "Balanced" : "Aggressive"}
                </button>
              ))}
            </div>
            <div className="text-[11.5px] text-muted mt-1.5">40 / 60 / 80% in stocks</div>
          </div>
          <div>
            <div className="text-[13px] font-medium">Horizon</div>
            <div className="seg mt-1.5 flex-wrap">
              {(["short", "medium", "long"] as const).map((k) => (
                <button key={k} type="button" data-active={(s.strategyHorizon ?? "long") === k} onClick={() => set("strategyHorizon", k)}>
                  {k === "short" ? "Under a year" : k === "medium" ? "1 to 3 years" : "3 to 5 years+"}
                </button>
              ))}
            </div>

          </div>
          <NumberInput label="Rates day of the month" value={s.ratesDay ?? 1} onChange={(v) => set("ratesDay", Math.max(1, Math.min(28, Math.round(v))))} min={1} max={28} step={1} hint="1 to 28" />
        </div>
      </div>

      <div className="mt-6 pt-4 border-t border-rule">
        <div className="text-[14px] font-semibold">Automatic recording</div>
        <p className="text-[12.5px] text-muted mt-1 mb-3">
          Dividends and bonus shares announced on the exchange are written to the ledger on their book-closure date from the shares you held, at your filer rate. A warrant uploaded later replaces the figures.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
          <Toggle label="Record dividends" value={s.autoDividends ?? true} onChange={(v) => set("autoDividends", v)} hint="On the book-closure date, gross less withholding." />
          <Toggle label="Record bonus shares" value={s.autoBonus ?? true} onChange={(v) => set("autoBonus", v)} hint="Whole shares only; the fraction is paid in cash by the company." />
          <div>
            <div className="text-[13px] font-medium">Zakat on dividends</div>
            <div className="seg mt-1.5 flex-wrap">
              <button type="button" data-active={(s.zakatOnDividends ?? "none") === "none"} onClick={() => set("zakatOnDividends", "none")}>None (declaration filed)</button>
              <button type="button" data-active={s.zakatOnDividends === "paidUp"} onClick={() => set("zakatOnDividends", "paidUp")}>2.5% of paid-up value</button>
            </div>
          </div>
          <Toggle label="Bonus shares withheld for tax" value={s.bonusTaxWithheld ?? true} onChange={(v) => set("bonusTaxWithheld", v)} hint={`Companies keep ${s.filerStatus === "non-filer" ? s.bonusTaxNonFiler ?? 20 : s.bonusTaxFiler ?? 10}% of a bonus issue against the tax on it.`} />
        </div>
      </div>

      <div className="mt-6 pt-4 border-t border-rule">
        <div className="text-[14px] font-semibold">Company announcements</div>
        <p className="text-[12.5px] text-muted mt-1 mb-3">
          The exchange&apos;s announcements board is read every five minutes. What a company you hold posts is sent as it appears, the document itself with its link: pick how much of it each channel carries. Board meetings are the meeting notices; results, payouts and general-meeting or material-information notices are the rest of what matters; everything else is directors&apos; disclosures, briefings and public notices.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
          <div>
            <div className="text-[13px] font-medium">Send to Telegram</div>
            <div className="seg mt-1.5 flex-wrap">
              {ANNOUNCE_LEVELS.map((l) => (
                <button key={l.value} type="button" data-active={(s.announceTelegramLevel ?? "key") === l.value} onClick={() => set("announceTelegramLevel", l.value)}>{l.label}</button>
              ))}
            </div>
            <div className="text-[11.5px] text-muted mt-1.5">Uses the bot and chat id above.</div>
          </div>
          <div>
            <div className="text-[13px] font-medium">Send by email</div>
            <div className="seg mt-1.5 flex-wrap">
              {ANNOUNCE_LEVELS.map((l) => (
                <button key={l.value} type="button" data-active={(s.announceEmailLevel ?? "all") === l.value} onClick={() => set("announceEmailLevel", l.value)}>{l.label}</button>
              ))}
            </div>
            <div className="text-[11.5px] text-muted mt-1.5">The document attached when it is under 20 MB, the link otherwise.</div>
          </div>
          <TextInput label="Email address" value={s.announceEmailTo ?? ""} onChange={(e) => set("announceEmailTo", e.target.value)} placeholder="Blank: your account email" />
          <div className="flex items-end">
            <Button variant="outline" onClick={sendLatestAnnouncement} disabled={sendingAnn}>
              {sendingAnn ? "Sending…" : "Send the latest announcement now"}
            </Button>
          </div>
        </div>
        {annMsg && <div className="text-[12px] mt-2" style={{ color: annMsg.ok ? "var(--positive)" : "var(--negative)" }}>{annMsg.text}</div>}
      </div>

      <div className="flex items-center gap-3 mt-6 pt-4 border-t border-rule">
        <Button variant="solid" onClick={save} disabled={saving}>
          {saving ? "Saving…" : "Save Settings"}
        </Button>
        {savedAt && Date.now() - savedAt < 3500 && (
          <span className="text-[13px]" style={{ color: "var(--positive)" }}>Saved.</span>
        )}
      </div>
    </Card>
  );
}
