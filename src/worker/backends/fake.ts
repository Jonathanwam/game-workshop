// Keyless scripted builder for demo and tests. The agent part is scripted, but every build and
// test step runs for real through the same tools, so progress events are actual events.
import fs from 'node:fs';
import path from 'node:path';
import type { ToolBox } from '../tools';
import type { WorkerJob } from '../../shared/workerProtocol';

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function chooseVariant(job: WorkerJob): string {
  const change = (job.revision?.change ?? '').toLowerCase();
  if (change.includes('test: broken')) return 'broken';
  if (change.includes('schema 2')) return 'mars-schema2';
  if (/jump|bounce|higher|clear the/.test(change)) return 'mars-jump';
  if (/mars|level|space/.test(change)) return 'mars';
  return 'city';
}

export async function runFake(job: WorkerJob, tools: ToolBox): Promise<{ summary: string; rationale: string }> {
  const d = job.fakeDelayMs;
  const must = async (name: string, args: Record<string, unknown>) => { const r = await tools.call(name, args); if (r.isError) throw new Error(`${name} failed: ${r.text}`); return r; };
  const variant = chooseVariant(job);
  const variants = JSON.parse(fs.readFileSync(path.join(job.fixtureDir, 'variants.json'), 'utf8'));
  await tools.call('set_progress', { stage: 'designing', phrase: variant === 'city' ? 'Planning your city' : 'Planning the change' });
  await pause(d);
  await tools.call('read_kit_docs', {});
  const main = fs.readFileSync(path.join(job.fixtureDir, 'src', 'main.js'), 'utf8');
  if (variant === 'broken') {
    await tools.call('set_progress', { stage: 'writing_code', phrase: 'Trying something new' });
    // Builds fine but crashes on startup: only the host's verification can catch it.
    await tools.call('write_file', { path: 'src/main.js', content: `${main.split('\n').slice(0, 6).join('\n')}\nthrow new Error('fixture: broken update');\n` });
  } else {
    await tools.call('set_progress', { stage: 'writing_code', phrase: variant === 'city' ? 'Building the street' : variant === 'mars-jump' ? 'Making jumps bigger' : 'Adding Mars' });
    await must('write_file', { path: 'src/main.js', content: main });
    // The fixture's other modules (art, etc.).
    for (const f of fs.readdirSync(path.join(job.fixtureDir, 'src'))) {
      if (f === 'main.js' || f === 'config.js' || !f.endsWith('.js')) continue;
      await must('write_file', { path: `src/${f}`, content: fs.readFileSync(path.join(job.fixtureDir, 'src', f), 'utf8') });
    }
    await pause(d);
    if (variant !== 'mars-jump') await tools.call('set_progress', { stage: 'writing_code', phrase: 'Adding zombies' });
    const cfg = { ...variants[variant] };
    delete cfg.title;
    await must('write_file', { path: 'src/config.js', content: `// Game settings\nexport const CONFIG = ${JSON.stringify(cfg, null, 2)};\n` });
    await must('write_file', { path: 'index.html', content: fs.readFileSync(path.join(job.fixtureDir, 'index.html'), 'utf8') });
  }
  await pause(d);
  const b = await tools.call('build_game', {});
  if (b.isError) throw new Error(b.text);
  await pause(d);
  await tools.call('test_game', { check_requested_change: true });
  // The fake never repairs: a failing fixture reaches the host's final checks and fails there.
  tools.lastTestOk = true;
  const summaries: Record<string, string> = {
    city: 'City Streets: dodge a fast zombie and a big slow zombie, grab stars, and reach the glowing pad.',
    mars: 'Added Mars Base, unlocked after clearing the city, with a supply crate in the canyon path.',
    'mars-jump': 'Made the jump higher so the player can clear the supply crate on Mars.',
    'mars-schema2': 'Changed the save format (checkpoint schema 2).',
    broken: 'Fixture: an update that fails at startup.',
  };
  return { summary: summaries[variant], rationale: 'Fixture game: Three.js with procedural low-poly meshes from the kit; deterministic step() for testing.' };
}
