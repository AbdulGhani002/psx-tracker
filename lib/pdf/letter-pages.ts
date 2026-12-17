import "server-only";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync } from "node:fs";
import { mkdtemp, writeFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";

// A company letter's text, page by page: the PDF's own, or OCR for a scanned
// one (pdftoppm and tesseract on the server). What was read stays with the
// file while it is in memory, so the dividend and the results readers do not
// scan the same page twice.

const pExec = promisify(execFile);
const PDFTOPPM = process.env.PDFTOPPM_BIN ?? "/usr/bin/pdftoppm";
const TESSERACT = process.env.TESSERACT_BIN ?? "/usr/bin/tesseract";

export const canOcr = () => existsSync(PDFTOPPM) && existsSync(TESSERACT);

const layers = new WeakMap<Buffer, Promise<string[]>>();
const scans = new WeakMap<Buffer, Map<string, Promise<string | null>>>();

// The PDF's own text, a string a page; [] when the file cannot be read.
export function pageTexts(bytes: Buffer): Promise<string[]> {
  let t = layers.get(bytes);
  if (!t) {
    t = (async () => {
      try {
        const pdf = await getDocumentProxy(new Uint8Array(bytes));
        const { text } = await extractText(pdf, { mergePages: false });
        return Array.isArray(text) ? text : [String(text ?? "")];
      } catch {
        return [];
      }
    })();
    layers.set(bytes, t);
  }
  return t;
}

// One page through OCR, or null when it cannot be. Layout 4 reads most
// statements; 6 finds some rows it drops.
export function ocrPage(bytes: Buffer, page: number, layout: 4 | 6 = 4): Promise<string | null> {
  const kept = scans.get(bytes) ?? new Map<string, Promise<string | null>>();
  scans.set(bytes, kept);
  const key = `${page}:${layout}`;
  let t = kept.get(key);
  if (!t) {
    t = scan(bytes, page, layout);
    kept.set(key, t);
  }
  return t;
}

async function scan(bytes: Buffer, page: number, layout: 4 | 6): Promise<string | null> {
  if (!canOcr()) return null;
  const dir = await mkdtemp(join(tmpdir(), "psx-letter-"));
  try {
    const pdf = join(dir, "letter.pdf");
    await writeFile(pdf, bytes);
    await pExec(PDFTOPPM, ["-r", "200", "-gray", "-f", String(page), "-l", String(page), "-png", pdf, join(dir, "page")], { timeout: 180_000 });
    const image = (await readdir(dir)).find((x) => x.startsWith("page") && x.endsWith(".png"));
    if (!image) return null;
    const { stdout } = await pExec(TESSERACT, [join(dir, image), "-", "--psm", String(layout)], { timeout: 180_000, maxBuffer: 8 << 20 });
    return stdout;
  } catch {
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
