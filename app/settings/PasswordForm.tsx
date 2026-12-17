"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";

export function PasswordForm() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (next !== again) return setNote({ ok: false, text: "The two new passwords are not the same." });
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch("/api/account/password", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ current, next }) });
      const b = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(b?.error ?? "That did not work. Try again.");
      setCurrent("");
      setNext("");
      setAgain("");
      setNote({ ok: true, text: "Password changed. Devices already signed in stay signed in." });
    } catch (err) {
      setNote({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  const box = (label: string, value: string, set: (v: string) => void, autoComplete: string) => (
    <label className="block">
      <span className="label-cap block mb-1.5">{label}</span>
      <input type="password" required autoComplete={autoComplete} minLength={autoComplete === "new-password" ? 8 : undefined} value={value} onChange={(e) => set(e.target.value)} className="field text-[13.5px]" />
    </label>
  );

  return (
    <form onSubmit={submit}>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 max-w-[760px]">
        {box("Current password", current, setCurrent, "current-password")}
        {box("New password", next, setNext, "new-password")}
        {box("New password again", again, setAgain, "new-password")}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mt-4">
        <Button type="submit" variant="solid" disabled={busy || !current || !next || !again}>{busy ? "Changing…" : "Change password"}</Button>
        {note && <p role="status" className="text-[13px]" style={{ color: note.ok ? "var(--positive)" : "var(--negative)" }}>{note.text}</p>}
      </div>
    </form>
  );
}
