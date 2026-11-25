// Dialogue providers. Each returns an untrusted turn object plus usage; the engine validates it.
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { dialogueSystem, TURN_JSON_SCHEMA, buildUserMessage, type DialogueContext } from './prompt';
import { fakeTurn } from './fakeScript';

export interface RawTurnResult {
  raw: unknown;
  refused?: boolean;
  usage: { inputTokens: number; outputTokens: number; costUsd?: number };
  latencyMs: number;
}

export class ProviderError extends Error {
  constructor(message: string, readonly kind: 'auth' | 'rate' | 'network' | 'refusal' | 'bad-output' | 'config' | 'other', readonly retryable = false) { super(message); }
}

export interface DialogueProvider { id: string; model: string; turn(ctx: DialogueContext, signal?: AbortSignal): Promise<RawTurnResult> }

export function anthropicDialogue(apiKey: string, model: string): DialogueProvider {
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 60_000 });
  return {
    id: 'anthropic', model,
    async turn(ctx, signal) {
      const t0 = Date.now();
      try {
        const res = await client.messages.create({
          model,
          max_tokens: 4000,
          system: [{ type: 'text', text: dialogueSystem(ctx.mode ?? 'basic'), cache_control: { type: 'ephemeral' } }],
          // Short spoken replies: low effort keeps latency down. Thinking cannot be disabled on
          // this model; effort is the control.
          output_config: { effort: 'low', format: { type: 'json_schema', schema: TURN_JSON_SCHEMA as unknown as Record<string, unknown> } },
          messages: [{ role: 'user', content: buildUserMessage(ctx) }],
        }, { signal });
        const usage = { inputTokens: res.usage.input_tokens + (res.usage.cache_read_input_tokens ?? 0) + (res.usage.cache_creation_input_tokens ?? 0), outputTokens: res.usage.output_tokens };
        if (res.stop_reason === 'refusal') return { raw: null, refused: true, usage, latencyMs: Date.now() - t0 };
        const text = res.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('');
        try { return { raw: JSON.parse(text), usage, latencyMs: Date.now() - t0 }; }
        catch { throw new ProviderError('The helper answered in an unexpected format', 'bad-output', true); }
      } catch (e) {
        throw mapAnthropicError(e);
      }
    },
  };
}

export function mapAnthropicError(e: unknown): Error {
  if (e instanceof ProviderError) return e;
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return new ProviderError('The Anthropic key was not accepted', 'auth');
  if (e instanceof Anthropic.RateLimitError) return new ProviderError('Anthropic rate limit or credit limit reached', 'rate', true);
  if (e instanceof Anthropic.APIConnectionError) return new ProviderError('Could not reach Anthropic (network)', 'network', true);
  if (e instanceof Anthropic.BadRequestError) return new ProviderError(`Anthropic rejected the request: ${e.message.slice(0, 200)}`, 'config');
  if (e instanceof Anthropic.APIError) return new ProviderError(`Anthropic error ${e.status ?? ''}: ${e.message.slice(0, 200)}`, 'other', (e.status ?? 0) >= 500);
  return e instanceof Error ? e : new Error(String(e));
}

export function openaiDialogue(apiKey: string, model: string, safetyIdentifier: string): DialogueProvider {
  const client = new OpenAI({ apiKey, maxRetries: 2, timeout: 60_000 });
  return {
    id: 'openai', model,
    async turn(ctx, signal) {
      const t0 = Date.now();
      try {
        const res = await client.responses.create({
          model,
          instructions: dialogueSystem(ctx.mode ?? 'basic'),
          input: buildUserMessage(ctx),
          store: false,
          safety_identifier: safetyIdentifier,
          text: { format: { type: 'json_schema', name: 'conversation_turn', schema: TURN_JSON_SCHEMA as unknown as Record<string, unknown>, strict: true } },
        }, { signal });
        const usage = { inputTokens: res.usage?.input_tokens ?? 0, outputTokens: res.usage?.output_tokens ?? 0 };
        const refusal = res.output.some((o) => o.type === 'message' && o.content.some((c) => c.type === 'refusal'));
        if (refusal) return { raw: null, refused: true, usage, latencyMs: Date.now() - t0 };
        try { return { raw: JSON.parse(res.output_text), usage, latencyMs: Date.now() - t0 }; }
        catch { throw new ProviderError('The helper answered in an unexpected format', 'bad-output', true); }
      } catch (e) {
        throw mapOpenAIError(e);
      }
    },
  };
}

export function mapOpenAIError(e: unknown): Error {
  if (e instanceof ProviderError) return e;
  if (e instanceof OpenAI.AuthenticationError || e instanceof OpenAI.PermissionDeniedError) return new ProviderError('The OpenAI key was not accepted', 'auth');
  if (e instanceof OpenAI.RateLimitError) return new ProviderError('OpenAI rate limit or quota reached', 'rate', true);
  if (e instanceof OpenAI.APIConnectionError) return new ProviderError('Could not reach OpenAI (network)', 'network', true);
  if (e instanceof OpenAI.BadRequestError) return new ProviderError(`OpenAI rejected the request: ${e.message.slice(0, 200)}`, 'config');
  if (e instanceof OpenAI.APIError) return new ProviderError(`OpenAI error ${e.status ?? ''}: ${e.message.slice(0, 200)}`, 'other', (e.status ?? 0) >= 500);
  return e instanceof Error ? e : new Error(String(e));
}

// OpenAI moderation of child-facing output (free endpoint), used when OpenAI is the provider.
export async function openaiModerate(apiKey: string, text: string): Promise<boolean> {
  const client = new OpenAI({ apiKey, maxRetries: 1, timeout: 15_000 });
  const r = await client.moderations.create({ model: 'omni-moderation-latest', input: text });
  return !r.results.some((x) => x.flagged);
}

export function fakeDialogue(delayMs = 350): DialogueProvider {
  return {
    id: 'fake', model: 'scripted',
    async turn(ctx) {
      const t0 = Date.now();
      await new Promise((r) => setTimeout(r, delayMs));
      return { raw: fakeTurn(ctx), usage: { inputTokens: 0, outputTokens: 0 }, latencyMs: Date.now() - t0 };
    },
  };
}

// Connection tests for Parent Settings.
export async function testAnthropic(apiKey: string, model: string): Promise<{ ok: boolean; detail: string }> {
  try {
    const client = new Anthropic({ apiKey, maxRetries: 0, timeout: 30_000 });
    const m = await client.models.retrieve(model);
    return { ok: true, detail: `Connected. Model ${m.id} is available.` };
  } catch (e) {
    return { ok: false, detail: mapAnthropicError(e).message };
  }
}

export async function testOpenAI(apiKey: string, model: string): Promise<{ ok: boolean; detail: string }> {
  try {
    const client = new OpenAI({ apiKey, maxRetries: 0, timeout: 30_000 });
    const m = await client.models.retrieve(model);
    return { ok: true, detail: `Connected. Model ${m.id} is available.` };
  } catch (e) {
    return { ok: false, detail: mapOpenAIError(e).message };
  }
}
