import type { ReactNode } from 'react'

export const errorIcons = {
  house: 'M3 10l9-7 9 7v10H3zM9 20v-7h6v7',
  door: 'M4 21h16M6 21V4h12v17M7 5l7 2v14l-7-2m4-6h.01',
  map: 'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zm6-3v15m6-12v15',
  alert: 'M12 8v5m0 3h.01M10.6 4.7l-7.9 13a1.5 1.5 0 0 0 1.3 2.3h16a1.5 1.5 0 0 0 1.3-2.3l-7.9-13a1.6 1.6 0 0 0-2.8 0z',
  signal: 'M3 8a15 15 0 0 1 18 0M6 12a10 10 0 0 1 12 0m-9 4a5 5 0 0 1 6 0m-3 4h.01',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
}

const scenes = {
  door: <>
    <path d="M74 139V83h52v56M76 85l34 9v53l-34-8m24-20h3" fill="#f4ede0" />
    <path d="M71 77q29 15 58 0" />
    <path d="M78 81l3 8 4-6m9 3 6 7 5-7m10-3 5 6 3-8" fill="#ffce51" />
  </>,
  crack: <>
    <path d="M77 139V86h39v53z" fill="#f4ede0" />
    <path d="M106 86v53m-6-23h1M141 69l-9 15 11 7-10 12 10 13-5 10M58 90h10m-5-5v10" />
  </>,
  plug: <>
    <path d="M74 139v-26q0-12 13-12h8m22 19h8q13 0 13 18m-29-18h8v-12H99v7a5 5 0 0 0 5 5zm-12-22h-8V86h13a5 5 0 0 1 5 5v7zm7-12v-7m-11 7v-7m17 20 9-7m-6 13 12-1" fill="#f4ede0" />
    <path d="M66 71h15m-7-6v12" />
  </>,
  signal: <>
    <path d="M73 139V93h39v46z" fill="#f4ede0" />
    <path d="M100 117h2M49 59h27m-20 0a9 9 0 0 1 16-5 12 12 0 0 1 21 5h8m24 40q10-8 20 0m-16 7q6-5 12 0m-8 7h4" />
  </>,
  lock: <>
    <path d="M75 139V78h49v61z" fill="#f4ede0" />
    <path d="M93 103v-7a6 6 0 0 1 12 0v7" />
    <rect x="89" y="103" width="20" height="17" rx="3" fill="#ffce51" />
    <path d="M99 110v4M61 74h8m-4-4v8" />
  </>,
  key: <>
    <path d="M74 139V78h48v61z" fill="#f4ede0" />
    <path d="M105 113h-7m27-5 15-15a10 10 0 1 0-6-6l-17 17v9h8z" fill="#ffce51" />
    <circle cx="145" cy="84" r="2" fill="#f4ede0" />
  </>,
} satisfies Record<string, ReactNode>

export type ErrorIllustration = keyof typeof scenes

export function ErrorArtwork({ illustration, plaque }: { illustration: ErrorIllustration; plaque?: string }) {
  return <svg className="gjh-err-art" viewBox="0 0 200 156" fill="none" aria-hidden="true">
    <circle cx="146" cy="48" r="32" fill="#ffce51" />
    <g stroke="#995116" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 139h176M34 68l66-47 66 47M43 62v77m114-77v77" />
      {scenes[illustration]}
      {plaque && <rect x="86" y="50" width="28" height="16" rx="2" fill="#fffcf7" />}
    </g>
    {plaque && <text x="100" y="61" textAnchor="middle" fontSize="10" fontWeight="700" fill="#1b1814">{plaque}</text>}
  </svg>
}
