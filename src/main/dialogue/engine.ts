// The dialogue engine: everything between the child's words and a validated, applied turn.
// Order: dedupe -> empty/uncertain checks -> local safety -> personal-info redaction -> limits ->
// provider call -> schema + length + content validation -> apply (facts, brief, job) -> reply.
import { type ConversationMode, ConversationTurn, Inspiration, GameBrief, type GameplaySnapshot, type PictureChoice, type PlayStats } from '../../shared/contracts';
import { isMatureGame } from '../inspiration';
import { checkChildContent, isEmojiPicture, redactPersonalInfo } from '../../shared/safety';
import { estimateUsd } from '../../shared/pricing';
import { stripNulls, HELPER_NAME, type DialogueContext } from './prompt';
import { ProviderError, type DialogueProvider } from './providers';
import type { Store } from '../store';

export interface ChildInput {
  projectId: string;
  requestId: string; // generated per Send tap; duplicate sends are answered once
  text: string;
  source: 'voice' | 'choice' | 'typed' | 'event';
  choice?: { id: string; label: string };
  afterPlay?: PlayStats; // the child just came back from playing: start a reflection chat
  snapshotId?: string;
  pickedObjectId?: string | null;
  speechUncertain?: boolean;
}

export interface TurnOutcome {
  turnId: string;
  turn: ConversationTurn;
  jobId?: string;
  jobCreated?: boolean;
  highlightObjectId?: string;
  local?: 'empty' | 'blocked' | 'limit' | 'setup' | 'provider-error' | 'refusal' | 'confirm' | 'invalid';
  parentNotice?: string;
}

export interface EngineDeps {
  store: Store;
  provider: () => { provider: DialogueProvider | null; problem?: string };
  limits: () => { ok: boolean; reason?: string };
  moderate?: (text: string) => Promise<boolean>;
  submitBuild: (args: { projectId: string; idempotencyKey: string; kind: 'new' | 'revision'; brief?: GameBrief; revision?: RevisionInput }) => { jobId: string; created: boolean } | { error: string };
  activeJob: (projectId: string) => { stage: string; phrase: string } | null;
  isCurrentPlay: (playInstanceId: string) => boolean;
  mode?: () => ConversationMode;
}

export interface RevisionInput {
  change: string; baseVersionId: string; snapshotId?: string; targetObjectId?: string; targetLabel?: string;
  expectation?: { kind: 'canPass'; objectId: string; levelId?: string; from?: [number, number] };
  checkpointId?: string;
}

const SAFE_REDIRECT: ConversationTurn = { action: 'ask', spokenText: "Let's keep our game fun for everyone. What else should be in your game?", headline: 'Something else?' };

export class DialogueEngine {
  private recent = new Map<string, Promise<TurnOutcome>>();

  constructor(private deps: EngineDeps) {}

  greeting(projectId: string): TurnOutcome {
    const turn: ConversationTurn = this.mode() === 'designer' ? {
      action: 'ask', headline: "You're the designer!",
      spokenText: `Hi! I'm ${HELPER_NAME}. Today you are the game designer, and I will help you plan and build it. What kind of game should we make? Describe it with as much detail as you can.`,
    } : {
      action: 'ask', headline: 'City or space?',
      spokenText: `Hi! I'm ${HELPER_NAME}. Let's make a game together! Where should it happen? A city, or space?`,
      choices: [{ id: 'city', label: 'City', picture: '🏙️', color: 'sky' }, { id: 'space', label: 'Space', picture: '🪐', color: 'night' }],
    };
    const row = this.deps.store.addTurn(projectId, 'helper', turn.spokenText, turn);
    return { turnId: row.id, turn };
  }

  private mode(): ConversationMode { return this.deps.mode?.() ?? 'basic'; }

  handle(input: ChildInput): Promise<TurnOutcome> {
    const key = `${input.projectId}:${input.requestId}`;
    const existing = this.recent.get(key);
    if (existing) return existing; // duplicate Send: same answer, no second job
    // Game Designer mode is voice-only: picture choices never reach the screen, whatever the model sent.
    // Inspiration cards belong to Game Designer mode only.
    const p = this.process(input).then((o) => {
      const designer = this.mode() === 'designer';
      if (designer && o.turn.choices) return { ...o, turn: { ...o.turn, choices: undefined } };
      if (!designer && o.turn.inspiration) return { ...o, turn: { ...o.turn, inspiration: undefined } };
      return o;
    });
    this.recent.set(key, p);
    if (this.recent.size > 200) this.recent.delete(this.recent.keys().next().value!);
    return p;
  }

  private local(projectId: string, turn: ConversationTurn, local: TurnOutcome['local'], parentNotice?: string): TurnOutcome {
    const row = this.deps.store.addTurn(projectId, 'helper', turn.spokenText, { ...turn, local });
    return { turnId: row.id, turn, local, parentNotice };
  }

  private async process(input: ChildInput): Promise<TurnOutcome> {
    const { store } = this.deps;
    const raw = (input.text ?? '').replace(/\[(BLANK_AUDIO|MUSIC|NOISE|INAUDIBLE)[^\]]*\]|\((?:music|noise|silence)\)/gi, '').trim();
    if (!raw && !input.choice && !input.afterPlay) {
      return { turnId: '', turn: { action: 'ask', spokenText: "I didn't hear that. Tap the button and try again!", headline: 'Try again?' }, local: 'empty' };
    }

    // Local child-safety check before anything leaves the PC.
    const safety = checkChildContent(raw);
    if (!safety.ok && safety.findings.some((f) => f.category !== 'profanity')) {
      store.addTurn(input.projectId, 'child', '[message not kept]', { blocked: true });
      return this.local(input.projectId, SAFE_REDIRECT, 'blocked');
    }
    const { text: childText } = redactPersonalInfo(raw);
    store.addTurn(input.projectId, 'child', childText || (input.afterPlay ? '[came back from playing the game]' : ''), { source: input.source, choice: input.choice?.id, snapshotId: input.snapshotId, afterPlay: input.afterPlay });

    // A confirmation of a pending proposal (made when speech was uncertain).
    const pending = input.afterPlay ? undefined : store.getUi<{ turn: ConversationTurn; snapshotId?: string }>(`pending:${input.projectId}`);
    if (pending) {
      store.setUi(`pending:${input.projectId}`, null);
      const yes = input.choice?.id === 'yes' || /\b(yes|yeah|yep|right|correct|uh huh|sure|ok(ay)?)\b/i.test(raw);
      if (yes) return this.apply(input, pending.turn, pending.snapshotId ? this.snapshot(pending.snapshotId) : null, false);
      if (input.choice?.id === 'no' || /\b(no|nope|nah|wrong)\b/i.test(raw)) {
        return this.local(input.projectId, { action: 'ask', spokenText: 'Oops! Tell me again?', headline: 'Tell me again' }, 'confirm');
      }
    }

    const lim = this.deps.limits();
    if (!lim.ok) {
      return this.local(input.projectId, { action: 'reply', spokenText: 'I need a grown-up to help me keep going. Let\'s play your game for now!', headline: 'Grown-up time' }, 'limit', lim.reason);
    }
    const { provider, problem } = this.deps.provider();
    if (!provider) {
      return this.local(input.projectId, { action: 'reply', spokenText: 'I need a grown-up to finish setting me up first.', headline: 'Grown-up help' }, 'setup', problem);
    }

    const snapshot = input.snapshotId ? this.snapshot(input.snapshotId) : null;
    const playable = store.playableVersion(input.projectId);
    const lastJob = store.latestJob(input.projectId);
    const project = store.project(input.projectId)!;
    const ctx: DialogueContext = {
      mode: this.mode(),
      afterPlay: input.afterPlay ?? null,
      projectName: project.name,
      facts: store.facts(input.projectId),
      brief: store.brief(input.projectId),
      playable: playable ? { number: playable.number, levels: JSON.parse(playable.levels), summary: playable.summary } : null,
      activeJob: this.deps.activeJob(input.projectId),
      lastFailure: lastJob && lastJob.status === 'failed' ? (lastJob.error ?? 'unknown').slice(0, 120) : null,
      history: store.recentTurns(input.projectId, this.mode() === 'designer' ? 24 : 14).filter((t) => t.role !== 'system').slice(0, -1).map((t) => ({ role: t.role as 'child' | 'helper', text: t.text })),
      snapshot,
      pickedObjectId: input.pickedObjectId ?? null,
      childText: childText || input.choice?.label || '',
      speechUncertain: !!input.speechUncertain,
      choiceLabel: input.choice?.label,
    };

    let result;
    let attempt = 0;
    for (;;) {
      try {
        result = await provider.turn(ctx);
        break;
      } catch (e) {
        const pe = e instanceof ProviderError ? e : null;
        if (pe?.retryable && attempt < 1) { attempt++; continue; }
        store.diag('warn', 'dialogue', `Provider error: ${(e as Error).message}`);
        const offline = pe?.kind === 'network';
        const auth = pe?.kind === 'auth' || pe?.kind === 'config';
        return this.local(input.projectId, {
          action: 'reply', headline: offline ? 'No connection' : 'Hmm!',
          spokenText: offline ? "I can't reach my helper brain right now. Let's try again in a moment!" : auth ? 'I need a grown-up to check my settings.' : 'Oops, my thinking got tangled. Can you say that again?',
        }, 'provider-error', (e as Error).message);
      }
    }
    if (provider.id !== 'fake') {
      store.recordUsage({ provider: provider.id, model: provider.model, purpose: 'dialogue', inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens, estUsd: result.usage.costUsd ?? estimateUsd(provider.model, result.usage.inputTokens, result.usage.outputTokens), projectId: input.projectId });
    }
    if (result.refused) return this.local(input.projectId, SAFE_REDIRECT, 'refusal');

    const turn = normalizeTurn(result.raw, snapshot);
    if (!turn) {
      store.diag('warn', 'dialogue', 'Model turn failed validation');
      return this.local(input.projectId, { action: 'ask', spokenText: 'Can you tell me that one more time?', headline: 'One more time?' }, 'invalid');
    }
    if (!turnIsSafe(turn)) return this.local(input.projectId, SAFE_REDIRECT, 'blocked');
    if (this.deps.moderate && !(await this.deps.moderate(turn.spokenText).catch(() => true))) return this.local(input.projectId, SAFE_REDIRECT, 'blocked');
    return this.apply(input, turn, snapshot, !!input.speechUncertain);
  }

  private snapshot(id: string): GameplaySnapshot | null {
    const row = this.deps.store.snapshot(id);
    if (!row || row.stale) return null;
    if (!this.deps.isCurrentPlay(row.play_instance_id)) return null;
    return JSON.parse(row.data);
  }

  private apply(input: ChildInput, turn: ConversationTurn, snapshot: GameplaySnapshot | null, uncertain: boolean): TurnOutcome {
    const { store } = this.deps;
    const projectId = input.projectId;
    const isProposal = turn.action === 'proposeBuild' || turn.action === 'proposeRevision';

    // Never launch a job from uncertain speech: confirm first.
    if (isProposal && uncertain) {
      store.setUi(`pending:${projectId}`, { turn, snapshotId: snapshot?.snapshotId });
      const confirm: ConversationTurn = {
        action: 'ask', headline: 'Did I get it?', spokenText: `I think you want this: ${turn.spokenText.replace(/[.!]+$/, '')}. Is that right?`.slice(0, 320),
        choices: [{ id: 'yes', label: 'Yes!', picture: '👍', color: 'grass' }, { id: 'no', label: 'No', picture: '👎', color: 'berry' }],
      };
      return this.local(projectId, confirm, 'confirm');
    }

    if (turn.designFacts?.length) store.upsertFacts(projectId, turn.designFacts);
    let finalTurn = turn;
    let jobId: string | undefined;
    let jobCreated: boolean | undefined;
    const helperRow = store.addTurn(projectId, 'helper', turn.spokenText, turn);

    if (turn.action === 'proposeBuild' || turn.action === 'proposeRevision') {
      const active = this.deps.activeJob(projectId);
      const playable = store.playableVersion(projectId);
      if (active) {
        finalTurn = { action: 'reply', spokenText: "I'm still building your game. Let's wait for it to finish, then we can change more!", headline: 'Still building' };
      } else if (turn.action === 'proposeBuild' && !playable) {
        const brief = turn.brief ?? store.brief(projectId);
        if (!brief) {
          finalTurn = { action: 'ask', spokenText: 'Tell me one more thing first: how do you win the game?', headline: 'How do you win?' };
        } else {
          store.setBrief(projectId, brief);
          if (store.project(projectId)?.name.startsWith('New game')) store.renameProject(projectId, brief.title);
          const r = this.deps.submitBuild({ projectId, idempotencyKey: `turn:${helperRow.id}`, kind: 'new', brief });
          if ('error' in r) finalTurn = { action: 'reply', spokenText: 'I need a grown-up to help me start building.', headline: 'Grown-up help' };
          else { jobId = r.jobId; jobCreated = r.created; }
        }
      } else if (playable) {
        // A "new build" when a game exists becomes a revision of the current version.
        const change = turn.revision?.change ?? (turn.brief ? `Update the game to match this brief: ${turn.brief.pitch}` : turn.spokenText);
        let targetObjectId = turn.revision?.targetObjectId;
        let target = snapshot?.nearby.find((o) => o.id === targetObjectId);
        if (snapshot && snapshot.buildId !== playable.id) { target = undefined; targetObjectId = undefined; } // keep objects scoped to the active version
        if (!target) targetObjectId = undefined;
        if (turn.brief) store.setBrief(projectId, turn.brief);
        const revision: RevisionInput = {
          change, baseVersionId: playable.id, snapshotId: snapshot?.snapshotId, targetObjectId, targetLabel: target?.label,
          checkpointId: snapshot?.checkpointRef,
          expectation: target && turn.revision?.expectCanPass && target.blocking ? { kind: 'canPass', objectId: target.id, levelId: snapshot!.levelId, from: [snapshot!.player.position[0], snapshot!.player.position[2]] } : undefined,
        };
        const r = this.deps.submitBuild({ projectId, idempotencyKey: `turn:${helperRow.id}`, kind: 'revision', revision });
        if ('error' in r) finalTurn = { action: 'reply', spokenText: 'I need a grown-up to help me start building.', headline: 'Grown-up help' };
        else { jobId = r.jobId; jobCreated = r.created; }
      } else {
        finalTurn = { action: 'ask', spokenText: 'We need a game first! What kind of game should we make?', headline: 'New game?' };
      }
    }
    if (finalTurn !== turn) store.addTurn(projectId, 'system', `converted ${turn.action} -> ${finalTurn.action}`);
    const highlightObjectId = snapshot && turn.highlightObjectId && snapshot.nearby.some((o) => o.id === turn.highlightObjectId) ? turn.highlightObjectId : undefined;
    return { turnId: helperRow.id, turn: finalTurn, jobId, jobCreated, highlightObjectId };
  }
}

// Clamp lengths, drop unknown/invalid parts, and parse with the turn contract.
export function normalizeTurn(raw: unknown, snapshot: GameplaySnapshot | null): ConversationTurn | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = stripNulls(raw) as Record<string, unknown>;
  // Shorten at a word boundary and drop a dangling joiner, so a long brief field never ends "... and".
  const clip = (v: unknown, n: number): string | undefined => {
    if (typeof v !== 'string') return undefined;
    const s = v.trim();
    if (s.length <= n) return s;
    let cut = s.slice(0, n + 1).replace(/\s+\S*$/, '');
    if (cut.length > n) cut = s.slice(0, n); // one long word: hard cut
    return cut.replace(/[\s,;:–—-]+(and|or|with|but|the|a|an|of|to|in)?$/i, '').replace(/[\s,;:–—-]+$/, '').trim() || s.slice(0, n);
  };
  const out: Record<string, unknown> = { action: r.action, spokenText: clip(r.spokenText, 320) };
  if (r.headline) out.headline = clip(r.headline, 32);
  if (Array.isArray(r.choices)) {
    out.choices = r.choices.slice(0, 3).map((c: Record<string, unknown>, i: number): PictureChoice => ({
      id: String(c.id ?? `choice-${i}`).toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 32) || `choice-${i}`,
      label: clip(c.label, 24) || '?',
      picture: typeof c.picture === 'string' && isEmojiPicture(c.picture) ? c.picture.trim() : '⭐',
      color: c.color as PictureChoice['color'],
    }));
  }
  if (Array.isArray(r.designFacts)) {
    out.designFacts = r.designFacts.slice(0, 8).map((f: Record<string, unknown>) => ({
      key: String(f.key ?? '').toLowerCase().replace(/[^a-z0-9_.-]/g, '_').replace(/^[^a-z]+/, '').slice(0, 41) || 'note',
      value: clip(f.value, 160) || '-', source: ['child', 'delegated', 'helper'].includes(f.source as string) ? f.source : 'child',
    }));
  }
  if (r.brief && typeof r.brief === 'object') {
    const b = r.brief as Record<string, unknown>;
    const levels = Array.isArray(b.levels) ? b.levels.slice(0, 6).map((l: Record<string, unknown>, i: number) => ({
      id: String(l.id ?? `level-${i + 1}`).toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 24) || `level-${i + 1}`,
      name: clip(l.name, 40) || `Level ${i + 1}`, description: clip(l.description, 240) || '', unlock: clip(l.unlock, 120),
    })) : [];
    const brief = GameBrief.safeParse({
      title: clip(b.title, 48), pitch: clip(b.pitch, 400), player: clip(b.player, 160), goal: clip(b.goal, 200), setting: clip(b.setting, 200),
      levels: levels.length ? levels : [{ id: 'level-1', name: 'Level 1', description: '' }],
      characters: Array.isArray(b.characters) ? b.characters.slice(0, 12).map((c: Record<string, unknown>) => ({ name: clip(c.name, 40) || '?', role: clip(c.role, 160) || '' })) : [],
      tone: clip(b.tone, 160) || 'silly and bright', controls: clip(b.controls, 160) || 'arrow keys or WASD to move, space to jump',
      funFactor: clip(b.funFactor, 200) || '', extras: Array.isArray(b.extras) ? b.extras.slice(0, 12).map((x) => clip(x, 160) || '') : [],
    });
    if (brief.success) out.brief = brief.data;
  }
  if (r.revision && typeof r.revision === 'object') {
    const rv = r.revision as Record<string, unknown>;
    if (rv.change) out.revision = { change: clip(rv.change, 400), targetObjectId: clip(rv.targetObjectId, 64), expectCanPass: rv.expectCanPass === true };
  }
  if (r.highlightObjectId && snapshot) out.highlightObjectId = clip(r.highlightObjectId, 64);
  if (r.inspiration && typeof r.inspiration === 'object') {
    const ins = r.inspiration as Record<string, unknown>;
    const cards = (Array.isArray(ins.cards) ? ins.cards : []).slice(0, 3)
      .map((c: Record<string, unknown>) => ({ game: clip(c.game, 60) ?? '', caption: clip(c.caption, 140) ?? '', style: clip(c.style, 40) || undefined }))
      .filter((c) => c.game && c.caption && !isMatureGame(c.game));
    const parsedIns = Inspiration.safeParse({ kind: ins.kind === 'styles' ? 'styles' : 'compare', title: clip(ins.title, 40) || 'Ideas', cards });
    if (parsedIns.success) out.inspiration = parsedIns.data;
  }
  const parsed = ConversationTurn.safeParse(out);
  if (!parsed.success) return null;
  const t = parsed.data;
  if (t.action === 'proposeRevision' && !t.revision) return { ...t, action: 'ask' };
  if (t.action === 'resumePlay' && !snapshot) return { ...t, action: 'reply' };
  return t;
}

export function turnIsSafe(t: ConversationTurn): boolean {
  const texts = [t.spokenText, t.headline ?? '', ...(t.choices ?? []).map((c) => c.label), ...(t.designFacts ?? []).map((f) => f.value)];
  if (t.brief) texts.push(JSON.stringify(t.brief));
  if (t.revision) texts.push(t.revision.change);
  for (const c of t.inspiration?.cards ?? []) texts.push(c.game, c.caption, c.style ?? '');
  return texts.every((x) => checkChildContent(x).ok);
}
