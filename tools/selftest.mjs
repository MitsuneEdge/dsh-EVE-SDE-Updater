/**
 * Developer self-test: run the streaming scanner and the proofreading pass
 * against an already-unpacked reference-data directory, then print the report.
 *
 *   node tools/selftest.mjs "D:\path\to\unpacked\sde" [--deep]
 *
 * It does not touch the plugin state, the network, or the archive.
 */
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

import { scanObjectFile } from '../lib/jsonScan.mjs';
import { auditSde, diffIds } from '../lib/audit.mjs';

const dir = process.argv[2];
if (!dir || !existsSync(dir)) {
  console.error('usage: node tools/selftest.mjs <unpacked-sde-dir> [--deep]');
  process.exit(2);
}
const deep = process.argv.includes('--deep');

let failures = 0;
function check(name, ok, detail = '') {
  if (!ok) failures += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

/* 1. streaming scanner must agree with JSON.parse on small members */
for (const member of ['categories.json', 'market_groups.json', 'skills.json', 'stargates.json']) {
  const file = path.join(dir, member);
  if (!existsSync(file)) continue;
  const parsed = JSON.parse(await readFile(file, 'utf8'));
  const entries = [];
  const count = await scanObjectFile(file, (key, value) => entries.push([key, value]));
  const expected = Object.keys(parsed);
  check(`${member} count`, count === expected.length, `${count} vs ${expected.length}`);
  const mismatch = entries.find(([key, value]) => JSON.stringify(parsed[key]) !== JSON.stringify(value));
  check(`${member} values`, mismatch === undefined, mismatch ? `first mismatch at ${mismatch[0]}` : '');
}

/* 2. keys-only scan must produce the same count as a parsed scan */
{
  const file = path.join(dir, 'skills.json');
  if (existsSync(file)) {
    const parsed = await scanObjectFile(file, () => {}, { parse: true });
    const skipped = await scanObjectFile(file, () => {}, { parse: false });
    check('keys-only scan count', parsed === skipped, `${parsed} vs ${skipped}`);
  }
}

/* 3. full proofreading pass */
const phases = [];
const started = Date.now();
const { report, ids } = await auditSde({
  dir,
  cfg: { deepChecks: deep },
  onPhase: (phase) => {
    phases.push(phase);
    process.stdout.write(`\r· ${phase}                              `);
  },
});
process.stdout.write('\r');

console.log(`\nenvironment: ${deep ? 'deep' : 'shallow'}, ${Date.now() - started} ms, ${phases.length} phases`);
console.log(`build: ${report.build.version} (${report.build.release})`);
console.log(
  `summary: ${report.summary.errors} errors, ${report.summary.warnings} warnings, ${report.summary.infos} infos, ${report.summary.records} records, ${report.summary.members} members`,
);
console.log('counts:');
for (const [member, count] of Object.entries(report.counts)) {
  console.log(`  ${member.padEnd(32)} ${String(count).padStart(8)}`);
}
console.log('rules:');
for (const rule of report.rules) {
  console.log(`  [${rule.level}] ${rule.id}: ${rule.title} × ${rule.count}`);
  for (const sample of rule.samples.slice(0, 3)) {
    console.log(`        ${typeof sample === 'string' ? sample : JSON.stringify(sample)}`);
  }
}

const doubled = diffIds(ids, ids);
check(
  'diff of identical snapshots is empty',
  Object.values(doubled.added).every((value) => value === 0) && Object.values(doubled.removed).every((value) => value === 0),
);

const shifted = JSON.parse(JSON.stringify(ids));
shifted.types = shifted.types.slice(0, Math.max(0, shifted.types.length - 3));
const delta = diffIds(shifted, ids);
check('diff reports 3 added types', delta.added.types === 3, String(delta.added.types));

if (!deep) {
  console.log('\n(hint: pass --deep to also parse moons/planets/asteroid_belts/npc_characters)');
}
console.log(failures === 0 ? '\nall checks passed' : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
