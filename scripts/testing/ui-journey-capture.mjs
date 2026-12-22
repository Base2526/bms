import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

let sequence = 0;

/** Named review capture. The ordinary smoke/gate does not call screenshot here. */
export async function captureJourneyStep(page, step, details = {}) {
  if (process.env.BMS_BROWSER_REVIEW !== '1') return;
  const directory = process.env.BMS_BROWSER_ARTIFACT_DIR;
  if (!directory) throw new Error('BMS_BROWSER_ARTIFACT_DIR is required for review capture');
  if (!/^[a-z0-9][a-z0-9._-]{0,79}$/.test(step)) throw new Error(`Unsafe journey step: ${step}`);
  if (Object.keys(details).some(key => !['fixture', 'state', 'variant'].includes(key))) throw new Error('Review capture metadata is not allowlisted');
  if (typeof details.fixture !== 'boolean' || !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(details.state ?? '')) throw new Error('Fixture flag and safe state are required');
  if (!/^[a-z0-9][a-z0-9._-]{0,79}$/.test(details.variant ?? '')) throw new Error('A safe capture variant is required');
  await mkdir(directory, { recursive: true });
  const name = `${String(++sequence).padStart(3, '0')}-${step}.png`;
  await page.screenshot({ path: path.join(directory, name), fullPage: true, animations: 'disabled' });
  await appendFile(path.join(directory, 'steps.jsonl'), JSON.stringify({
    step, file: name, capturedAt: new Date().toISOString(),
    viewport: page.viewportSize(),
    ...details,
  }) + '\n');
}
