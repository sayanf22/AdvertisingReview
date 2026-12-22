/**
 * CSV for the print shop and the owner's export. Same escaping as the console's `downloadCsv`
 * (src/lib/admin-store.ts): every cell quoted, quotes doubled, and cells starting with = + - @ prefixed
 * with ' so spreadsheets do not run them as formulas (CSV injection).
 */
const cell = (value: string) => `"${(/^[=+\-@]/.test(value) ? `'${value}` : value).replace(/"/g, '""')}"`;

export function toCsv(rows: readonly (readonly string[])[]): string {
  return `${rows.map((row) => row.map(cell).join(",")).join("\n")}\n`;
}
