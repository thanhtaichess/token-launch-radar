// Token launch radar (Node 22, standard library only): a peer-multiple valuation of every pre-token
// protocol in the sealed snapshot, ranked into a board, with a farm plan per protocol.
//
//   node main.ts [--input <snapshot.json|dir>] [--output <dir>]
//
// It reads /input/snapshot.json (frozen DefiLlama data), scores each pre-token protocol with the model
// in lib/model.ts — the median market-cap/TVL multiple of the live tokens in its own category, shrunk
// toward the global median, adjusted for 7-day momentum, tokenless age and chain reach — and writes:
//   /output/board.json    the ranked board the scorer gates on
//   /output/data.js       the same board, shaped for the page
//   /output/dashboard/    a copy of this repository's static dashboard (no network, no framework)
//   /output/screenshots/  a copy of this repository's screenshots
//   /output/dossier.json  the judge's summary, written last with the vendored make.fun library, so it
//                         describes exactly the bytes above
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
//
// The run is deterministic: the same snapshot in the same repository writes the same bytes twice.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildBoard, buildPageData, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's caps, from the competition's gate: the text cap shapes the dossier's bytes, the rest only refuse. */
const DOSSIER_CAPS = {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
};
const PLAIN_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** The value of `--name <value>` or `--name=<value>` in the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

function fail(message: string): never {
  process.stderr.write(`peer radar: ${message}\n`);
  process.exit(1);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) fail(`no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input`);
const outDir = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, peers } = buildBoard(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) fail(`the model wrote a board the gate refuses: ${issue}`);

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(outDir, 'data.js'), dataScript(buildPageData(snapshot, board, peers)));

/** Copy a directory's plain files (no dot names, no nesting) into the output, returning the names copied. */
function copyFlat(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const pageFiles = copyFlat(join(here, 'dashboard'), join(outDir, 'dashboard'));
const shots = copyFlat(join(here, 'screenshots'), join(outDir, 'screenshots'));
if (pageFiles.length < 3) fail(`dashboard/ holds ${pageFiles.length} files: the page needs index.html, a stylesheet and a script`);
if (shots.length < 3 || shots.length > 4) fail(`screenshots/ holds ${shots.length} images: hand in 3 or 4 — the board, a detail view and a filtered view`);
for (const name of shots) {
  if (!PLAIN_NAME.test(name)) fail(`screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters`);
}

// The dossier goes last: it is rebuilt from this output and compared byte for byte.
writeFileSync(join(outDir, 'dossier.json'), buildDossier(outDir, DOSSIER_CAPS));

const covered = board.filter((r) => r.watchlist).length;
process.stdout.write(
  `peer radar: ${snapshot.protocols.length} protocols, ${peers.global_peers} live peers read (global multiple ${peers.global_multiple}x), ` +
    `${board.length} pre-token rows ranked, watchlist ${covered}/${snapshot.watchlist.length}\n` +
    `peer radar: wrote board.json, data.js, dashboard/ (${pageFiles.length} files), screenshots/ (${shots.length} images) and dossier.json under ${outDir}\n`,
);
