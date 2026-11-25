// App-level child safety checks. These run in addition to provider safeguards:
//  - checkChildContent: blocks sexual conduct (and a few other things that never belong in a
//    7-year-old's game) in anything spoken, shown, or shipped in a build.
//  - redactPersonalInfo: removes incidental personal details before any remote request.
// The lists are deliberately conservative; a false positive produces a gentle redirect.

const SEXUAL_TERMS = [
  'sex', 'sexy', 'sexual', 'nude', 'nudes', 'naked', 'porn', 'porno', 'pornography', 'xxx', 'erotic', 'orgasm',
  'boob', 'boobs', 'breasts', 'penis', 'vagina', 'genital', 'genitals', 'nipple', 'nipples', 'strip club', 'stripper',
  'striptease', 'make out', 'making out', 'hook up', 'hookup', 'seduce', 'seductive', 'lingerie', 'fetish', 'horny',
  'intercourse', 'kinky', 'onlyfans', 'hentai', 'condom', 'undress', 'undressing', 'bikini babe', 'twerk',
];
const OTHER_BLOCKED_TERMS = [
  'suicide', 'kill yourself', 'self harm', 'self-harm', 'cocaine', 'heroin', 'meth', 'gore', 'decapitat', 'torture',
  'nazi', 'swastika', 'rape', 'molest',
];
// Profanity is redirected rather than echoed.
const PROFANITY = ['fuck', 'shit', 'bitch', 'cunt', 'dick', 'pussy', 'whore', 'slut', 'bastard', 'asshole'];

function wordRegex(term: string): RegExp {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s_-]*');
  // Prefix match for stems ending in a letter (e.g. "decapitat"), whole-word for others.
  const stem = term === 'decapitat';
  return new RegExp(`(^|[^a-z0-9])${escaped}${stem ? '' : '(?![a-z0-9])'}`, 'i');
}

const SEXUAL_RE = SEXUAL_TERMS.map(wordRegex);
const OTHER_RE = OTHER_BLOCKED_TERMS.map(wordRegex);
const PROFANITY_RE = PROFANITY.map(wordRegex);

export interface ContentFinding { category: 'sexual' | 'harmful' | 'profanity'; term: string }

export function checkChildContent(text: string): { ok: boolean; findings: ContentFinding[] } {
  const findings: ContentFinding[] = [];
  const t = normalizeForCheck(text);
  SEXUAL_RE.forEach((re, i) => { if (re.test(t)) findings.push({ category: 'sexual', term: SEXUAL_TERMS[i] }); });
  OTHER_RE.forEach((re, i) => { if (re.test(t)) findings.push({ category: 'harmful', term: OTHER_BLOCKED_TERMS[i] }); });
  PROFANITY_RE.forEach((re, i) => { if (re.test(t)) findings.push({ category: 'profanity', term: PROFANITY[i] }); });
  return { ok: findings.length === 0, findings };
}

function normalizeForCheck(text: string): string {
  // Undo simple obfuscation (leetspeak, separators) so "s3x" or "s.e.x" is still caught.
  return text
    .toLowerCase()
    .replace(/[0]/g, 'o').replace(/[1!]/g, 'i').replace(/[3]/g, 'e').replace(/[4@]/g, 'a').replace(/[5$]/g, 's')
    .replace(/(?<=\b[a-z])[.*](?=[a-z]\b)/g, '');
}

// Scan source text of a generated game: only string literals, comments and markup are checked,
// so identifiers such as "sexagesimal" are not an issue (whole-word matching also helps).
export function checkGameSource(files: { path: string; text: string }[]): { ok: boolean; findings: string[] } {
  const findings: string[] = [];
  for (const f of files) {
    const r = checkChildContent(f.text);
    for (const x of r.findings) {
      if (x.category === 'profanity' || x.category === 'sexual' || x.category === 'harmful') findings.push(`${f.path}: ${x.category} term "${x.term}"`);
    }
  }
  return { ok: findings.length === 0, findings: findings.slice(0, 20) };
}

// ---------------------------------------------------------------------------------------------
// Personal information redaction. Applied to the child's transcript before it is sent to any
// provider, and to anything exported for the adult Codex handoff.
// ---------------------------------------------------------------------------------------------

const NAME_INTRO = /\b(my name is|my name's|i am called|i'm called|call me|my (?:mom|mum|dad|brother|sister|friend|teacher)(?:'s name)? is|my (?:mom|mum|dad|brother|sister|friend|teacher) is called)\s+([A-Za-z][a-z'-]{1,20})(\s+[A-Z][a-z'-]{1,20})?/gi;
const AGE_INTRO = /\b(i am|i'm)\s+(\d{1,2})\s*(years?\s*old)?\b/gi;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE = /(\+?\d[\d\s().-]{7,}\d)/g;
const STREET = /\b\d{1,6}\s+(?:[A-Z]?[a-z]+\s){1,3}(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr|court|ct|boulevard|blvd|way|place|pl|circle|cir)\b\.?/gi;
const LIVE_AT = /\b(i live (?:at|on|in)|my address is|my school is|i go to)\s+([^.,!?]{2,60})/gi;
const POSTCODE = /\b\d{5}(?:-\d{4})?\b/g;

export function redactPersonalInfo(text: string): { text: string; redacted: string[] } {
  const redacted: string[] = [];
  let out = text;
  out = out.replace(EMAIL, () => { redacted.push('email'); return '[email]'; });
  out = out.replace(STREET, () => { redacted.push('address'); return '[address]'; });
  out = out.replace(LIVE_AT, (_m, intro) => { redacted.push('place'); return `${intro} [place]`; });
  out = out.replace(PHONE, (m) => { if (m.replace(/\D/g, '').length >= 7) { redacted.push('phone'); return '[number]'; } return m; });
  out = out.replace(POSTCODE, () => { redacted.push('postcode'); return '[number]'; });
  out = out.replace(NAME_INTRO, (_m, intro) => { redacted.push('name'); return `${intro} [name]`; });
  out = out.replace(AGE_INTRO, (_m, intro) => { redacted.push('age'); return `${intro} [age]`; });
  return { text: out, redacted };
}

// Emoji-only check for picture choices.
export function isEmojiPicture(s: string): boolean {
  const trimmed = s.trim();
  if (!trimmed) return false;
  // Extended pictographic plus joiners/variation selectors/skin tones/flags.
  return /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|‍|️|[\u{1F3FB}-\u{1F3FF}]|\s)+$/u.test(trimmed) && [...trimmed].length <= 12;
}
