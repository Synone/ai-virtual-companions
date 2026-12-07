import type React from 'react';
/**
 * The 2D character renderer used until the 3D model arrives (Phase 6).
 * It reacts to the same states the 3D renderer will: idle, listening,
 * thinking and speaking. If the character has a portrait image, it is shown;
 * otherwise a stylised placeholder in the character's palette.
 */
export type PortraitState = 'idle' | 'listening' | 'thinking' | 'speaking';

interface PortraitProps {
  name: string;
  image?: string;
  state?: PortraitState;
  size?: 'small' | 'large';
  /** Voice loudness 0..1 while speaking aloud; drives the mouth. Undefined = text only. */
  level?: number;
}

export function Portrait({ name, image, state = 'idle', size = 'large', level }: PortraitProps) {
  const voiced = level !== undefined;
  return (
    <div
      className={`portrait portrait-${size} state-${state} ${voiced ? 'voiced' : ''}`}
      style={voiced ? ({ '--mouth': level.toFixed(3) } as React.CSSProperties) : undefined}
      aria-label={`${name}, ${state}`}
      role="img"
    >
      <div className="portrait-halo" aria-hidden />
      {image ? (
        <img src={image} alt="" />
      ) : (
        <svg viewBox="0 0 200 240" preserveAspectRatio="xMidYMid slice" aria-hidden>
          <defs>
            <linearGradient id="p-bg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#1b1d24" />
              <stop offset="1" stopColor="#0d0e12" />
            </linearGradient>
            <linearGradient id="p-hair" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#3a3640" />
              <stop offset="1" stopColor="#17161b" />
            </linearGradient>
            <linearGradient id="p-rim" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#4fd1e8" />
              <stop offset="1" stopColor="#a78bfa" />
            </linearGradient>
          </defs>
          <rect width="200" height="240" fill="url(#p-bg)" />
          {/* hair back */}
          <path d="M52 112c-6-52 22-82 48-82s56 26 50 82c-2 30 4 56 10 74H42c8-20 12-44 10-74z" fill="url(#p-hair)" />
          {/* neck and collar */}
          <path d="M86 150h28v28H86z" fill="#c9a892" />
          <path d="M40 240c4-40 30-62 60-62s56 22 60 62z" fill="#1f2026" />
          <path d="M70 186l30 20 30-20 6 10-36 24-36-24z" fill="#2c2d35" />
          <circle cx="132" cy="196" r="3" fill="#f59e0b" className="portrait-light" />
          {/* face */}
          <ellipse cx="100" cy="110" rx="34" ry="42" fill="#d8b8a2" />
          {/* hair front */}
          <path d="M64 104c4-34 22-50 40-50 22 0 38 18 34 52-8-20-24-30-44-32-12 8-22 18-30 30z" fill="url(#p-hair)" />
          {/* eyes */}
          <g className="portrait-eyes">
            <ellipse cx="86" cy="112" rx="5" ry="3.4" fill="#3b2a20" />
            <ellipse cx="114" cy="112" rx="5" ry="3.4" fill="#3b2a20" />
            <path d="M78 108q8-4 16 0M106 108q8-4 16 0" stroke="url(#p-rim)" strokeWidth="1.2" fill="none" opacity="0.8" />
          </g>
          {/* mouth */}
          <path className="portrait-mouth" d="M92 134q8 4 16 0" stroke="#8e5a52" strokeWidth="2.4" fill="none" strokeLinecap="round" />
          {/* ear accent */}
          <circle cx="67" cy="120" r="2.2" fill="#4fd1e8" className="portrait-light" />
          <rect x="0" y="0" width="200" height="240" fill="none" stroke="url(#p-rim)" strokeOpacity="0.25" />
        </svg>
      )}
      <span className="sr-only">{name}</span>
    </div>
  );
}
