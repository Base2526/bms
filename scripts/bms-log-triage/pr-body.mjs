// Builds the draft PR body: the model's analysis, then the report it was given. Both are redacted
// again, because the analysis quotes log text and a PR is easier to share than a database.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { redactLogReportText } from "./report-format.mjs";

const MAX = 60_000; // GitHub refuses a body over 65,536 characters.
const read = (file) => (existsSync(file) ? readFileSync(file, "utf8") : "");
const analysis = redactLogReportText(read("log-triage-analysis.md"), 40_000).trim()
  || "The analysis step produced no text. Read the report below; no conclusion was reached.";
const report = redactLogReportText(read("bms-log-report.md"), MAX);
const head = `${analysis}\n\n---\n\n🤖 AI-generated from redacted logs. A person must review this before merge. Never auto-merge, never deploy from here.\n\n`;
const room = MAX - head.length;
const cut = report.length > room ? `${report.slice(0, room - 120)}\n\n**The report was cut here to fit a pull request.**` : report;
writeFileSync("log-triage-pr-body.md", head + cut);
