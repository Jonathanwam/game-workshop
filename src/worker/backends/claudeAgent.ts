// Claude authoring through the Claude Agent SDK with an explicit, in-process tool set. All
// built-in tools (Bash, file tools, web) are disabled; the agent can only call the Game Workshop
// tools, which run in this worker process with path checks. The SDK subprocess receives the API
// key in its own environment only; build tools (esbuild, Blender) never see it. User and project
// Claude Code settings are not loaded, and the SDK config directory is app-private.
import { z } from 'zod';
import type { WorkerJob, WorkerToHost } from '../../shared/workerProtocol';
import { TOOL_SPECS, type ToolBox } from '../tools';
import { authoringSystemPrompt, authoringTask } from '../authoringPrompt';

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
      effort: 'high',
      env,
      abortController: abort,
      ...(job.claudeExecutable ? { pathToClaudeCodeExecutable: job.claudeExecutable } : {}),
      stderr: (data: string) => send({ type: 'log', level: 'info', message: `sdk: ${data.slice(0, 500)}` }),
    },
  });
  let lastText = '';
  let costReported = 0;
  for await (const m of q) {
    if (m.type === 'assistant') {
      if (m.error) send({ type: 'log', level: 'warn', message: `agent error: ${m.error}` });
      for (const b of m.message.content) if (b.type === 'text' && b.text.trim()) lastText = b.text.trim();
      const u = m.message.usage;
      if (u) send({ type: 'usage', provider: 'anthropic', model: job.model, inputTokens: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), outputTokens: u.output_tokens ?? 0, costUsd: 0 });
    } else if (m.type === 'result') {
      // Report the SDK's own cost estimate once, as the authoritative estimate for this job.
      const total = m.total_cost_usd ?? 0;
      if (total > costReported) { send({ type: 'usage', provider: 'anthropic', model: job.model, inputTokens: 0, outputTokens: 0, costUsd: total - costReported }); costReported = total; }
      if (m.subtype !== 'success') {
        if (tools.finished) break;
        throw Object.assign(new Error(m.subtype === 'error_max_turns' ? 'The builder used up its turn limit' : `The builder stopped (${m.subtype})`), { recoverable: m.subtype !== 'error_max_turns' });
      }
      break;
    }
    if (tools.finished) {
      // The host takes over; no need to wait for the agent's closing remarks.
      abort.abort();
      break;
    }
  }
  if (!tools.finished) throw Object.assign(new Error(`The builder stopped before finishing. ${lastText.slice(0, 300)}`), { recoverable: true });
  return tools.finished;
}
