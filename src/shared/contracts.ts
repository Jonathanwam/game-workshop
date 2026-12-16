// Shared, versioned contracts between the desktop host, the workshop UI, the build worker, the
// providers, and generated games. Every payload that crosses a trust boundary is parsed with
// these schemas before use.
import { z } from 'zod';

export const GAME_PROTOCOL_VERSION = 1;
export const TURN_CONTRACT_VERSION = 1;

// ---------------------------------------------------------------------------------------------
// Conversation turn (dialogue model -> host). The dialogue model never gets build tools; it can
// only propose one of these typed turns. The host validates and applies it.
// ---------------------------------------------------------------------------------------------

export const PictureChoice = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,32}$/),
  label: z.string().min(1).max(24),
  // A picture made of 1-3 emoji glyphs, rendered large on a coloured card. Validated by the host.
  picture: z.string().min(1).max(16),
  color: z.enum(['sky', 'sun', 'grass', 'berry', 'night', 'sand', 'sea', 'fire']).optional(),
});
export type PictureChoice = z.infer<typeof PictureChoice>;

export const DesignFact = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_.-]{0,40}$/),
  value: z.string().min(1).max(160),
  source: z.enum(['child', 'delegated', 'helper']).default('child'),
});
export type DesignFact = z.infer<typeof DesignFact>;

export const GameBrief = z.object({
  title: z.string().min(1).max(48),
  pitch: z.string().min(1).max(400),
  player: z.string().min(1).max(160),
  goal: z.string().min(1).max(200),
  setting: z.string().min(1).max(200),
  levels: z.array(z.object({ id: z.string().regex(/^[a-z0-9-]{1,24}$/), name: z.string().max(40), description: z.string().max(240), unlock: z.string().max(120).optional() })).min(1).max(6),
  characters: z.array(z.object({ name: z.string().max(40), role: z.string().max(160) })).max(12).default([]),
  tone: z.string().max(160).default('silly and bright'),
  controls: z.string().max(160).default('arrow keys or WASD to move, space to jump'),
  funFactor: z.string().max(200).default(''),
  extras: z.array(z.string().max(160)).max(12).default([]),
});
export type GameBrief = z.infer<typeof GameBrief>;

export const RevisionRequest = z.object({
  change: z.string().min(1).max(400),
  baseVersionId: z.string().min(1),
  // Grounding from an in-game snapshot, when the request came from play.
  snapshotId: z.string().optional(),
  targetObjectId: z.string().max(64).optional(),
  targetLabel: z.string().max(60).optional(),
  // A checkable expectation the host can verify, e.g. the player can now pass the crate.
  expectation: z.object({ kind: z.literal('canPass'), objectId: z.string().max(64) }).optional(),
});
export type RevisionRequest = z.infer<typeof RevisionRequest>;

export const TurnAction = z.enum(['ask', 'reply', 'proposeBuild', 'proposeRevision', 'offerPlay', 'resumePlay']);
export type TurnAction = z.infer<typeof TurnAction>;

// Game Designer mode: two or three real games shown with a picture, to compare ideas or art styles.
export const InspirationCard = z.object({ game: z.string().min(1).max(60), caption: z.string().min(1).max(140), style: z.string().max(40).optional() });
export type InspirationCard = z.infer<typeof InspirationCard>;
export const Inspiration = z.object({ kind: z.enum(['compare', 'styles']), title: z.string().min(1).max(40), cards: z.array(InspirationCard).min(2).max(3) });
export type Inspiration = z.infer<typeof Inspiration>;

export const ConversationTurn = z.object({
  action: TurnAction,
  // Short, natural to hear. One concrete question at most.
  spokenText: z.string().min(1).max(320),
  headline: z.string().max(32).optional(),
  choices: z.array(PictureChoice).max(3).optional(),
  designFacts: z.array(DesignFact).max(8).optional(),
  brief: GameBrief.optional(),
  revision: z.object({ change: z.string().min(1).max(400), targetObjectId: z.string().max(64).optional(), expectCanPass: z.boolean().optional() }).optional(),
  highlightObjectId: z.string().max(64).optional(),
  inspiration: Inspiration.optional(),
});
export type ConversationTurn = z.infer<typeof ConversationTurn>;

// ---------------------------------------------------------------------------------------------
// Gameplay context snapshot (game adapter -> host). Bounded and immutable once captured.
// ---------------------------------------------------------------------------------------------

export const MAX_CONTEXT_EVENTS = 40;
export const MAX_CONTEXT_SECONDS = 15;

export const SceneObject = z.object({
  id: z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/),
  label: z.string().min(1).max(40),
  kind: z.string().max(24).default('thing'),
  position: z.tuple([z.number(), z.number(), z.number()]),
  radius: z.number().min(0).max(100).default(0.5),
  height: z.number().min(0).max(100).optional(),
  blocking: z.boolean().default(false),
  interactable: z.boolean().default(false),
});
export type SceneObject = z.infer<typeof SceneObject>;

export const GameEvent = z.object({
  t: z.number(), // ms since level start (game clock)
  type: z.enum(['move', 'jump', 'jump_blocked', 'collide', 'hurt', 'pickup', 'checkpoint', 'level_start', 'level_clear', 'unlock', 'defeat', 'enemy_near', 'win', 'custom']),
  objectId: z.string().max(64).optional(),
  label: z.string().max(60).optional(),
  detail: z.string().max(80).optional(),
});
export type GameEvent = z.infer<typeof GameEvent>;

export const GameState = z.object({
  levelId: z.string().max(32),
  player: z.object({ x: z.number(), y: z.number(), z: z.number(), yaw: z.number(), grounded: z.boolean().optional() }),
  health: z.number().optional(),
  alive: z.boolean().default(true),
  cleared: z.array(z.string().max(32)).max(16).default([]),
  unlocked: z.array(z.string().max(32)).max(16).default([]),
  tick: z.number().int().nonnegative().optional(),
});
export type GameState = z.infer<typeof GameState>;

export const RawContext = z.object({
  state: GameState,
  objects: z.array(SceneObject).max(200),
  events: z.array(GameEvent).max(200),
  checkpoint: z.unknown(),
});

export const RankedObject = SceneObject.extend({
  distance: z.number(),
  inFront: z.boolean(),
  recentInteraction: z.string().max(40).optional(),
  score: z.number(),
});
export type RankedObject = z.infer<typeof RankedObject>;

export const GameplaySnapshot = z.object({
  snapshotId: z.string(),
  projectId: z.string(),
  buildId: z.string(),
  versionNumber: z.number().int(),
  playInstanceId: z.string(),
  levelId: z.string(),
  checkpointRef: z.string(),
  player: z.object({ position: z.tuple([z.number(), z.number(), z.number()]), facingDegrees: z.number() }),
  nearby: z.array(RankedObject).max(8),
  events: z.array(GameEvent).max(MAX_CONTEXT_EVENTS),
  strongMatchId: z.string().optional(),
  capturedAt: z.number(),
});
export type GameplaySnapshot = z.infer<typeof GameplaySnapshot>;

// ---------------------------------------------------------------------------------------------
// Build jobs, events, and results.
// ---------------------------------------------------------------------------------------------

export const JobStage = z.enum(['queued', 'designing', 'making_assets', 'writing_code', 'building', 'checking', 'promoting', 'done', 'failed', 'interrupted', 'blocked']);
export type JobStage = z.infer<typeof JobStage>;

export const JobStatus = z.enum(['queued', 'running', 'verifying', 'succeeded', 'failed', 'interrupted', 'blocked']);
export type JobStatus = z.infer<typeof JobStatus>;

export const PreviewLabel = z.enum(['In-game preview', 'Blender render', 'Concept image']);

export const BuildEvent = z.object({
  jobId: z.string(),
  seq: z.number().int().nonnegative(),
  ts: z.number(),
  stage: JobStage,
  phrase: z.string().max(60),
  previewRef: z.string().optional(),
  previewLabel: PreviewLabel.optional(),
  terminal: z.boolean().default(false),
  speak: z.boolean().default(false),
});
export type BuildEvent = z.infer<typeof BuildEvent>;

export const SmokeEvidence = z.object({
  readyMs: z.number(),
  protocol: z.number().int(),
  levels: z.array(z.string()),
  movement: z.object({ input: z.string(), from: z.array(z.number()), to: z.array(z.number()), distance: z.number() }),
  checkpointRoundTrip: z.boolean(),
  probes: z.array(z.object({ name: z.string(), ok: z.boolean(), detail: z.string().max(300) })),
  expectations: z.array(z.object({ kind: z.string(), objectId: z.string(), ok: z.boolean(), detail: z.string().max(300) })),
  renderedPixels: z.object({ distinctColors: z.number(), nonBlank: z.boolean() }),
  consoleErrors: z.array(z.string().max(300)).max(20),
  missingAssets: z.array(z.string().max(200)).max(20),
  contentCheck: z.object({ ok: z.boolean(), findings: z.array(z.string()).max(20) }),
});
export type SmokeEvidence = z.infer<typeof SmokeEvidence>;

export const BuildResult = z.object({
  ok: z.boolean(),
  versionId: z.string().optional(),
  artifactDir: z.string().optional(),
  sourceVersion: z.string().optional(),
  smoke: SmokeEvidence.optional(),
  checkpointSchema: z.number().int().optional(),
  checkpointCompatibleWith: z.array(z.number().int()).default([]),
  failure: z.object({ reason: z.string().max(400), childPhrase: z.string().max(120), recoverable: z.boolean() }).optional(),
});
export type BuildResult = z.infer<typeof BuildResult>;

// Stage -> short phrase a 7-year-old can follow. Worker milestones may override with a
// validated phrase of their own ("Adding zombies").
export const STAGE_PHRASES: Record<JobStage, string> = {
  queued: 'Getting ready',
  designing: 'Planning your game',
  making_assets: 'Making the pictures',
  writing_code: 'Putting it together',
  building: 'Building your game',
  checking: 'Testing your game',
  promoting: 'Almost ready',
  done: 'Ready to play!',
  failed: 'That one did not work',
  interrupted: 'The building stopped',
  blocked: 'Waiting for a grown-up',
};

// ---------------------------------------------------------------------------------------------
// Game adapter protocol (game <-> host), carried over the minimal sandboxed preload bridge.
// ---------------------------------------------------------------------------------------------

export const GameToHost = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('hello'), protocol: z.number().int(), instanceToken: z.string().max(64) }),
  z.object({
    kind: z.literal('ready'),
    instanceToken: z.string().max(64),
    protocol: z.number().int(),
    levels: z.array(z.object({ id: z.string().max(32), name: z.string().max(40) })).min(1).max(12),
    checkpointSchema: z.number().int().nonnegative(),
    probes: z.array(z.string().max(40)).max(16).default([]),
  }),
  z.object({ kind: z.literal('event'), instanceToken: z.string().max(64), event: GameEvent }),
  z.object({ kind: z.literal('fatal'), instanceToken: z.string().max(64), message: z.string().max(400) }),
  z.object({ kind: z.literal('response'), instanceToken: z.string().max(64), reqId: z.number().int(), ok: z.boolean(), result: z.unknown().optional(), error: z.string().max(400).optional() }),
  z.object({ kind: z.literal('picked'), instanceToken: z.string().max(64), objectId: z.string().max(64).nullable() }),
]);
export type GameToHost = z.infer<typeof GameToHost>;

export type HostRequestMethod =
  | 'pause' | 'resume' | 'getState' | 'captureContext' | 'highlight' | 'exportCheckpoint' | 'restoreCheckpoint'
  | 'simulate' | 'teleport' | 'runProbe' | 'loadLevel' | 'setPickMode';

export interface HostToGame {
  kind: 'request';
  reqId: number;
  method: HostRequestMethod;
  params?: unknown;
}

export const SimInput = z.object({
  left: z.boolean().optional(), right: z.boolean().optional(), up: z.boolean().optional(), down: z.boolean().optional(),
  jump: z.boolean().optional(), action: z.boolean().optional(),
});
export type SimInput = z.infer<typeof SimInput>;

// ---------------------------------------------------------------------------------------------
// Provider + settings.
// ---------------------------------------------------------------------------------------------

export const ProviderId = z.enum(['fake', 'anthropic', 'openai']);
export type ProviderId = z.infer<typeof ProviderId>;

export type ConversationMode = 'basic' | 'planner' | 'designer';

export const DEFAULT_CLAUDE_MODEL = 'claude-opus-5-5';
export const DEFAULT_OPENAI_MODEL = 'gpt-5.5';

export const ParentSettings = z.object({
  provider: ProviderId.default('fake'),
  // basic: quick picture questions. planner: a game-design coach that asks thinking questions.
  // designer: voice-only design interview for older kids (about 9 to 12), no picture choices.
  conversationMode: z.enum(['basic', 'planner', 'designer']).default('basic'),
  anthropicModel: z.string().max(80).default(DEFAULT_CLAUDE_MODEL),
  openaiModel: z.string().max(80).default(DEFAULT_OPENAI_MODEL),
  openaiChildUseApproved: z.boolean().default(false),
  sttEngine: z.enum(['whisper', 'windows']).default('whisper'),
  whisperModel: z.enum(['base.en', 'small.en']).default('base.en'),
  whisperDir: z.string().max(400).default(''),
  ttsEngine: z.enum(['kokoro', 'windows']).default('kokoro'),
  kokoroVoice: z.number().int().min(0).max(10).default(1),
  kokoroSpeed: z.number().min(0.7).max(1.3).default(0.95),
  ttsVoice: z.string().max(120).default(''),
  ttsRate: z.number().int().min(-5).max(5).default(0),
  typedInputAllowed: z.boolean().default(false),
  enabledTools: z.object({ threejs: z.literal(true).default(true), blender: z.boolean().default(false) }).default({ threejs: true, blender: false }),
  blenderPath: z.string().max(400).default(''),
  limits: z.object({
    buildMinutes: z.number().int().min(2).max(120).default(25),
    buildTurns: z.number().int().min(5).max(400).default(120),
    dailyRequests: z.number().int().min(5).max(5000).default(400),
    monthlySpendUsd: z.number().min(0).max(2000).default(60),
    dailyPlayMinutes: z.number().int().min(0).max(600).default(0), // 0 = no limit
  }).default({ buildMinutes: 25, buildTurns: 120, dailyRequests: 400, monthlySpendUsd: 60, dailyPlayMinutes: 0 }),
  globalInstructions: z.string().max(8000).default(''),
  closeToTaskbar: z.boolean().default(true),
  // Game Designer mode: show pictures of real games (from Wikipedia) on inspiration cards.
  inspirationImages: z.boolean().default(true),
});
export type ParentSettings = z.infer<typeof ParentSettings>;

export const ImportedSkill = z.object({ id: z.string(), name: z.string().max(80), fileName: z.string().max(200), text: z.string().max(40000), enabled: z.boolean(), scope: z.enum(['global', 'project']), projectId: z.string().optional() });
export const PlayStats = z.object({
  versionNumber: z.number().int(),
  seconds: z.number().nonnegative(),
  levelsPlayed: z.array(z.string().max(32)).max(12),
  levelsCleared: z.array(z.string().max(32)).max(12),
  hurt: z.number().int().nonnegative(),
  defeats: z.number().int().nonnegative(),
  pickups: z.number().int().nonnegative(),
  jumpsBlocked: z.array(z.string().max(60)).max(8),
});
export type PlayStats = z.infer<typeof PlayStats>;

export type ImportedSkill = z.infer<typeof ImportedSkill>;

// Kokoro v0.19 speaker ids (sherpa-onnx kokoro-en-v0_19).
export const KOKORO_VOICES = ['Mixed', 'Bella', 'Nicole', 'Sarah', 'Sky', 'Adam', 'Michael', 'Emma (British)', 'Isabella (British)', 'George (British)', 'Lewis (British)'];
