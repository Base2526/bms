// The collector sends this report to a model. Every database field is untrusted.
export function redactLogReportText(value, max = 2_000) {
  return String(value ?? "")
    .replace(/["']?\b(?:authorization|password|passcode|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|device[_-]?token|cookie|pin)["']?\s*[:=]\s*(?:["'][^"']*["']|[^\s"'&,;}]+)/gi, "[REDACTED]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "[REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]+)?\b/g, "[REDACTED]")
    .replace(/\b(?:sk-|xox[baprs]-|gh[pousr]_)[A-Za-z0-9_-]{8,}\b/gi, "[REDACTED]")
    // Device tokens are lower case. Ignoring case here hid our own codes, such as POS_SCREEN_CRASHED.
    .replace(/\b(?:pos|bmsk)_[A-Za-z0-9_-]{8,}/g, "[REDACTED]")
    .replace(/\benc:[A-Za-z0-9+/=:]{8,}/gi, "[REDACTED]")
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[EMAIL]")
    .replace(/(?:\+66[689]\d{8}|\b0[689]\d{8}\b)/g, "[PHONE]")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[IP]")
    .replace(/\b\d{10,19}\b/g, "[NUMBER]")
    .replace(/\b[0-9a-f]{32,}\b/gi, "[HEX]")
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, "[REDACTED]")
    .slice(0, max);
}

function inline(value, max = 2_000) {
  return redactLogReportText(value, max)
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\\`*_{}\[\]()#+.!>|]/g, "\\$&");
}

const time = (value) => (value ? new Date(value).toISOString() : "never");
/** A release is printed only in its own shape; the redactor would otherwise mask an all-digit one. */
const releaseName = (value) => (/^[0-9a-f]{12}$/.test(String(value)) ? String(value) : "unknown");
const IMPACT = { 1: "money, stock or cannot sell", 2: "several shops", 3: "new in the newest release", 4: "other" };

function header(data, { today, hours, checkout, distances }) {
  let md = `# BMS Log Triage — ${today}\n\n`;
  md += `Window: ${hours} hours · all exported fields redacted · shops and devices are counts, never names or ids\n\n`;
  md += "**Row counts are not occurrence counts.** Each web process stores one row per distinct fault every 10 seconds, so a frequent fault is under-counted.\n\n";
  md += "## Sources\n\n";
  for (const source of data.sources) {
    md += `- ${source.source}: readable · newest row of any level: ${time(source.latest)}`;
    if (!source.latest) md += " · **never received a row, so silence here proves nothing**";
    else if (Date.now() - new Date(source.latest).getTime() > hours * 3_600_000) md += " · **nothing at all in this window; check that it is still being written**";
    md += "\n";
  }
  md += `\n## Releases\n\n- Checked-out commit: ${releaseName(checkout)}\n`;
  for (const item of data.releases) {
    const name = releaseName(item.release);
    const distance = name === "unknown" ? "built without BMS_SOURCE_COMMIT, so the source version is not known"
      : distances?.[name] ?? "relation to the checkout not known";
    md += `- ${name}: ${Number(item.errors) || 0} error rows · seen ${time(item.first_at)} to ${time(item.last_at)} · ${distance}\n`;
  }
  return `${md}\n`;
}

function serverGroup(row, index) {
  const kind = [row.error_name, row.kind].filter((value, at, all) => value && all.indexOf(value) === at).join(" ");
  let md = `### S${index + 1}. [${inline(row.source, 30)} / ${inline(row.category, 80)}] ${inline(row.msg)}\n`;
  md += `- Impact: ${IMPACT[row.impact]}${row.isNew ? " · not seen in any older release of this window" : ""}\n`;
  md += `- Fault: ${inline(kind || "class not recorded", 120)} · at ${inline(row.frame || "position not recorded", 300)}\n`;
  md += `- Action: ${inline(row.action || "none", 120)} · route: ${inline(row.route || "none", 300)}\n`;
  md += `- Rows: ${Number(row.rows) || 0} · shops: ${Number(row.shops) || 0} (${Number(row.unattributed) || 0} rows without a shop) · devices that reported the same attempt: ${Number(row.devices) || 0}\n`;
  md += `- First: ${time(row.first_at)} · latest: ${time(row.last_at)}\n`;
  md += `- Release: ${releaseName(row.release)}`;
  const others = row.seenIn.map(releaseName).filter((name) => name !== releaseName(row.release));
  md += others.length ? ` · same route, class and file also in: ${others.join(", ")}\n` : "\n";
  if (row.stack) {
    const stack = redactLogReportText(row.stack, 12_000)
      .split("\n").slice(0, 20).join("\n").replace(/```/g, "''' ");
    md += `\n\`\`\`text\n${stack}\n\`\`\`\n`;
  }
  return `${md}\n`;
}

function deviceGroup(row, index) {
  let md = `### D${index + 1}. ${inline(row.action, 120)}${row.code ? ` · ${inline(row.code, 80)}` : ""}\n`;
  if (row.outcome === "unknown" && String(row.action).startsWith("pos.print.")) {
    md += "- **Print result unknown: the job was handed over, but nobody knows whether paper came out. Look at the paper before printing again.**\n";
  } else if (row.outcome === "unknown") md += "- **Outcome unknown: the till did not learn the result. Check for a completed or duplicated transaction before anything else.**\n";
  else if (row.outcome) md += `- Outcome: ${inline(row.outcome, 40)}\n`;
  md += `- Category: ${inline(row.category, 60)} · route: ${inline(row.route || "none", 200)} · platform: ${inline(row.platform || "not sent", 40)} · app version: ${inline(row.app_version || "not sent", 80)}\n`;
  const detail = [row.workflow && `kiosk workflow: ${inline(row.workflow, 20)}`, row.error_name && `error class: ${inline(row.error_name, 60)}`,
    row.frame && `at ${inline(row.frame, 120)}`, row.http_status && `HTTP ${inline(row.http_status, 5)}`,
    row.longest_ms != null && `longest wait ${Number(row.longest_ms) || 0} ms`,
    row.native_code && `platform error ${inline(row.native_code, 10)}`].filter(Boolean);
  if (detail.length) md += `- Evidence: ${detail.join(" · ")}\n`;
  md += `- Events: ${Number(row.rows) || 0} · shops: ${Number(row.shops) || 0} · devices: ${Number(row.devices) || 0}\n`;
  md += `- Happened: ${time(row.first_at)} to ${time(row.last_at)}${Number(row.late) ? ` · ${Number(row.late)} arrived more than an hour late` : ""}\n`;
  md += `- Same attempt in the server log: ${Number(row.seen_by_server) || 0} · device got no answer: ${Number(row.no_answer) || 0}\n`;
  return `${md}\n`;
}

function section(title, rows, total, render, empty) {
  let md = `## ${title}\n\n`;
  if (!rows.length) return `${md}${empty}\n\n`;
  if (total > rows.length) md += `**Showing ${rows.length} of ${total} groups; ${total - rows.length} lower-impact groups were cut by LOG_MAX_GROUPS.**\n\n`;
  return md + rows.map(render).join("");
}

export function formatLogReport(data, options) {
  const { pairing } = data;
  let md = header(data, options);
  md += section("Server errors", data.server, data.serverTotal, serverGroup, "Read successfully; no error row in this window.");
  md += section("Device events", data.device, data.deviceTotal, deviceGroup, "Read successfully; no error or warning event was received in this window.");
  md += "## Device and server, same attempt\n\n";
  md += `- Device events: ${Number(pairing.events) || 0} · with an attempt id: ${Number(pairing.with_attempt) || 0} · outcome unknown: ${Number(pairing.unknown_outcome) || 0}\n`;
  md += `- Also in the server log: ${Number(pairing.seen_by_server) || 0} (of these, the device got no answer: ${Number(pairing.no_answer_but_seen) || 0})\n`;
  md += `- No answer and nothing in the server log: ${Number(pairing.no_answer_not_seen) || 0}. This does **not** show that the server failed: the request may never have arrived, or it succeeded and only the answer was lost.\n`;
  return md;
}
