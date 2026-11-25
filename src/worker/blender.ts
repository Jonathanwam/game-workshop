// Vetted Blender recipes, run in background mode (no UI). The agent supplies JSON parameters,
// never Python: the recipe script is a fixed, trusted file shipped with the app.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { WorkerJob } from '../shared/workerProtocol';

const Vec3 = z.tuple([z.number(), z.number(), z.number()]);
export const PropSpec = z.object({
  name: z.string().regex(/^[a-z0-9-]{1,32}$/).describe('File name for the model, lowercase-with-dashes'),
  parts: z.array(z.object({
    shape: z.enum(['box', 'rounded_box', 'sphere', 'cylinder', 'cone', 'torus', 'capsule']),
    size: Vec3.describe('Width, height, depth in metres'),
    position: Vec3.describe('Centre of the part'),
    rotation: Vec3.optional().describe('Euler degrees'),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    roughness: z.number().optional(),
    metallic: z.number().optional(),
    emission: z.number().optional().describe('Glow strength 0-5'),
  })).min(1).max(40),
  bevel: z.number().optional().describe('Edge bevel in metres (0 to 0.1)'),
});
export type PropSpec = z.infer<typeof PropSpec>;

export async function runBlenderRecipe(job: WorkerJob, spec: PropSpec): Promise<{ ok: boolean; message: string; previewRef?: string }> {
  const blender = job.tools.blender;
  if (!blender || !fs.existsSync(blender)) return { ok: false, message: 'Blender is not available' };
  const outDir = path.join(job.workspaceDir, 'assets', 'models');
  fs.mkdirSync(outDir, { recursive: true });
  const glb = path.join(outDir, `${spec.name}.glb`);
  const previewRef = `${job.jobId}-blender-${spec.name}`;
  const png = path.join(job.previewDir, `${previewRef}.png`);
  const specFile = path.join(job.stagingDir, `prop-${spec.name}.json`);
  fs.writeFileSync(specFile, JSON.stringify({ ...spec, out_glb: glb, out_png: png }));
  const script = path.join(job.tools.recipesDir, 'blender_prop.py');
  const env = { SystemRoot: process.env.SystemRoot ?? 'C:\\Windows', TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '', PATH: path.dirname(blender) };
  const res = await new Promise<{ code: number | null; out: string }>((resolve) => {
    const p = spawn(blender, ['--background', '--factory-startup', '--python-exit-code', '1', '--python', script, '--', specFile], { env, windowsHide: true });
    let out = '';
    p.stdout.on('data', (d) => { out += d; if (out.length > 20000) out = out.slice(-20000); });
    p.stderr.on('data', (d) => { out += d; if (out.length > 20000) out = out.slice(-20000); });
    const t = setTimeout(() => p.kill(), 180_000);
    p.on('exit', (code) => { clearTimeout(t); resolve({ code, out }); });
    p.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out: String(e) }); });
  });
  if (res.code !== 0 || !fs.existsSync(glb)) return { ok: false, message: `Blender recipe failed:\n${res.out.split('\n').filter((l) => /error|Error|Traceback|RECIPE/.test(l)).slice(-12).join('\n')}` };
  const size = fs.statSync(glb).size;
  if (size > 8 * 1024 * 1024) { fs.rmSync(glb); return { ok: false, message: 'The model was too large (over 8 MB); use fewer parts.' }; }
  // Validate the GLB header.
  const head = Buffer.alloc(12);
  const fd = fs.openSync(glb, 'r'); fs.readSync(fd, head, 0, 12, 0); fs.closeSync(fd);
  if (head.toString('ascii', 0, 4) !== 'glTF') { fs.rmSync(glb); return { ok: false, message: 'Blender did not produce a valid GLB file' }; }
  return {
    ok: true, previewRef: fs.existsSync(png) ? previewRef : undefined,
    message: `Saved assets/models/${spec.name}.glb (${Math.round(size / 1024)} KB). Load it with GLTFLoader from 'three/addons/loaders/GLTFLoader.js' using the URL './assets/models/${spec.name}.glb'. The model's origin is at the base centre, 1 unit = 1 metre.`,
  };
}
