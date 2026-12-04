import type { ReactElement } from 'react';

/**
 * Illustrated placeholders. They stand in for the campaign's own photos in
 * templates, previews and this gallery, and they recolor with the theme. They
 * are deliberately silhouettes: we never generate images of people.
 *
 * Keys: `placeholder:<name>`; logos are `placeholder:logo:<Org name>`.
 */

type Art = () => ReactElement;

const Sky = ({ id }: { id: string }) => (
  <>
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" className="ph-stop-b" />
        <stop offset="1" className="ph-stop-d" />
      </linearGradient>
    </defs>
    <rect width="800" height="600" fill={`url(#${id})`} />
  </>
);

const portrait: Art = () => (
  <svg viewBox="0 0 400 500" preserveAspectRatio="xMidYMid slice">
    <rect width="400" height="500" className="ph-alt" />
    <circle cx="300" cy="120" r="150" className="ph-b" fillOpacity=".18" />
    <circle cx="80" cy="430" r="120" className="ph-a" fillOpacity=".35" />
    <path d="M40 500c8-92 70-140 160-140s152 48 160 140Z" className="ph-d" />
    <path d="M165 362 200 430l35-68Z" className="ph-s" />
    <path d="M186 368 200 470l14-102-14 12Z" className="ph-a" />
    <rect x="176" y="300" width="48" height="70" rx="20" className="ph-d" />
    <ellipse cx="200" cy="232" rx="70" ry="86" className="ph-d" />
    <path d="M132 214c0-58 32-92 70-92 44 0 70 34 70 84-14-22-40-40-72-40-30 0-52 18-68 48Z" className="ph-i" fillOpacity=".55" />
    <path d="M262 190c10 30 10 70-8 104" className="ph-sk" strokeOpacity=".5" strokeWidth="5" fill="none" />
  </svg>
);

const cutout: Art = () => (
  <svg viewBox="0 0 400 500" preserveAspectRatio="xMidYMax meet">
    <path d="M30 500c8-96 74-146 170-146s162 50 170 146Z" className="ph-d" />
    <path d="M160 356 200 432l40-76Z" className="ph-s" />
    <path d="M186 362 200 480l14-118-14 14Z" className="ph-a" />
    <rect x="174" y="292" width="52" height="74" rx="22" className="ph-d" />
    <ellipse cx="200" cy="222" rx="74" ry="90" className="ph-d" />
    <path d="M128 204c0-60 34-96 74-96 46 0 72 36 72 88-14-24-42-42-74-42-32 0-56 20-72 50Z" className="ph-i" fillOpacity=".55" />
    <path d="M266 180c10 32 10 74-8 108" className="ph-sk" strokeOpacity=".5" strokeWidth="5" fill="none" />
  </svg>
);

const heads = (n: number, y: number, r: number, spread: number, seed: number) =>
  Array.from({ length: n }, (_, i) => {
    const x = (i + 0.5) * (800 / n) + (((i * 37 + seed) % 11) - 5) * spread;
    const dy = ((i * 53 + seed) % 7) * 3;
    return (
      <g key={i}>
        <circle cx={x} cy={y + dy} r={r} />
        <path d={`M${x - r * 1.9} ${y + dy + r * 4}c0-${r * 2.2} ${r * 0.8}-${r * 2.9} ${r * 1.9}-${r * 2.9}s${r * 1.9} ${r * 0.7} ${r * 1.9} ${r * 2.9}Z`} />
      </g>
    );
  });

const rally: Art = () => (
  <svg viewBox="0 0 800 600" preserveAspectRatio="xMidYMid slice">
    <Sky id="ph-rally" />
    <circle cx="610" cy="170" r="90" className="ph-a" fillOpacity=".9" />
    <g className="ph-s" fillOpacity=".12">{heads(9, 330, 22, 4, 3)}</g>
    <rect x="120" y="230" width="120" height="70" className="ph-a" transform="rotate(-6 180 265)" />
    <rect x="178" y="292" width="6" height="80" className="ph-i" fillOpacity=".7" />
    <rect x="470" y="250" width="140" height="64" className="ph-s" transform="rotate(5 540 282)" />
    <rect x="536" y="310" width="6" height="70" className="ph-i" fillOpacity=".7" />
    <rect x="320" y="210" width="110" height="60" className="ph-b" transform="rotate(-3 375 240)" />
    <rect x="372" y="268" width="6" height="80" className="ph-i" fillOpacity=".7" />
    <g className="ph-d">{heads(7, 420, 30, 6, 11)}</g>
    <g className="ph-i">{heads(5, 500, 40, 8, 29)}</g>
    <rect y="560" width="800" height="40" className="ph-i" />
  </svg>
);

const hills: Art = () => (
  <svg viewBox="0 0 800 600" preserveAspectRatio="xMidYMid slice">
    <rect width="800" height="600" className="ph-alt" />
    <circle cx="560" cy="210" r="80" className="ph-a" />
    <path d="M0 330c120-60 230-70 360-20s260 40 440-30v320H0Z" className="ph-b" fillOpacity=".35" />
    <path d="M0 400c140-50 260-40 400 10s250 30 400-20v210H0Z" className="ph-b" fillOpacity=".65" />
    <path d="M0 470c160-40 300-20 430 20s240 20 370-10v120H0Z" className="ph-d" />
    <g className="ph-d">
      <path d="M150 400l14-50 14 50Z" />
      <path d="M180 410l18-64 18 64Z" />
      <path d="M640 380l12-44 12 44Z" />
    </g>
    <path d="M330 600c40-60 90-100 150-130" className="ph-sk-s" strokeWidth="10" strokeOpacity=".35" fill="none" />
  </svg>
);

const mainstreet: Art = () => (
  <svg viewBox="0 0 800 600" preserveAspectRatio="xMidYMid slice">
    <rect width="800" height="600" className="ph-alt" />
    <circle cx="140" cy="130" r="56" className="ph-a" fillOpacity=".8" />
    {[
      [20, 190, 170, 'ph-b'],
      [190, 150, 140, 'ph-d'],
      [330, 210, 160, 'ph-b'],
      [490, 170, 150, 'ph-d'],
      [640, 230, 160, 'ph-b'],
    ].map(([x, top, w, cls], i) => (
      <g key={i}>
        <rect x={x as number} y={top as number} width={w as number} height={600 - (top as number)} className={cls as string} fillOpacity={cls === 'ph-b' ? 0.75 : 1} />
        <rect x={(x as number) + 14} y={(top as number) + 30} width={(w as number) - 28} height="10" className="ph-s" fillOpacity=".25" />
        {[0, 1].map((r) =>
          [0, 1, 2].map((c) => (
            <rect key={`${r}${c}`} x={(x as number) + 18 + c * (((w as number) - 36) / 3)} y={(top as number) + 60 + r * 60} width={((w as number) - 60) / 3} height="36" className="ph-s" fillOpacity=".55" />
          ))
        )}
        <path d={`M${x} 430h${w}l-12 34H${(x as number) + 12}Z`} className={i % 2 ? 'ph-a' : 'ph-s'} />
        <rect x={(x as number) + 20} y="464" width={(w as number) - 40} height="96" className="ph-s" fillOpacity=".3" />
      </g>
    ))}
    <rect y="560" width="800" height="40" className="ph-i" />
  </svg>
);

const dome: Art = () => (
  <svg viewBox="0 0 800 600" preserveAspectRatio="xMidYMid slice">
    <Sky id="ph-dome" />
    <g className="ph-s" fillOpacity=".92">
      <rect x="390" y="70" width="20" height="40" />
      <path d="M300 250c0-80 45-140 100-140s100 60 100 140Z" />
      <rect x="280" y="250" width="240" height="30" />
      <rect x="160" y="300" width="480" height="24" />
      <path d="M150 300h500l-250-60Z" />
      {Array.from({ length: 9 }, (_, i) => (
        <rect key={i} x={182 + i * 52} y="330" width="20" height="150" />
      ))}
      <rect x="140" y="480" width="520" height="22" />
      <rect x="110" y="502" width="580" height="22" />
      <rect x="80" y="524" width="640" height="22" />
    </g>
    <rect y="546" width="800" height="54" className="ph-i" fillOpacity=".7" />
  </svg>
);

const meeting: Art = () => (
  <svg viewBox="0 0 800 600" preserveAspectRatio="xMidYMid slice">
    <rect width="800" height="600" className="ph-alt" />
    <rect x="80" y="70" width="640" height="200" className="ph-b" />
    <rect x="120" y="110" width="300" height="26" className="ph-s" fillOpacity=".9" />
    <rect x="120" y="150" width="200" height="16" className="ph-s" fillOpacity=".5" />
    <rect x="600" y="100" width="80" height="140" className="ph-a" />
    <rect x="360" y="280" width="80" height="120" className="ph-d" />
    <circle cx="400" cy="250" r="26" className="ph-d" />
    <g className="ph-b" fillOpacity=".55">{heads(8, 430, 26, 3, 5)}</g>
    <g className="ph-d">{heads(6, 500, 34, 5, 17)}</g>
  </svg>
);

const neighborhood: Art = () => (
  <svg viewBox="0 0 800 600" preserveAspectRatio="xMidYMid slice">
    <rect width="800" height="600" className="ph-alt" />
    <circle cx="660" cy="120" r="60" className="ph-a" />
    <path d="M0 470h800v130H0Z" className="ph-b" fillOpacity=".5" />
    {[60, 250, 440, 620].map((x, i) => (
      <g key={x}>
        <rect x={x} y={290 - (i % 2) * 30} width="150" height={200 + (i % 2) * 30} className={i % 2 ? 'ph-d' : 'ph-b'} />
        <path d={`M${x - 16} ${296 - (i % 2) * 30}l91-80 91 80Z`} className={i % 2 ? 'ph-a' : 'ph-d'} />
        <rect x={x + 58} y="410" width="34" height="80" className="ph-s" fillOpacity=".85" />
        <rect x={x + 18} y={330 - (i % 2) * 20} width="34" height="34" className="ph-s" fillOpacity=".6" />
        <rect x={x + 98} y={330 - (i % 2) * 20} width="34" height="34" className="ph-s" fillOpacity=".6" />
      </g>
    ))}
    <rect x="0" y="490" width="800" height="14" className="ph-s" fillOpacity=".5" />
  </svg>
);

const map: Art = () => (
  <svg viewBox="0 0 800 600" preserveAspectRatio="xMidYMid slice">
    <rect width="800" height="600" className="ph-alt" />
    <path d="M-20 420C120 380 180 460 300 420s180-160 300-150 160 60 240 30" className="ph-sk-b" strokeOpacity=".35" strokeWidth="26" fill="none" />
    <g className="ph-sk-i" strokeOpacity=".16" strokeWidth="6" fill="none">
      <path d="M0 150h800M0 300h800M200 0v600M420 0v600M640 0v600" />
      <path d="M0 40 800 560M120 600 700 0" />
    </g>
    <path d="M110 110 360 70l230 50 120 150-40 220-260 50-230-40-90-180Z" className="ph-b" fillOpacity=".08" />
    <path d="M110 110 360 70l230 50 120 150-40 220-260 50-230-40-90-180Z" className="ph-sk-b" strokeWidth="4" strokeDasharray="14 10" fill="none" />
  </svg>
);

const SHAPES = ['circle', 'shield', 'square', 'hex'] as const;
function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** A neutral monogram badge, used where an organization's real logo will go. */
export function LogoMark({ name }: { name: string }) {
  const h = hash(name);
  const shape = SHAPES[h % SHAPES.length];
  const initials = name
    .split(/\s+/)
    .filter((w) => /^[A-Z]/.test(w))
    .slice(0, 3)
    .map((w) => w[0])
    .join('');
  const tone = h % 3 === 0 ? 'ph-b' : h % 3 === 1 ? 'ph-d' : 'ph-i';
  return (
    <svg viewBox="0 0 120 120" className="cs-logomark" role="img" aria-label={name}>
      {shape === 'circle' && <circle cx="60" cy="60" r="54" className={tone} />}
      {shape === 'shield' && <path d="M60 6 108 22v36c0 30-20 50-48 58C32 108 12 88 12 58V22Z" className={tone} />}
      {shape === 'square' && <rect x="8" y="8" width="104" height="104" rx="18" className={tone} />}
      {shape === 'hex' && <path d="M60 4 108 32v56L60 116 12 88V32Z" className={tone} />}
      <circle cx="60" cy="60" r="40" className="ph-sk-s" strokeOpacity=".5" strokeWidth="2" fill="none" />
      <text x="60" y="61" textAnchor="middle" dominantBaseline="central" className="ph-s cs-logomark-text">
        {initials || name.slice(0, 2).toUpperCase()}
      </text>
    </svg>
  );
}

const shirt: Art = () => (
  <svg viewBox="0 0 400 400" preserveAspectRatio="xMidYMid slice">
    <rect width="400" height="400" className="ph-alt" />
    <path d="M140 70 90 90 40 150l45 35 25-25v190h180V160l25 25 45-35-50-60-50-20c-5 25-30 40-60 40s-55-15-60-40Z" className="ph-b" />
    <rect x="150" y="190" width="100" height="40" className="ph-s" fillOpacity=".9" />
    <rect x="165" y="240" width="70" height="10" className="ph-a" />
  </svg>
);
const cap: Art = () => (
  <svg viewBox="0 0 400 400" preserveAspectRatio="xMidYMid slice">
    <rect width="400" height="400" className="ph-alt" />
    <path d="M90 240c0-80 50-130 120-130s110 50 110 120Z" className="ph-d" />
    <path d="M60 240h280c20 0 30 14 10 24-50 24-140 30-200 20-60-8-110-22-90-44Z" className="ph-d" />
    <rect x="160" y="160" width="90" height="34" rx="6" className="ph-a" />
  </svg>
);
const sign: Art = () => (
  <svg viewBox="0 0 400 400" preserveAspectRatio="xMidYMid slice">
    <rect width="400" height="400" className="ph-alt" />
    <rect x="70" y="70" width="260" height="170" className="ph-b" />
    <rect x="100" y="110" width="200" height="34" className="ph-s" />
    <rect x="130" y="160" width="140" height="18" className="ph-a" />
    <rect x="120" y="240" width="8" height="110" className="ph-i" fillOpacity=".6" />
    <rect x="272" y="240" width="8" height="110" className="ph-i" fillOpacity=".6" />
    <rect y="340" width="400" height="60" className="ph-b" fillOpacity=".3" />
  </svg>
);
const mug: Art = () => (
  <svg viewBox="0 0 400 400" preserveAspectRatio="xMidYMid slice">
    <rect width="400" height="400" className="ph-alt" />
    <path d="M270 160h20a40 40 0 0 1 0 80h-20" className="ph-sk-a" strokeWidth="18" fill="none" />
    <rect x="110" y="120" width="170" height="190" rx="16" className="ph-a" />
    <rect x="140" y="180" width="110" height="30" className="ph-d" />
    <rect x="160" y="222" width="70" height="12" className="ph-d" fillOpacity=".5" />
  </svg>
);

const ART: Record<string, Art> = {
  portrait,
  cutout,
  rally,
  hills,
  mainstreet,
  dome,
  meeting,
  neighborhood,
  map,
  shirt,
  cap,
  sign,
  mug,
};

export const PLACEHOLDER_PREFIX = 'placeholder:';
export const isPlaceholder = (src: string) => src.startsWith(PLACEHOLDER_PREFIX);

export function Placeholder({ src }: { src: string }) {
  const key = src.slice(PLACEHOLDER_PREFIX.length);
  if (key.startsWith('logo:')) return <LogoMark name={key.slice(5)} />;
  const Art = ART[key] ?? hills;
  return <Art />;
}
