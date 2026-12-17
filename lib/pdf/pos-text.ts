// Position-aware PDF text extraction.
//
// Broker contract notes and fund statements are laid out in columns; flat text
// extraction scrambles them (unpdf's mergePages interleaves the columns and the
// numbers drift away from their rows). This reconstructs VISUAL LINES instead:
// cluster every text item by its y coordinate (3pt buckets), then sort each
// line's items by x — the same algorithm proven on these exact documents in
// preprocessing. Parsers downstream consume clean per-line strings.
//
// Some sheets (BMA's cashbook) are a portrait page turned on its side, with
// the text running along the page's y axis. Items are also given as they are
// read on screen, x across and y down, whichever way the page is turned.
import { getDocumentProxy } from "unpdf";

export type PosItem = { x: number; y: number; w: number; s: string };
export type PosPage = { turned: boolean; items: PosItem[]; lines: string[] };

// Lines from items whose rows are keyed by `row`, top of the page first.
function join(items: Array<{ row: number; x: number; s: string }>): string[] {
  const rows = new Map<number, Array<{ x: number; s: string }>>();
  for (const it of items) {
    if (!rows.has(it.row)) rows.set(it.row, []);
    rows.get(it.row)!.push(it);
  }
  return [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, row]) => row.sort((a, b) => a.x - b.x).map((i) => i.s).join(" "));
}

export async function extractPages(pdfBytes: Uint8Array): Promise<PosPage[]> {
  const pdf = await getDocumentProxy(pdfBytes);
  const pages: PosPage[] = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const view = page.getViewport({ scale: 1 });
    const [a, b, c, d, e, f] = view.transform as number[];
    const turned = ((view.rotation ?? 0) % 360) !== 0;
    const tc = await page.getTextContent();
    const items: PosItem[] = [];
    const keyed: Array<{ row: number; x: number; s: string }> = [];
    for (const it of tc.items as Array<{ str?: string; width?: number; transform?: number[] }>) {
      const s = (it.str ?? "").trim();
      if (!s || !it.transform) continue;
      const tx = it.transform[4], ty = it.transform[5];
      const x = a * tx + c * ty + e, y = b * tx + d * ty + f;
      items.push({ x, y, w: it.width ?? 0, s });
      // PDF y grows upward on an upright page: the minus puts the top first.
      keyed.push(turned ? { row: Math.round(y / 3), x, s } : { row: -Math.round(ty / 3), x: tx, s });
    }
    pages.push({ turned, items, lines: join(keyed) });
  }
  return pages;
}

export async function extractLines(pdfBytes: Uint8Array): Promise<string[][]> {
  return (await extractPages(pdfBytes)).map((p) => p.lines);
}
