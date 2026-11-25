// Turning a raw adapter capture into a bounded, ranked gameplay snapshot. Pure and testable.
// Yaw convention (game protocol v1): radians, 0 faces -z (into the screen); forward vector is
// (-sin(yaw), -cos(yaw)).
import { MAX_CONTEXT_EVENTS, MAX_CONTEXT_SECONDS, type GameEvent, type RankedObject, type SceneObject } from './contracts';

export function boundEvents(events: GameEvent[], nowT?: number): GameEvent[] {
  if (!events.length) return [];
  const latest = nowT ?? Math.max(...events.map((e) => e.t));
  return events.filter((e) => e.t >= latest - MAX_CONTEXT_SECONDS * 1000).slice(-MAX_CONTEXT_EVENTS);
}

const INTERACTION_WEIGHT: Partial<Record<GameEvent['type'], number>> = { jump_blocked: 7, collide: 4.5, hurt: 3.5, pickup: 2, enemy_near: 1.5, checkpoint: 1 };

export function rankObjects(
  objects: SceneObject[], player: { x: number; z: number; yaw: number }, events: GameEvent[], nowT: number,
): { ranked: RankedObject[]; strongMatchId?: string } {
  const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
  const latestByObject = new Map<string, GameEvent>();
  for (const e of events) if (e.objectId) latestByObject.set(e.objectId, e);
  const ranked: RankedObject[] = [];
  for (const o of objects) {
    const dx = o.position[0] - player.x, dz = o.position[2] - player.z;
    const center = Math.hypot(dx, dz);
    const distance = Math.max(0, center - (o.radius ?? 0.5));
    const inFront = center < 0.01 ? true : (dx * fx + dz * fz) / center > 0.5;
    const ev = latestByObject.get(o.id);
    let score = Math.max(0, 6 - distance) * 0.8;
    if (inFront) score += 1.5;
    if (o.blocking) score += 0.5;
    let recentInteraction: string | undefined;
    if (ev) {
      const age = Math.max(0, nowT - ev.t) / 1000;
      const w = INTERACTION_WEIGHT[ev.type] ?? 0.5;
      score += w * Math.max(0.15, 1 - age / MAX_CONTEXT_SECONDS);
      recentInteraction = `${ev.type.replace('_', ' ')} ${age < 1 ? 'just now' : `${Math.round(age)}s ago`}`;
    }
    if (distance > 15 && !ev) continue;
    ranked.push({ ...o, distance: round(distance), inFront, recentInteraction, score: round(score) });
  }
  ranked.sort((a, b) => b.score - a.score);
  const top = ranked.slice(0, 8);
  let strongMatchId: string | undefined;
  if (top[0] && top[0].score >= 5 && (!top[1] || top[1].score <= top[0].score * 0.65)) strongMatchId = top[0].id;
  return { ranked: top, strongMatchId };
}

const round = (n: number) => Math.round(n * 100) / 100;

// Words that refer to "the thing" in front of the child rather than naming it.
export function isDeicticReference(text: string): boolean {
  return /\b(this|that|these|those|it|here|there)\b(\s+(thing|one|box|block|stuff|guy|bit))?/i.test(text);
}

// Does the utterance name one of the candidates by label or kind?
export function namedCandidate(text: string, candidates: RankedObject[]): RankedObject | undefined {
  const t = text.toLowerCase();
  return candidates.find((c) => t.includes(c.label.toLowerCase()) || (c.kind && c.kind.length > 2 && new RegExp(`\\b${c.kind}s?\\b`).test(t)));
}
