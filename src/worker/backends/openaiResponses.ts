// OpenAI authoring through the Responses API using the same validated tool set and contracts.
// store:false keeps the conversation out of OpenAI's stored responses; reasoning items are
// carried forward encrypted.
import OpenAI from 'openai';
import { z } from 'zod';
import type { WorkerJob, WorkerToHost } from '../../shared/workerProtocol';
import { TOOL_SPECS, type ToolBox } from '../tools';
import { authoringSystemPrompt, authoringTask } from '../authoringPrompt';

export async function runOpenAI(job: WorkerJob, tools: ToolBox, apiKey: string, send: (m: WorkerToHost) => void, abort: AbortController, safetyIdentifier: string): Promise<{ summary: string; rationale: string }> {
  const client = new OpenAI({ apiKey, maxRetries: 3, timeout: 10 * 60_000 });
  const fnTools: OpenAI.Responses.FunctionTool[] = tools.names().map((name) => ({
    type: 'function', name, description: TOOL_SPECS[name].description, strict: false,
    parameters: z.toJSONSchema(z.object(TOOL_SPECS[name].shape as Record<string, z.ZodTypeAny>)) as Record<string, unknown>,
  }));
  const input: OpenAI.Responses.ResponseInput = [{ role: 'user', content: authoringTask(job) }];
  for (let turn = 0; turn < job.limits.turns; turn++) {
    const res = await client.responses.create({
      model: job.model, instructions: authoringSystemPrompt(job), input, tools: fnTools, store: false,
      include: ['reasoning.encrypted_content'], safety_identifier: safetyIdentifier, parallel_tool_calls: false,
    }, { signal: abort.signal });
    send({ type: 'usage', provider: 'openai', model: job.model, inputTokens: res.usage?.input_tokens ?? 0, outputTokens: res.usage?.output_tokens ?? 0 });
    input.push(...(res.output as OpenAI.Responses.ResponseInputItem[]));
    const calls = res.output.filter((o): o is OpenAI.Responses.ResponseFunctionToolCall => o.type === 'function_call');
    if (!calls.length) {
      if (tools.finished) break;
      input.push({ role: 'user', content: 'Continue: build_game, test_game, fix any failures, then call finish.' });
      continue;
    }
    for (const c of calls) {
      let args: Record<string, unknown> = {};
      try { args = JSON.parse(c.arguments || '{}'); } catch { /* reported below */ }
      const r = await tools.call(c.name, args);
      input.push({ type: 'function_call_output', call_id: c.call_id, output: r.isError ? `ERROR: ${r.text}` : r.text });
    }
    if (tools.finished) break;
  }
  if (!tools.finished) throw Object.assign(new Error('The builder used up its turn limit'), { recoverable: false });
  return tools.finished;
}
