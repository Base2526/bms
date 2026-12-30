// Windows refuses a command line over about 32K characters, so a long file list runs as several
// commands. Every batch must run and count: a lost batch would read as a smaller green run.

/** Consecutive groups whose summed cost stays within the limit. A file is never dropped or split. */
export function planBatches(files, costOf, limit) {
  const batches = [];
  let current = [], used = 0;
  for (const file of files) {
    const cost = costOf(file);
    if (current.length && used + cost > limit) { batches.push(current); current = []; used = 0; }
    current.push(file); used += cost;
  }
  if (current.length) batches.push(current);
  return batches;
}

/** One TAP document from many. If any batch has no plan it died midway, so the result has none either. */
export function mergeTap(parts) {
  const counts = new Map(), body = [];
  let total = 0, complete = parts.length > 0;
  for (const part of parts) {
    let planned = false;
    for (const line of part.split(/\r?\n/)) {
      const plan = /^1\.\.(\d+)$/.exec(line), count = /^# (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) ([\d.]+)$/.exec(line);
      const result = /^(not ok|ok) \d+(.*)$/.exec(line);
      if (plan) planned = true;
      else if (count) counts.set(count[1], (counts.get(count[1]) ?? 0) + Number(count[2]));
      else if (result) body.push(`${result[1]} ${++total}${result[2]}`);
      else if (line && line !== "TAP version 13") body.push(line);
    }
    complete &&= planned;
  }
  return ["TAP version 13", ...body, ...(complete ? [`1..${total}`] : []), ...[...counts].map(([key, value]) => `# ${key} ${value}`), ""].join("\n");
}
