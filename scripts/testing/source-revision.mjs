import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/** A commit plus a content fingerprint for an uncommitted review run. */
export function sourceRevision(root) {
  const head = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const status = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim();
  if (!status) return head;
  const hash = createHash('sha256');
  hash.update(execFileSync('git', ['diff', '--binary', 'HEAD'], { cwd: root, maxBuffer: 64 * 1024 * 1024 }));
  const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '-z'], { cwd: root })
    .toString('utf8').split('\0').filter(Boolean).sort();
  for (const relative of untracked) {
    hash.update(relative);
    hash.update('\0');
    hash.update(readFileSync(path.join(root, relative)));
  }
  return `${head}-dirty-${hash.digest('hex').slice(0, 12)}`;
}
