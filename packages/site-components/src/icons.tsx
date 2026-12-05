import type { IconName } from '@campaignsites/site-spec';

/** 24×24 stroke icons, drawn for this set. currentColor, 1.75 stroke. */
const PATHS: Record<IconName, string> = {
  home: 'M3 11.5 12 4l9 7.5M5.5 10v10h13V10M10 20v-6h4v6',
  school: 'M2 9l10-5 10 5-10 5L2 9Zm4 2.2V16c0 1.7 2.7 3 6 3s6-1.3 6-3v-4.8M22 9v6',
  health: 'M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10ZM12 10v5m-2.5-2.5h5',
  transit: 'M6 4h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm-2 7h16M8 17l-2 3m10-3 2 3M7.5 14h.01M16.5 14h.01',
  jobs: 'M4 8h16v11H4zM9 8V5h6v3M4 13h16M11 13v2h2v-2',
  environment: 'M5 19c0-8 5-13 15-14-1 10-6 15-14 15M5 19c3-4 6-7 10-9',
  safety: 'M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6L12 3Zm-3.2 9 2.3 2.3 4.2-4.6',
  seniors: 'M9 5.5a2 2 0 1 0 0-.01M8 9l-2 5h3l1 6M8 9l3 4 3 1M17 11v9M15 11h4',
  veterans: 'M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.3l-5.2 2.8 1-5.8L3.5 9.2l5.9-.9L12 3Z',
  farm: 'M3 20h18M5 20V10l5-4 5 4v10M8 20v-5h4v5M16 20v-7h4v7M17.5 9.5a2.5 2.5 0 1 1 0-.01',
  water: 'M12 3.5s6 6.8 6 11a6 6 0 0 1-12 0c0-4.2 6-11 6-11Zm-2.5 12a2.5 2.5 0 0 0 2.5 2.5',
  tax: 'M6 3h9l3 3v15H6zM9 9h6M9 13h6M9 17h3M15 3v3h3',
  democracy: 'M3 21h18M5 18h14M6 18V10m4 8v-8m4 8v-8m4 8v-8M3.5 10h17L12 4z',
  family: 'M7 7.5a2 2 0 1 0 0-.01M17 7.5a2 2 0 1 0 0-.01M12 12.5a1.6 1.6 0 1 0 0-.01M4 20v-6a3 3 0 0 1 6 0M14 20v-6a3 3 0 0 1 6 0M10 20v-2.5a2 2 0 0 1 4 0V20',
  'small-business': 'M4 10v10h16V10M3 6h18l-1.5 4h-15L3 6Zm7 14v-5h4v5M5 3h14',
  broadband: 'M2.5 9a14 14 0 0 1 19 0M5.5 12.2a9.5 9.5 0 0 1 13 0M8.6 15.4a5 5 0 0 1 6.8 0M12 19h.01',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v5m8-5v5M8 14h2m4 0h2m-8 3h2',
  pin: 'M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11Zm0-8.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  mail: 'M3.5 6h17v12h-17zM4 7l8 6 8-6',
  phone: 'M7 3.5h3l1.5 4-2 1.5a11 11 0 0 0 5.5 5.5l1.5-2 4 1.5v3a2 2 0 0 1-2 2A16.5 16.5 0 0 1 5 5.5a2 2 0 0 1 2-2Z',
  check: 'M4.5 12.5 9.5 17.5 19.5 7',
  arrow: 'M4 12h15m-5.5-6L19.5 12l-6 6',
  play: 'M8 5.5v13L19 12 8 5.5Z',
  quote: 'M4.5 7.5h5.5v5.2c0 3.1-1.7 5.2-4.6 6l-.8-1.6c1.6-.7 2.4-1.9 2.5-3.6H4.5zm9.5 0h5.5v5.2c0 3.1-1.7 5.2-4.6 6l-.8-1.6c1.6-.7 2.4-1.9 2.5-3.6H14z',
  users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 9a6 6 0 0 1 12 0M16 4.5a3.5 3.5 0 0 1 0 6.5M21 20a6 6 0 0 0-3.5-5.4',
  star: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.9L12 3.5Z',
  ballot: 'M4 12h16v8H4zM7 12V4h10v8M9.5 8l1.8 1.8L14.5 6.5',
  heart: 'M12 20s-8-4.7-8-10.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 2.5C20 15.3 12 20 12 20Z',
  download: 'M12 4v11m-5-5 5 5 5-5M5 20h14',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13v4.5l3 2',
};

export function Icon({ name, size = 24, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      className={className ? `cs-icon ${className}` : 'cs-icon'}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={name === 'quote' ? 'currentColor' : 'none'}
      stroke={name === 'quote' ? 'none' : 'currentColor'}
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

const SOCIAL_PATHS: Record<string, string> = {
  facebook: 'M14 8h2.5V4.5H14A4 4 0 0 0 10 8.5V11H7.5v3.5H10V21h3.5v-6.5H16l.5-3.5h-3V9a1 1 0 0 1 1-1Z',
  instagram: 'M7.5 3.5h9a4 4 0 0 1 4 4v9a4 4 0 0 1-4 4h-9a4 4 0 0 1-4-4v-9a4 4 0 0 1 4-4ZM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm5-9.2h.01',
  x: 'M4 4l16 16M20 4 4 20',
  youtube: 'M3.5 8.5a3 3 0 0 1 2.7-3C8 5.3 10 5.2 12 5.2s4 .1 5.8.3a3 3 0 0 1 2.7 3 31 31 0 0 1 0 7 3 3 0 0 1-2.7 3c-1.8.2-3.8.3-5.8.3s-4-.1-5.8-.3a3 3 0 0 1-2.7-3 31 31 0 0 1 0-7ZM10 9v6l5-3-5-3Z',
  tiktok: 'M14 4c.4 2.4 2 4 4.5 4.3v3c-1.7 0-3.2-.5-4.5-1.4V15a5 5 0 1 1-5-5v3a2 2 0 1 0 2 2V4h3Z',
  threads: 'M16.5 11.2c-.6-2.4-2.3-3.5-4.5-3.5-2.6 0-4.2 1.9-4.2 4.5 0 3 1.8 4.8 4.6 4.8 2 0 3.2-1 3.2-2.5 0-1.8-2-2.6-4.4-2.2-1.6.3-2.1 1.7-1.2 2.5M19.5 12c0 5-3 8.5-7.5 8.5S4.5 17 4.5 12 7.5 3.5 12 3.5c3.6 0 6 2 7 5',
  bluesky: 'M12 11c-1.5-3-5-6.5-7-6.5-1.5 0-1.5 2 0 6 .8 2 2.8 2.7 4.8 2.4-3 .8-4 3-1.8 5 2.4 2 4-1.4 4-3.4 0 2 1.6 5.4 4 3.4 2.2-2 1.2-4.2-1.8-5 2 .3 4-.4 4.8-2.4 1.5-4 1.5-6 0-6-2 0-5.5 3.5-7 6.5Z',
  linkedin: 'M5 9.5h3V20H5zM6.5 4.5a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4ZM10.5 9.5h3V11c.6-1 1.8-1.8 3.3-1.8 2.6 0 3.7 1.6 3.7 4.4V20h-3v-5.7c0-1.5-.5-2.4-1.8-2.4-1.4 0-2.2 1-2.2 2.4V20h-3z',
};

export function SocialIcon({ network }: { network: string }) {
  return (
    <svg className="cs-icon" width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={SOCIAL_PATHS[network] ?? SOCIAL_PATHS.x} />
    </svg>
  );
}
