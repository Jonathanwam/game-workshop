import { describe, expect, it } from 'vitest';
import { checkChildContent, checkGameSource, redactPersonalInfo, isEmojiPicture } from '../src/shared/safety';
import { rankObjects, boundEvents, isDeicticReference } from '../src/shared/context';
import type { GameEvent, SceneObject } from '../src/shared/contracts';

describe('child content checks', () => {
  it('blocks sexual content, including simple obfuscation', () => {
    expect(checkChildContent('make the hero sexy').ok).toBe(false);
    expect(checkChildContent('s3x').ok).toBe(false);
    expect(checkChildContent('a naked zombie').ok).toBe(false);
  });
  it('allows cartoon combat and spooky themes', () => {
    for (const t of ['zombies chase you and you bonk them', 'a spooky ghost castle', 'zap the alien with a water blaster', 'Sussex street', 'a sextant on the pirate ship']) {
      expect(checkChildContent(t).ok, t).toBe(true);
    }
  });
  it('scans game source files', () => {
    const r = checkGameSource([{ path: 'src/main.js', text: "hud.banner('porn')" }, { path: 'src/ok.js', text: 'const zombie = 1;' }]);
    expect(r.ok).toBe(false);
    expect(r.findings[0]).toContain('src/main.js');
  });
});

describe('personal information redaction', () => {
  it('removes names, ages, emails, phones and addresses', () => {
    const r = redactPersonalInfo("My name is Sam Smith, I'm 7 years old, I live at 12 Oak Street and my mom's email is mom@example.com, call 555-123-4567");
    expect(r.text).not.toMatch(/Sam|Smith|12 Oak|example\.com|555/);
    expect(r.redacted).toEqual(expect.arrayContaining(['name', 'age', 'address', 'email', 'phone']));
  });
  it('leaves game talk alone', () => {
    expect(redactPersonalInfo('make the jump bigger over the crate').text).toBe('make the jump bigger over the crate');
  });
});

describe('picture choices', () => {
  it('accepts emoji only', () => {
    expect(isEmojiPicture('🏙️')).toBe(true);
    expect(isEmojiPicture('⚡🧟')).toBe(true);
    expect(isEmojiPicture('<img>')).toBe(false);
    expect(isEmojiPicture('city')).toBe(false);
  });
});

const obj = (id: string, x: number, z: number, extra: Partial<SceneObject> = {}): SceneObject => ({ id, label: id.split('-')[0], kind: id.split('-')[0], position: [x, 0, z], radius: 0.9, blocking: true, interactable: false, ...extra });

describe('gameplay context ranking', () => {
  const player = { x: 0, z: -30.6, yaw: 0 }; // facing -z
  it('a recent blocked jump makes a strong match', () => {
    const events: GameEvent[] = [{ t: 9000, type: 'jump_blocked', objectId: 'crate-1', label: 'supply crate' }];
    const r = rankObjects([obj('crate-1', 0, -32), obj('barrel-1', -3.6, -21)], player, events, 9500);
    expect(r.ranked[0].id).toBe('crate-1');
    expect(r.strongMatchId).toBe('crate-1');
    expect(r.ranked[0].inFront).toBe(true);
    expect(r.ranked[0].recentInteraction).toContain('jump blocked');
  });
  it('two similar candidates with no interaction are ambiguous', () => {
    const r = rankObjects([obj('crate-1', 0, -32), obj('barrel-1', -3.6, -21)], { x: -1.2, z: -26.4, yaw: Math.PI / 2 }, [], 0);
    expect(r.strongMatchId).toBeUndefined();
    expect(r.ranked.length).toBe(2);
  });
  it('bounds events to 15 seconds and 40 entries', () => {
    const many: GameEvent[] = Array.from({ length: 100 }, (_, i) => ({ t: i * 100, type: 'move' as const }));
    const b = boundEvents(many);
    expect(b.length).toBeLessThanOrEqual(40);
    const old: GameEvent[] = [{ t: 0, type: 'jump' }, { t: 20000, type: 'jump' }];
    expect(boundEvents(old).length).toBe(1);
  });
  it('detects "this thing" style references', () => {
    expect(isDeicticReference('jump over this thing')).toBe(true);
    expect(isDeicticReference('make the zombies faster')).toBe(false);
  });
});
