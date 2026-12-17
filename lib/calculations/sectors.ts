// Sector names, which the exchange writes in several ways.

// Normalise a sector name so "Commercial Banks", "COMMERCIAL BANKS" and
// "commercial  banks" all collapse to one bucket.
export function sectorKey(name: string): string {
  return (name || "Unclassified").toUpperCase().replace(/&AMP;/g, "&").replace(/[^A-Z0-9&]+/g, " ").trim();
}

// Consistent Title Case for display ("OIL & GAS EXPLORATION COMPANIES" →
// "Oil & Gas Exploration Companies").
export function displaySector(name: string): string {
  const s = (name || "Unclassified").replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim().toLowerCase();
  return s.replace(/(^|\s|-|\/|&)([a-z])/g, (_m, sep, ch) => sep + ch.toUpperCase());
}
