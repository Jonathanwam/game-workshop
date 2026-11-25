// Estimated prices per million tokens, used only for the app's own labelled usage estimates.
// Billing configuration and the authoritative numbers stay with each provider's console.
const TABLE: Record<string, { input: number; output: number }> = {
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-opus-5': { input: 5, output: 25 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-fable-5-2': { input: 8, output: 40 },
};

export function estimateUsd(model: string, inputTokens: number, outputTokens: number): number {
  const p = TABLE[model] ?? (model.startsWith('claude') ? { input: 5, output: 25 } : { input: 2.5, output: 15 });
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000;
}

export function priceKnown(model: string): boolean { return model in TABLE; }
