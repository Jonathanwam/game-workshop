// Build worker entry (Electron utility process). It does nothing until the host has placed it in
// the build supervisor's Job Object and sent "start".
import type { HostToWorker, WorkerJob, WorkerToHost } from '../shared/workerProtocol';
import { ToolBox } from './tools';
import { runFake } from './backends/fake';
import crypto from 'node:crypto';

const port = process.parentPort;
const send = (m: WorkerToHost) => port.postMessage(m);
let reqSeq = 1;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
const abort = new AbortController();
let started = false;

function hostVerify(withExpectations: boolean): Promise<{ ok: boolean; failures: string[]; evidence: Record<string, unknown>; levels: { id: string; name: string }[] }> {
  const reqId = reqSeq++;
  return new Promise((resolve, reject) => {
    pending.set(reqId, { resolve: resolve as (v: unknown) => void, reject });
    send({ type: 'hostRequest', reqId, method: 'verify', params: { expectations: withExpectations } });
  });
}

function scrub(text: string, secret: string | null): string {
  let t = text;
  if (secret && secret.length > 8) t = t.split(secret).join('[redacted-key]');
  return t.replace(/sk-[A-Za-z0-9_\-]{16,}/g, '[redacted-key]');
}

async function run(job: WorkerJob, secret: string | null): Promise<void> {
  const tools = new ToolBox({ job, send, hostVerify });
  try {
    let result: { summary: string; rationale: string };
    if (job.provider === 'fake') {
      result = await runFake(job, tools);
    } else if (!secret) {
      send({ type: 'failed', reason: `No ${job.provider} key is set up in Parent Settings.`, recoverable: false, blocked: true });
      return;
    } else if (job.provider === 'anthropic') {
      tools.begin();
      const { runClaudeAgent } = await import('./backends/claudeAgent');
      result = await runClaudeAgent(job, tools, secret, send, abort);
    } else {
      tools.begin();
      const { runOpenAI } = await import('./backends/openaiResponses');
      const sid = crypto.createHash('sha256').update(`gw:${job.projectId}`).digest('hex').slice(0, 32);
      result = await runOpenAI(job, tools, secret, send, abort, sid);
    }
    send({ type: 'done', summary: result.summary, rationale: result.rationale, turns: 0 });
  } catch (e) {
    const err = e as Error & { recoverable?: boolean; status?: number };
    const msg = scrub(String(err?.message ?? err), secret);
    const auth = /401|authentication|invalid x-api-key|api key/i.test(msg) || err.status === 401;
    const credit = /credit|billing|quota|insufficient/i.test(msg);
    send({ type: 'log', level: 'error', message: scrub(String(err?.stack ?? msg), secret).slice(0, 3000) });
    if (auth || credit) send({ type: 'failed', reason: auth ? `The ${job.provider} key was not accepted.` : `The ${job.provider} account is out of credit or quota.`, recoverable: false, blocked: true });
    else send({ type: 'failed', reason: msg.slice(0, 400), recoverable: err.recoverable ?? true });
  }
}

port.on('message', (e: { data: HostToWorker }) => {
  const m = e.data;
  if (m.type === 'start' && !started) {
    started = true;
    void run(m.job, m.secret);
  } else if (m.type === 'hostResult') {
    const p = pending.get(m.reqId);
    if (!p) return;
    pending.delete(m.reqId);
    if (m.ok) p.resolve(m.result); else p.reject(new Error(m.error || 'host request failed'));
  }
});

send({ type: 'waiting', pid: process.pid });
