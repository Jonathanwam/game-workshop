// The trusted Three.js build recipe. Both the worker (for the authoring agent's build tool) and
// the host (for the final staged artifact) use exactly this function. The game's source cannot
// change the recipe: there is no package.json, no plugins, and imports are limited to the game's
// own src/ folder, the pinned Three.js copy, and the trusted kit files.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as esbuild from 'esbuild';
import { isInside, walkFiles, safeResolve } from '../shared/fsSafety';

export interface RecipePaths { threeDir: string; kitDir: string }

export interface BuildOutput {
  ok: boolean;
  errors: string[];
  warnings: string[];
  manifest?: Manifest;
  ms: number;
}

export interface Manifest {
  recipe: string;
  builtAt: number;
  files: { path: string; bytes: number; sha256: string }[];
  totalBytes: number;
}

export const RECIPE_ID = 'threejs-esbuild/1';

const ASSET_EXT = new Set(['.glb', '.gltf', '.bin', '.png', '.jpg', '.jpeg', '.webp', '.ktx2', '.ogg', '.mp3', '.wav', '.json', '.txt']);
const MAX_ASSET_BYTES = 25 * 1024 * 1024;
const MAX_TOTAL_BYTES = 120 * 1024 * 1024;
const MAX_HTML_BYTES = 200 * 1024;
const KIT_FILES = new Set(['gw-adapter.js', 'gw-kit.js', 'gw-art.js']);

function sha256(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function guardPlugin(workspace: string, paths: RecipePaths): esbuild.Plugin {
  const srcRoot = path.join(workspace, 'src');
  const threeBuild = path.join(paths.threeDir, 'build', 'three.module.js');
  const threeJsm = path.join(paths.threeDir, 'examples', 'jsm');
  return {
    name: 'gw-guard',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === 'entry-point') return undefined;
        const spec = args.path;
        if (spec === 'three') return { path: threeBuild };
        if (spec.startsWith('three/addons/') || spec.startsWith('three/examples/jsm/')) {
          const rest = spec.replace(/^three\/(addons|examples\/jsm)\//, '');
          const p = path.join(threeJsm, rest.endsWith('.js') ? rest : `${rest}.js`);
          if (!isInside(threeJsm, p) || !fs.existsSync(p)) return { errors: [{ text: `Unknown Three.js addon "${spec}"` }] };
          return { path: p };
        }
        const base = path.basename(spec);
        if ((spec.startsWith('./') || spec.startsWith('../')) && KIT_FILES.has(base) && isInside(srcRoot, args.importer)) {
          return { path: path.join(paths.kitDir, base) };
        }
        if (spec.startsWith('./') || spec.startsWith('../')) {
          const resolved = path.resolve(args.resolveDir, spec);
          // Allow relative imports inside three and the kit themselves.
          if (isInside(paths.threeDir, args.importer) && isInside(paths.threeDir, resolved)) return { path: resolved };
          if (isInside(paths.kitDir, args.importer) && isInside(paths.kitDir, resolved)) return { path: resolved };
          if (!isInside(srcRoot, resolved)) return { errors: [{ text: `Import "${spec}" leaves the game's src folder` }] };
          const withExt = fs.existsSync(resolved) ? resolved : (fs.existsSync(`${resolved}.js`) ? `${resolved}.js` : resolved);
          if (!fs.existsSync(withExt)) return { errors: [{ text: `File not found: ${spec}` }] };
          const real = fs.realpathSync.native(withExt);
          if (!isInside(fs.realpathSync.native(srcRoot), real)) return { errors: [{ text: `Import "${spec}" resolves outside src` }] };
          return { path: real };
        }
        return { errors: [{ text: `Only "three", "three/addons/...", ./gw-adapter.js, ./gw-kit.js, ./gw-art.js and your own src files can be imported (got "${spec}")` }] };
      });
    },
  };
}

export async function buildGame(workspace: string, outDir: string, paths: RecipePaths): Promise<BuildOutput> {
  const t0 = Date.now();
  const errors: string[] = [];
  const warnings: string[] = [];
  const realWs = fs.realpathSync.native(workspace);
  let entry: string;
  try {
    entry = safeResolve(realWs, 'src/main.js', { mustExist: true });
  } catch {
    return { ok: false, errors: ['src/main.js is missing'], warnings, ms: Date.now() - t0 };
  }
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  try {
    const r = await esbuild.build({
      entryPoints: [entry],
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: ['chrome120'],
      outfile: path.join(outDir, 'game.js'),
      absWorkingDir: realWs,
      write: true,
      logLevel: 'silent',
      minify: false,
      sourcemap: false,
      legalComments: 'none',
      plugins: [guardPlugin(realWs, paths)],
      loader: { '.js': 'js', '.json': 'json' },
      // No environment or file system values are injected into the bundle.
      define: { 'process.env.NODE_ENV': '"production"' },
    });
    for (const w of r.warnings.slice(0, 10)) warnings.push(formatMsg(w));
  } catch (e) {
    const failure = e as esbuild.BuildFailure;
    if (failure.errors) for (const m of failure.errors.slice(0, 12)) errors.push(formatMsg(m));
    else errors.push(String((e as Error).message || e).slice(0, 400));
    return { ok: false, errors, warnings, ms: Date.now() - t0 };
  }

  // index.html (the game's own, or a default page).
  const htmlSrc = path.join(realWs, 'index.html');
  let html = fs.existsSync(htmlSrc) ? fs.readFileSync(htmlSrc, 'utf8') : '';
  if (!html || html.length > MAX_HTML_BYTES || !/game\.js/.test(html)) {
    if (html) warnings.push('index.html was replaced with the default page (it must load ./game.js)');
    html = DEFAULT_HTML;
  }
  fs.writeFileSync(path.join(outDir, 'index.html'), html);

  // Assets.
  let total = 0;
  const assetsDir = path.join(realWs, 'assets');
  if (fs.existsSync(assetsDir)) {
    for (const f of walkFiles(assetsDir)) {
      const ext = path.extname(f.rel).toLowerCase();
      if (!ASSET_EXT.has(ext)) { warnings.push(`Skipped asset with unsupported type: assets/${f.rel}`); continue; }
      if (f.size > MAX_ASSET_BYTES) { errors.push(`Asset too large: assets/${f.rel}`); continue; }
      total += f.size;
      const to = path.join(outDir, 'assets', ...f.rel.split('/'));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(f.abs, to);
    }
  }
  if (total > MAX_TOTAL_BYTES) errors.push('Assets are larger than the 120 MB limit');
  if (errors.length) return { ok: false, errors, warnings, ms: Date.now() - t0 };

  const files = walkFiles(outDir).map((f) => ({ path: f.rel, bytes: f.size, sha256: sha256(f.abs) }));
  const manifest: Manifest = { recipe: RECIPE_ID, builtAt: Date.now(), files, totalBytes: files.reduce((a, f) => a + f.bytes, 0) };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return { ok: true, errors, warnings, manifest, ms: Date.now() - t0 };
}

function formatMsg(m: esbuild.Message): string {
  const loc = m.location ? `${m.location.file.replace(/\\/g, '/').split('/src/').pop()}:${m.location.line}:${m.location.column} ` : '';
  return `${loc}${m.text}`.slice(0, 400);
}

const DEFAULT_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Game</title>
<style>html,body{margin:0;height:100%;overflow:hidden;background:#111}canvas{display:block;width:100vw;height:100vh}</style>
</head><body><script type="module" src="./game.js"></script></body></html>
`;
