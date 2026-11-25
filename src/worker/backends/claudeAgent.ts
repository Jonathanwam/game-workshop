// Claude authoring through the Claude Agent SDK with an explicit, in-process tool set. All
// built-in tools (Bash, file tools, web) are disabled; the agent can only call the Game Workshop
// tools, which run in this worker process with path checks. The SDK subprocess receives the API
// key in its own environment only; build tools (esbuild, Blender) never see it. User and project
// Claude Code settings are not loaded, and the SDK config directory is app-private.
import { z } from 'zod';
import type { WorkerJob, WorkerToHost } from '../../shared/workerProtocol';
import { TOOL_SPECS, type ToolBox } from '../tools';
import { authoringSystemPrompt, authoringTask } from '../authoringPrompt';
import { estimateUsd } from '../../shared/pricing';

export async function runClaudeAgent(job: WorkerJob, tools: ToolBox, apiKey: string, send: (m: WorkerToHost) => void, abort: AbortController): Promise<{ summary: string; rationale: string }> {
  const sdk = await import('@anthropic-ai/claude-agent-sdk');
  const allowed = tools.names();
  const mcpTools = allowed.map((name) => {
    const spec = TOOL_SPECS[name];
    return sdk.tool(name, spec.description, spec.shape as Record<string, z.ZodTypeAny>, async (args: Record<string, unknown>) => {
      const r = await tools.call(name, args);
      return { content: [{ type: 'text' as const, text: r.text }], isError: !!r.isError };
    });
  });
  const server = sdk.createSdkMcpServer({ name: 'gw', version: '1.0.0', tools: mcpTools });
  const env: Record<string, string> = {
    ANTHROPIC_API_KEY: apiKey,
    CLAUDE_CONFIG_DIR: job.sdkConfigDir,
    CLAUDE_AGENT_SDK_CLIENT_APP: 'game-workshop/0.1.0',
    DISABLE_TELEMETRY: '1',
    DISABLE_AUTOUPDATER: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    SystemRoot: process.env.SystemRoot ?? 'C:\\Windows',
    TEMP: process.env.TEMP ?? '',
    TMP: process.env.TMP ?? '',
    USERPROFILE: job.sdkConfigDir,
    HOME: job.sdkConfigDir,
    PATH: process.env.PATH ?? '',
  };
  const q = sdk.query({
    prompt: authoringTask(job),
    options: {
      model: job.model,
      systemPrompt: authoringSystemPrompt(job),
      cwd: job.workspaceDir,
      tools: [],
      mcpServers: { gw: server },
      allowedTools: allowed.map((n) => `mcp__gw__${n}`),
      permissionMode: 'dontAsk',
      settingSources: [],
      persistSession: false,
      maxTurns: job.limits.turns,
      ...(job.limits.budgetUsd ? { maxBudgetUsd: job.limits.budgetUsd } : {}),
      effort: 'high',
      env,
      abortController: abort,
      ...(job.claudeExecutable ? { pathToClaudeCodeExecutable: job.claudeExecutable } : {}),
      stderr: (data: string) => send({ type: 'log', level: 'info', message: `sdk: ${data.slice(0, 500)}` }),
    },
  });
  let lastText = '';
  // Cost accounting. Each SDK assistant message carries one content block; its usage is the
  // message-start snapshot (input and cache counts are final, output is not). So: count input once
  // per API message, estimate output from the block's size, and reconcile with the SDK's own
  // total when the final result arrives.
  const seen = new Set<string>();
  let costReported = 0;
  let outReported = 0;
  let closeTimer: NodeJS.Timeout | null = null;
  try {
    for await (const m of q) {
      if (m.type === 'assistant') {
        if (m.error) send({ type: 'log', level: 'warn', message: `agent error: ${m.error}` });
        for (const b of m.message.content) if (b.type === 'text' && b.text.trim()) lastText = b.text.trim();
        const u = m.message.usage;
        let inTok = 0;
        let cost = 0;
        if (u && !seen.has(m.message.id)) {
          seen.add(m.message.id);
          const read = u.cache_read_input_tokens ?? 0;
          const write = u.cache_creation_input_tokens ?? 0;
          inTok = (u.input_tokens ?? 0) + read + write;
          cost += estimateUsd(job.model, u.input_tokens ?? 0, 0, { read, write });
        }
        const outTok = Math.ceil(JSON.stringify(m.message.content).length / 3.5);
        cost += estimateUsd(job.model, 0, outTok);
        costReported += cost;
        outReported += outTok;
        send({ type: 'usage', provider: 'anthropic', model: job.model, inputTokens: inTok, outputTokens: outTok, costUsd: cost });
      } else if (m.type === 'result') {
        const total = m.total_cost_usd ?? 0;
        if (total > 0) {
          const realOut = Object.values(m.modelUsage ?? {}).reduce((s, x) => s + (x.outputTokens ?? 0), 0);
          send({ type: 'usage', provider: 'anthropic', model: job.model, inputTokens: 0, outputTokens: realOut ? realOut - outReported : 0, costUsd: total - costReported });
          costReported = total;
        }
        if (m.subtype !== 'success') {
          if (tools.finished) break;
          if (m.subtype === 'error_max_budget_usd') throw Object.assign(new Error("The build reached this month's spending limit"), { recoverable: false });
          throw Object.assign(new Error(m.subtype === 'error_max_turns' ? 'The builder used up its turn limit' : `The builder stopped (${m.subtype})`), { recoverable: m.subtype !== 'error_max_turns' });
        }
        break;
      }
      if (tools.finished && !closeTimer) {
        // The host takes over now. Give the agent a few seconds to close so the SDK reports the
        // job's final cost, then stop it.
        closeTimer = setTimeout(() => abort.abort(), 20_000);
      }
    }
  } catch (e) {
    if (!tools.finished) throw e;
  } finally {
    if (closeTimer) clearTimeout(closeTimer);
  }
  if (!tools.finished) throw Object.assign(new Error(`The builder stopped before finishing. ${lastText.slice(0, 300)}`), { recoverable: true });
  return tools.finished;
}
