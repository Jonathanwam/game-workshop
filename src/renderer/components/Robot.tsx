// Tinker, the workshop robot (drawn from the family's mockups). Moods change with voice state.
export type Mood = 'wave' | 'listen' | 'think' | 'happy' | 'work' | 'oops';

export function Robot({ mood = 'wave', size = 180 }: { mood?: Mood; size?: number }) {
  const eyes = {
    wave: <><path d="M74 92 q9 -11 18 0" /><path d="M108 92 q9 -11 18 0" /></>,
    listen: <><circle cx="83" cy="90" r="7" fill="#fff" stroke="none" /><circle cx="117" cy="90" r="7" fill="#fff" stroke="none" /></>,
    think: <><circle cx="86" cy="86" r="7" fill="#fff" stroke="none" /><circle cx="120" cy="86" r="7" fill="#fff" stroke="none" /><circle cx="88" cy="84" r="3" fill="#16213a" stroke="none" /><circle cx="122" cy="84" r="3" fill="#16213a" stroke="none" /></>,
    happy: <><path d="M74 92 q9 -11 18 0" /><path d="M108 90 h16" /></>,
    work: <><path d="M74 90 h16" /><path d="M110 90 h16" /></>,
    oops: <><circle cx="83" cy="90" r="6" fill="#fff" stroke="none" /><circle cx="117" cy="90" r="6" fill="#fff" stroke="none" /></>,
  }[mood];
  const mouth = mood === 'oops' ? <ellipse cx="100" cy="108" rx="7" ry="5" fill="#fff" stroke="none" /> : mood === 'think' ? <path d="M92 108 h14" /> : <path d="M88 104 q12 11 24 0" />;
  return (
    <svg className={`robot robot-${mood}`} width={size} height={size} viewBox="0 0 200 200" role="img" aria-label="Tinker the robot helper">
      <ellipse cx="100" cy="188" rx="58" ry="8" fill="#e8dcc0" />
      {/* wind-up key */}
      <g className="robot-key">
        <rect x="94" y="18" width="12" height="22" rx="4" fill="#f5b700" stroke="#16213a" strokeWidth="4" />
        <circle cx="84" cy="16" r="12" fill="#ffd43b" stroke="#16213a" strokeWidth="4" />
        <circle cx="116" cy="16" r="12" fill="#ffd43b" stroke="#16213a" strokeWidth="4" />
      </g>
      {/* body */}
      <rect x="62" y="128" width="76" height="50" rx="16" fill="#1d5bf0" stroke="#16213a" strokeWidth="5" />
      <path d="M92 146 l16 16 M108 146 l-6 6" stroke="#fff" strokeWidth="6" strokeLinecap="round" fill="none" />
      <circle cx="90" cy="144" r="6" fill="none" stroke="#fff" strokeWidth="5" />
      {/* arms */}
      <g className="robot-arm-l"><path d="M64 142 q-20 10 -22 30" stroke="#16213a" strokeWidth="14" strokeLinecap="round" fill="none" /><path d="M64 142 q-20 10 -22 30" stroke="#9aa3b5" strokeWidth="8" strokeLinecap="round" fill="none" /></g>
      <g className="robot-arm-r"><path d="M136 140 q22 -10 26 -34" stroke="#16213a" strokeWidth="14" strokeLinecap="round" fill="none" /><path d="M136 140 q22 -10 26 -34" stroke="#9aa3b5" strokeWidth="8" strokeLinecap="round" fill="none" /><circle cx="162" cy="102" r="11" fill="#fff" stroke="#16213a" strokeWidth="4" /></g>
      {/* head */}
      <rect x="46" y="40" width="108" height="92" rx="34" fill="#fff8e6" stroke="#16213a" strokeWidth="5" />
      <rect x="34" y="72" width="18" height="34" rx="9" fill="#ffd43b" stroke="#16213a" strokeWidth="4" className="robot-ear" />
      <rect x="148" y="72" width="18" height="34" rx="9" fill="#ffd43b" stroke="#16213a" strokeWidth="4" className="robot-ear" />
      <rect x="60" y="62" width="80" height="58" rx="22" fill="#16213a" />
      <g stroke="#fff" strokeWidth="5" strokeLinecap="round" fill="none">{eyes}{mouth}</g>
      {mood === 'listen' && <g className="robot-waves" stroke="#1d5bf0" strokeWidth="5" strokeLinecap="round" fill="none"><path d="M172 70 q10 18 0 36" /><path d="M182 62 q16 26 0 52" /></g>}
      {(mood === 'wave' || mood === 'happy') && <g stroke="#ffc400" strokeWidth="6" strokeLinecap="round"><path d="M172 46 l10 -12" /><path d="M180 58 l14 -4" /><path d="M164 38 l2 -14" /></g>}
    </svg>
  );
}
