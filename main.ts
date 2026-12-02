// token-radar-01 entry: the radar's program.
//
// Runs as `node main.ts` with no arguments in the grader: it reads the sealed snapshot at
// /input/snapshot.json, scores every protocol that records no token with lib/radar.ts, writes the
// ranked board to /output/board.json, writes the page's data to /output/data.js beside the dashboard,
// copies dashboard/ and screenshots/ into /output, and finally writes /output/dossier.json with the
// vendored make.fun library. Outside the grader, MAKEFUN_OUTPUT_DIR and --input stand in for /output
// and /input:
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildReview } from './lib/radar.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** Read `--name <value>` or `--name=value` from the arguments, else the fallback. */
function flag(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputDir = flag('input', '/input');
const inputFile = inputDir.endsWith('.json') ? inputDir : join(inputDir, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`radar: no snapshot at ${inputFile}; pass --input <file|dir> or mount /input\n`);
  process.exit(2);
}
const out = flag('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = JSON.parse(readFileSync(inputFile, 'utf8'));
if (!Array.isArray(snapshot.protocols) || !Array.isArray(snapshot.watchlist)) {
  process.stderr.write('radar: the snapshot is not one this program reads: no protocols or watchlist\n');
  process.exit(2);
}

const review = buildReview(snapshot);
const board = review.rows;

/** The gate's shape, re-checked here so a bad board fails at build time, not at grading. */
function assertBoard(rows: typeof board): void {
  if (rows.length < 100) throw new Error(`the board holds ${rows.length} rows, under the gate's 100`);
  const seen = new Set<string>();
  let last = Infinity;
  for (const [i, r] of rows.entries()) {
    if (r.rank !== i + 1) throw new Error(`row ${i} carries rank ${r.rank}`);
    if (seen.has(r.slug)) throw new Error(`duplicate slug ${r.slug}`);
    seen.add(r.slug);
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) throw new Error(`bad value on ${r.slug}`);
    if (r.implied_value_usd > last) throw new Error(`value rises at rank ${r.rank}`);
    last = r.implied_value_usd;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) throw new Error(`farm plan length on ${r.slug}`);
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) throw new Error(`farm step length on ${r.slug}`);
  }
  for (const slug of snapshot.watchlist) if (!seen.has(slug)) throw new Error(`watchlist slug ${slug} is not on the board`);
}
assertBoard(board);

const payload = {
  as_of: snapshot.as_of,
  source: snapshot.source,
  floor_usd: snapshot.floor_usd,
  watchlist_size: snapshot.watchlist.length,
  universe_size: snapshot.protocols.length,
  board_size: board.length,
  live_size: review.live.length,
  watchlist_on_board: board.filter((r) => r.on_watchlist).length,
  trading_count: snapshot.protocols.filter((p) => p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null).length,
  set_aside_count:
    snapshot.protocols.length -
    board.length -
    snapshot.protocols.filter((p) => p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null).length,
  global_multiple: review.global_multiple,
  benchmarks: review.benchmarks,
  multiples: review.multiples,
  rows: board.map((r) => ({
    rank: r.rank,
    slug: r.slug,
    name: r.name,
    category: r.category,
    chains: r.chains,
    tvl_usd: r.tvl_usd,
    change_7d: r.change_7d,
    age_days: r.age_days,
    implied_value_usd: r.implied_value_usd,
    multiple: r.multiple,
    comps: r.comps,
    multiple_source: r.multiple_source,
    growth_multiplier: r.growth_multiplier,
    maturity_multiplier: r.maturity_multiplier,
    on_watchlist: r.on_watchlist,
    farm_steps: r.farm_steps,
    farm_cost_usd: r.farm_cost_usd,
    farm_days: r.farm_days,
    farm_capital_usd: r.farm_capital_usd,
  })),
  live: review.live,
};

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board }, null, 0)}\n`);
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify(payload)};\n`);

/** Copy one directory's regular files (not its subdirectories) into `to`. */
function copyDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const page = copyDir(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyDir(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3 || shots.length > 4) {
  process.stderr.write(`radar: screenshots/ holds ${shots.length}; hand in 3 (board, detail, filtered)\n`);
  process.exit(1);
}

// The dossier is written last: the gate rebuilds it from this /output and compares the bytes.
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

const top = board.slice(0, 3).map((r) => `${r.name} $${(r.implied_value_usd / 1e6).toFixed(0)}M`).join(', ');
process.stdout.write(
  `radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} ranked, ${review.live.length} live\n` +
    `radar: top of the board: ${top}\n` +
    `radar: wrote board.json, data.js, dashboard/ (${page.length} files), screenshots/ (${shots.length}) and dossier.json in ${out}\n`,
);
