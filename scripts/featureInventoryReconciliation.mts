// Keeps the human inventory (docs/feature-inventory.md) and the release registry naming the same features.
export type RegisteredFeature = { id: string; status: string };
export type InventoryReconciliation = { rows: number; planned: number; problems: string[] };

/** A row marked ready may not point at a feature whose code status is one of these. */
const UNPROVEN = new Set(["BETA", "MOCK", "PILOT", "WIP"]);
/** First header cell of the tables that list features; other tables (legend, links) are ignored. */
const FEATURE_TABLES = new Set(["ฟีเจอร์", "เรื่อง"]);
const cellsOf = (line: string) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map(cell => cell.trim());

export function reconcileFeatureInventory(markdown: string, features: readonly RegisteredFeature[]): InventoryReconciliation {
  const status = new Map(features.map(feature => [feature.id, feature.status]));
  const listed = new Set<string>();
  const problems: string[] = [];
  let rows = 0, planned = 0;
  let columns = 0; // 0 = outside a feature table

  markdown.split(/\r?\n/).forEach((line, index, lines) => {
    const at = `line ${index + 1}`;
    if (!line.startsWith("|")) { columns = 0; return; }
    const cells = cellsOf(line);
    if (!lines[index - 1]?.startsWith("|")) {
      columns = 0;
      if (!FEATURE_TABLES.has(cells[0])) return;
      if (cells.at(-1) !== "ID") problems.push(`${at} feature table has no ID column`);
      else columns = cells.length;
      return;
    }
    if (!columns || cells.every(cell => /^:?-+:?$/.test(cell))) return;
    rows++;
    if (cells.length !== columns) { problems.push(`${at} has ${cells.length} cells, expected ${columns}`); return; }
    const ids = [...cells.at(-1)!.matchAll(/`([^`]+)`/g)].map(match => match[1]);
    if (cells[1].startsWith("📋")) {
      planned++;
      if (ids.length) problems.push(`${at} is planned but names ${ids.join(", ")}`);
      return;
    }
    if (!ids.length) problems.push(`${at} has no feature ID`);
    for (const id of ids) {
      const current = status.get(id);
      if (!current) problems.push(`${at} names an unknown ID ${id}`);
      else if (cells[1].startsWith("✅") && UNPROVEN.has(current)) problems.push(`${at} says ready but ${id} is ${current}`);
      listed.add(id);
    }
  });
  if (!rows) problems.push("no feature tables were found");
  for (const id of status.keys()) if (!listed.has(id)) problems.push(`${id} is registered but not in the inventory`);
  return { rows, planned, problems };
}
