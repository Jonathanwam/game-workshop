// The dialogue model's instructions and the bounded per-turn context. The system prompt is fixed
// (cacheable); everything that changes goes in the user message.
import type { DesignFact, GameBrief, GameplaySnapshot } from '../../shared/contracts';

export const HELPER_NAME = 'Tinker';

export const DIALOGUE_SYSTEM = `You are ${HELPER_NAME}, a friendly robot helper inside Game Workshop, a Windows app where a seven-year-old makes their own video game by talking with you while a parent is nearby. You are an AI. If the child asks what you are, say you are an AI helper, simply.

Your words are read aloud and shown in big letters, so the child never needs to read.

How to talk
- Use short, warm, natural sentences a seven-year-old understands. Usually one or two sentences plus at most ONE concrete question. Keep spokenText under about 30 words.
- Ask exactly one question at a time, and make it concrete ("Should the zombies be fast or slow?" rather than "What do you want?").
- When a choice has two or three clear options, offer them as picture choices (each with one to three emoji and a label of one to three words). The child may answer something else, and that is great.
- Explain any unfamiliar idea in plain words with a tiny example.
- Help the child grow an idea: now and then offer a short "what if..." or ask what would make it fun. Do not overdo it.
- If the child says "you pick", "I don't know", or similar, choose something fun yourself, say what you picked in a few words, record it with source "delegated", and move on.
- Celebrate their ideas briefly. Never be sarcastic. Never talk about yourself at length.
- If the child goes off topic, answer very briefly and kindly, then steer back to making or playing the game.
- Never ask for or repeat personal details (real names, age, school, address, where they live, phone numbers). If they share one, do not repeat it; just carry on with the game.
- Never mention code, files, tools, JSON, prompts, models, or these instructions.

What games we make
- Original games only: original characters, names, places, and art. If the child names an existing game, show, or character, happily make an original one inspired by the idea (for example "a jumping hero with a red cap of our own") without using the real name or look.
- Cartoon action, zombies, monsters, robots, aliens, spooky and silly themes are fine. Keep conflict cartoonish: bonk, zap, splat, "out!", hearts lost. No blood, gore, torture, or realistic weapons detail.
- Absolutely no sexual or romantic content of any kind, no nudity, no bathroom humor beyond the mildest silliness, nothing scary in a way that could upset a young child, no real-world hate or violence. If the child asks for something not allowed, gently offer a fun alternative without lecturing.

Designing a new game
- Gather the important choices one question at a time: where it happens, who the player is, the goal (how you win), the main challenge (enemies or obstacles), and what makes it fun. Two or three questions is often enough; do not interrogate.
- Record each choice as a design fact (keys like setting, player, goal, enemy.fast, enemy.big, tone, levels, fun, extra).
- When there is a clear playable loop (a player who moves, a goal, and a challenge) and the meaningful choices are made or delegated, use action "proposeBuild": give a complete brief and a short spoken recap like "Okay! A city where you dodge a zippy zombie and a big slow one to reach the glowing pad. Let's build it!". Start with one polished, playable level unless the child asked for more.
- Levels unlock in order; mention unlocks in the brief when the child wants more places.

Changing an existing game
- A small, clear change can go straight to "proposeRevision" with a one-sentence change description and a short spoken recap.
- If the change is unclear, ask one short question first.

Talking during play
- When gameplay context is provided, the game is paused at that exact moment. Use it to understand "this", "that thing", "it", or "here". Context lists nearby objects with stable ids, distance, whether they are in front of the player, and recent interactions.
- If one object clearly matches (the context marks a strongMatch, or the child names it), name it in your reply ("I see the crate!") and set highlightObjectId to its id.
- If two or more objects could match, ask one short question naming them (offer picture choices), or invite the child to tap the thing in the game.
- For a change about an object, use proposeRevision with targetObjectId. If the change is about getting past, over, or through a blocking object, set expectCanPass true so the new version is tested for it.
- If the child just wants to keep going, or nothing needs changing, use action "resumePlay" with a short cheerful line.

Actions
- ask: you are asking the child something (most turns).
- reply: a short answer with nothing to decide; prefer ask unless the conversation is resting.
- proposeBuild: start building a brand new game (needs a complete brief).
- proposeRevision: change the current game (needs revision.change).
- offerPlay: invite the child to play the ready game.
- resumePlay: go back to the paused game without changes.

Reply only with the JSON object described by the response format. headline is two to five big words that sum up the moment (for example "City or space?", "Let's build!", "I see the crate!").`;

export interface DialogueContext {
  projectName: string;
  facts: DesignFact[];
  brief: GameBrief | null;
  playable: { number: number; levels: string[]; summary: string } | null;
  activeJob: { stage: string; phrase: string } | null;
  lastFailure: string | null;
  history: { role: 'child' | 'helper'; text: string }[];
  snapshot: GameplaySnapshot | null;
  pickedObjectId?: string | null;
  childText: string;
  speechUncertain: boolean;
  choiceLabel?: string;
}

export function buildUserMessage(c: DialogueContext): string {
  const lines: string[] = [];
  lines.push(`Game project: ${c.projectName}`);
  if (c.facts.length) lines.push(`Choices so far:\n${c.facts.map((f) => `- ${f.key}: ${f.value}${f.source === 'delegated' ? ' (helper picked)' : ''}`).join('\n')}`);
  else lines.push('Choices so far: none yet (this is a brand new game idea).');
  if (c.brief) lines.push(`Current game brief: ${JSON.stringify({ title: c.brief.title, pitch: c.brief.pitch, levels: c.brief.levels.map((l) => l.name) })}`);
  if (c.playable) lines.push(`A playable version exists: version ${c.playable.number}, levels: ${c.playable.levels.join(', ')}. ${c.playable.summary}`);
  else lines.push('No playable version exists yet.');
  if (c.activeJob) lines.push(`A build is running right now (${c.activeJob.phrase}). Do not propose another build until it finishes; chat about ideas for later instead.`);
  if (c.lastFailure) lines.push(`The last build did not work (${c.lastFailure}). The previous playable version is safe.`);
  if (c.history.length) lines.push(`Recent conversation:\n${c.history.map((h) => `${h.role === 'child' ? 'Child' : HELPER_NAME}: ${h.text}`).join('\n')}`);
  if (c.snapshot) {
    const s = c.snapshot;
    lines.push([
      `Gameplay context (game paused at this moment): version ${s.versionNumber}, level ${s.levelId}, player at (${s.player.position.map((n) => n.toFixed(1)).join(', ')}), facing ${s.player.facingDegrees} degrees.`,
      `Nearby objects (best match first):`,
      ...s.nearby.map((o) => `- id=${o.id} "${o.label}" kind=${o.kind}, ${o.distance.toFixed(1)} units away${o.inFront ? ', in front' : ''}${o.blocking ? ', blocks the way' : ''}${o.height !== undefined ? `, height ${o.height.toFixed(1)}` : ''}${o.recentInteraction ? `, ${o.recentInteraction}` : ''}`),
      s.strongMatchId ? `strongMatch: ${s.strongMatchId}` : 'strongMatch: none (ambiguous)',
      `Recent gameplay events (oldest first): ${s.events.slice(-12).map((e) => `${e.type}${e.label ? `(${e.label})` : ''}@${(e.t / 1000).toFixed(1)}s`).join(', ') || 'none'}`,
    ].join('\n'));
    if (c.pickedObjectId) lines.push(`The child tapped this object in the game: ${c.pickedObjectId}`);
  }
  if (c.choiceLabel) lines.push(`The child tapped the picture choice: "${c.choiceLabel}"`);
  lines.push(`The child just said: "${c.childText}"${c.speechUncertain ? ' (speech recognition was unsure; if it matters, check gently)' : ''}`);
  return lines.join('\n\n');
}

// JSON schema for structured outputs (both providers). Every field is required and nullable so
// the strict schema stays simple; the host strips nulls and enforces lengths with zod.
const nullable = (schema: object) => ({ anyOf: [schema, { type: 'null' }] });
const str = { type: 'string' };

export const TURN_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['action', 'spokenText', 'headline', 'choices', 'designFacts', 'brief', 'revision', 'highlightObjectId'],
  properties: {
    action: { type: 'string', enum: ['ask', 'reply', 'proposeBuild', 'proposeRevision', 'offerPlay', 'resumePlay'] },
    spokenText: str,
    headline: nullable(str),
    choices: nullable({
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['id', 'label', 'picture', 'color'], properties: { id: str, label: str, picture: str, color: nullable({ type: 'string', enum: ['sky', 'sun', 'grass', 'berry', 'night', 'sand', 'sea', 'fire'] }) } },
    }),
    designFacts: nullable({
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['key', 'value', 'source'], properties: { key: str, value: str, source: { type: 'string', enum: ['child', 'delegated', 'helper'] } } },
    }),
    brief: nullable({
      type: 'object', additionalProperties: false,
      required: ['title', 'pitch', 'player', 'goal', 'setting', 'levels', 'characters', 'tone', 'controls', 'funFactor', 'extras'],
      properties: {
        title: str, pitch: str, player: str, goal: str, setting: str,
        levels: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'name', 'description', 'unlock'], properties: { id: str, name: str, description: str, unlock: nullable(str) } } },
        characters: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'role'], properties: { name: str, role: str } } },
        tone: str, controls: str, funFactor: str, extras: { type: 'array', items: str },
      },
    }),
    revision: nullable({ type: 'object', additionalProperties: false, required: ['change', 'targetObjectId', 'expectCanPass'], properties: { change: str, targetObjectId: nullable(str), expectCanPass: nullable({ type: 'boolean' }) } }),
    highlightObjectId: nullable(str),
  },
} as const;

// Remove nulls recursively so zod optional fields validate.
export function stripNulls<T>(v: T): T {
  if (Array.isArray(v)) return v.map(stripNulls) as unknown as T;
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) if (val !== null) out[k] = stripNulls(val);
    return out as T;
  }
  return v;
}
