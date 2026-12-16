// Scripted, keyless dialogue for demo and test mode. It follows the same turn contract as a real
// model and drives the city-to-Mars story end to end.
import type { ConversationTurn, GameBrief } from '../../shared/contracts';
import type { DialogueContext } from './prompt';

const has = (t: string, ...words: string[]) => words.some((w) => new RegExp(`\\b${w}`, 'i').test(t));

export const ZOMBIE_BRIEF: GameBrief = {
  title: 'Zombie Dash',
  pitch: 'Run down a sunny city street, dodge a zippy zombie and a big slow zombie, grab stars, and reach the glowing pad.',
  player: 'A kid hero in a red cap and a yellow backpack',
  goal: 'Reach the glowing blue pad at the end of the street',
  setting: 'A bright cartoon city street with shops, lamp posts, puddles and traffic cones',
  levels: [{ id: 'city', name: 'City Streets', description: 'A long street full of zombies' }],
  characters: [{ name: 'Zippy zombie', role: 'small, fast, chases you when close' }, { name: 'Big Bonk', role: 'huge, slow, hard to get around' }],
  tone: 'silly and a little spooky',
  controls: 'arrow keys or WASD to move, space to jump',
  funFactor: 'Dodging fast and slow zombies',
  extras: ['stars to collect'],
};

export function fakeTurn(c: DialogueContext): Partial<ConversationTurn> {
  const t = `${c.childText} ${c.choiceLabel ?? ''}`.toLowerCase();
  const facts = new Map(c.facts.map((f) => [f.key, f.value]));

  // In-game conversation.
  if (c.snapshot) {
    const s = c.snapshot;
    if (has(t, 'keep playing', 'nothing', 'never mind', 'no thanks', 'go back', 'play')) return { action: 'resumePlay', spokenText: 'Okay! Back to the game. Go go go!', headline: 'Keep playing!' };
    const target = (c.pickedObjectId && s.nearby.find((o) => o.id === c.pickedObjectId))
      || s.nearby.find((o) => t.includes(o.label.toLowerCase()) || t.includes(o.kind))
      || (s.strongMatchId ? s.nearby.find((o) => o.id === s.strongMatchId) : undefined);
    if (has(t, 'jump', 'over', 'bounce', 'higher', 'big', 'little', 'yes', 'crate', 'barrel', 'this', 'that')) {
      if (!target) {
        const two = s.nearby.filter((o) => o.blocking).slice(0, 2);
        if (two.length >= 2) {
          return {
            action: 'ask', headline: 'Which one?', spokenText: `Do you mean the ${two[0].label} or the ${two[1].label}? You can also tap it in the game.`,
            choices: two.map((o) => ({ id: o.id.replace(/[^a-z0-9-]/gi, '-').toLowerCase().slice(0, 32), label: o.label.slice(0, 24), picture: o.kind === 'crate' ? '📦' : o.kind === 'barrel' ? '🛢️' : '❓' })),
          };
        }
      }
      if (target && has(t, 'big', 'bounce', 'higher', 'yes', 'little', 'jump') && c.history.some((h) => h.role === 'helper' && /jump over it/.test(h.text))) {
        return {
          action: 'proposeRevision', headline: 'Big Mars bounce!', spokenText: `A big Mars bounce over the ${target.label}! I'll make the jump higher and test it.`,
          revision: { change: `Make the player's jump high enough to clear the ${target.label} (${target.id}) in ${s.levelId}.`, targetObjectId: target.id, expectCanPass: true },
          highlightObjectId: target.id,
        };
      }
      if (target) {
        return {
          action: 'ask', headline: `I see the ${target.kind}!`, spokenText: `I see the ${target.label}. Want a little jump over it, or a big Mars bounce?`,
          highlightObjectId: target.id,
          choices: [{ id: 'little-jump', label: 'Little jump', picture: '🦘' }, { id: 'big-bounce', label: 'Big bounce', picture: '🚀' }],
        };
      }
    }
    return { action: 'ask', headline: 'Tell me more', spokenText: 'What should change here? Tap the thing in the game, or tell me.' };
  }

  // After-play reflection.
  if (c.afterPlay && !c.childText) {
    const a = c.afterPlay;
    const hard = a.hurt >= 3 || a.defeats > 0;
    return {
      action: 'ask', headline: 'How was it?',
      spokenText: a.levelsCleared.length
        ? `You cleared ${a.levelsCleared[0]}! What should we change next?`
        : hard ? 'Those zombies caught you a lot! Should they be slower, or should you get a power-up?' : 'What did you like best? Is there anything you want to change?',
      choices: [{ id: 'slower', label: 'Slower zombies', picture: '🐢🧟', color: 'grass' }, { id: 'mars', label: 'New level', picture: '🪐', color: 'fire' }, { id: 'perfect', label: "It's perfect", picture: '🌟', color: 'sun' }],
    };
  }

  // Game Designer mode (demo): a short voice-only design interview, then the sample build.
  if (c.mode === 'designer' && !c.playable && !c.snapshot) {
    const just = has(t, 'just build', 'you pick');
    if (!just && !facts.has('idea')) return { action: 'ask', headline: "Let's plan it!", spokenText: "Okay, let's plan this out. A game needs a goal. Is it about reaching an end, or about lasting as long as you can before you get caught?", designFacts: [{ key: 'idea', value: c.childText.slice(0, 160) || 'a new game', source: 'child' }] };
    if (!just && !facts.has('goal')) return { action: 'ask', headline: 'The goal', spokenText: 'Describe the end for me. What do you see when you get there? I can give you some ideas if you would like.', designFacts: [{ key: 'goal', value: c.childText.slice(0, 160), source: 'child' }] };
    if (!just && !facts.has('end')) return {
      action: 'ask', headline: 'The challenge', spokenText: 'Great finish! Designers look at other games for ideas. In one game you switch between three lanes; in another you hop forward one step at a time. How should your player dodge things?',
      designFacts: [{ key: 'end', value: c.childText.slice(0, 160), source: 'child' }],
      inspiration: { kind: 'compare', title: 'Ways to dodge', cards: [{ game: 'Subway Surfers', caption: 'You switch between three lanes and jump over trains' }, { game: 'Crossy Road', caption: 'You hop forward one step at a time and dodge cars' }] },
    };
    if (!just && !facts.has('challenge')) return { action: 'ask', headline: 'Our plan', spokenText: 'Here is our plan: you run through the city to a glowing finish pad while fast and slow zombies try to catch you, and you lose a heart if they do. Did I get it right?', designFacts: [{ key: 'challenge', value: c.childText.slice(0, 160), source: 'child' }] };
    return { action: 'proposeBuild', headline: "Let's build!", spokenText: 'Great design! I will build it now. Watch it come together.', brief: ZOMBIE_BRIEF };
  }

  // Planner mode: plan the goal first, and explain the comparison.
  if (c.mode === 'planner' && !c.playable && !facts.has('goal') && facts.size === 0 && !has(t, 'you pick', 'just build')) {
    return {
      action: 'ask', headline: "Let's plan it!",
      spokenText: "Neat idea! Let's plan it like a game designer. What is the goal: reach the end of the level, or survive as long as you can and beat your best time?",
      designFacts: [{ key: 'idea', value: c.childText.slice(0, 160) || 'a new game', source: 'child' }],
      choices: [{ id: 'reach-end', label: 'Reach the end', picture: '🏁', color: 'grass' }, { id: 'survive', label: 'Survive longest', picture: '⏱️', color: 'night' }],
    };
  }

  // Build failure fixture.
  if (c.playable && has(t, 'broken', 'break it')) {
    return { action: 'proposeRevision', headline: 'Trying it!', spokenText: 'Okay, I will try that change and test it.', revision: { change: 'TEST: broken update' } };
  }
  if (c.playable && has(t, 'schema', 'new save')) {
    return { action: 'proposeRevision', headline: 'New version!', spokenText: 'Okay! Making a new version.', revision: { change: 'TEST: change the save format (schema 2)' } };
  }
  // After the city game exists: add Mars.
  if (c.playable && has(t, 'mars', 'space', 'new level', 'another level', 'level')) {
    return {
      action: 'proposeRevision', headline: 'Off to Mars!', spokenText: 'Mars! When you clear the city, a Mars level unlocks. I will build it now.',
      revision: { change: 'Add a Mars Base level that unlocks after clearing the city, with red rocks, a dome base, zombies, and a supply crate in the canyon path.' },
      designFacts: [{ key: 'levels', value: 'city, then Mars unlocked after clearing the city', source: 'child' }],
    };
  }
  if (c.playable) {
    if (has(t, 'play')) return { action: 'offerPlay', headline: 'Ready to play!', spokenText: 'Your game is ready. Tap Play!' };
    return { action: 'ask', headline: 'What next?', spokenText: 'What should we add next? Maybe a new place, like Mars?', choices: [{ id: 'mars', label: 'Mars', picture: '🪐', color: 'fire' }, { id: 'play', label: 'Play now', picture: '▶️', color: 'grass' }] };
  }

  // New game design.
  if (!facts.has('setting')) {
    if (has(t, 'city', 'zombie', 'street', 'town') || has(t, 'you pick', "don't know")) {
      return {
        action: 'ask', headline: 'Fast or slow?', spokenText: 'A zombie city! Should the zombies be fast, slow, or both?',
        designFacts: [{ key: 'setting', value: 'a cartoon city street', source: has(t, 'you pick') ? 'delegated' : 'child' }, { key: 'enemy', value: 'zombies', source: 'child' }],
        choices: [{ id: 'fast', label: 'Fast', picture: '⚡🧟', color: 'sun' }, { id: 'slow', label: 'Big and slow', picture: '🐢🧟', color: 'grass' }, { id: 'both', label: 'Both!', picture: '🧟🧟', color: 'berry' }],
      };
    }
    return { action: 'ask', headline: 'City or space?', spokenText: 'Where should your game happen? A city, or space?', choices: [{ id: 'city', label: 'City', picture: '🏙️', color: 'sky' }, { id: 'space', label: 'Space', picture: '🪐', color: 'night' }] };
  }
  if (!facts.has('enemy.fast') && !facts.has('enemy.big')) {
    return {
      action: 'ask', headline: 'How do you win?', spokenText: 'A zippy fast zombie and a big slow one. How do you win? Reach a glowing pad, or grab stars?',
      designFacts: [{ key: 'enemy.fast', value: 'a small fast zombie that chases you', source: 'child' }, { key: 'enemy.big', value: 'a big slow zombie', source: 'child' }],
      choices: [{ id: 'pad', label: 'Glowing pad', picture: '🔵✨', color: 'sea' }, { id: 'stars', label: 'Grab stars', picture: '⭐', color: 'sun' }, { id: 'you-pick', label: 'You pick', picture: '🎲', color: 'berry' }],
    };
  }
  return {
    action: 'proposeBuild', headline: "Let's build!", spokenText: 'Okay! Dodge a zippy zombie and a big slow one, grab stars, and reach the glowing pad. Let me build it!',
    designFacts: [{ key: 'goal', value: 'reach the glowing pad; stars are a bonus', source: has(t, 'you pick') ? 'delegated' : 'child' }],
    brief: ZOMBIE_BRIEF,
  };
}
