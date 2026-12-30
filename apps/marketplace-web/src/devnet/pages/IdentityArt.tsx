import { useId } from 'react';

// Each address maps to a distinct wire sculpture. No image URLs or off-chain metadata.
export function IdentityArt({ address }: { address: string }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const seed = Array.from(address).reduce((n, v) => (Math.imul(n, 31) + v.charCodeAt(0)) >>> 0, 0);
  const hue = [81, 168, 244, 29, 190, 303, 132][seed % 7]!;
  const twist = 1 + (seed >> 5 & 3);
  const line = (angle: number) => {
    const xy = (t: number) => {
      const a = angle + twist * t, r = 49 + 17 * Math.cos(a);
      const x = r * Math.cos(t), y = r * Math.sin(t);
      const z = 18 * Math.sin(a) + 15 * Math.sin((2 + seed % 3) * t);
      return x.toFixed(1) + ',' + (y * .68 + z * .77).toFixed(1);
    };
    return Array.from({ length: 97 }, (_, j) => xy(j * Math.PI / 48)).join(' ');
  };
  return <svg viewBox="0 0 320 152" className="identity-art" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <radialGradient id={id + 'bg'}><stop stopColor={'hsl(' + hue + ',58%,21%)'} />
        <stop offset="1" stopColor={'hsl(' + hue + ',24%,9%)'} /></radialGradient>
      <linearGradient id={id + 'line'} x2=".8" y2="1">
        <stop stopColor="#fff"/><stop offset=".35" stopColor={'hsl(' + hue + ',98%,66%)'} />
        <stop offset=".68" stopColor={'hsl(' + (hue + 32) + ',75%,44%)'} /><stop offset="1" stopColor="#f5f7ff"/>
      </linearGradient>
      <pattern id={id + 'dots'} width="14" height="14" patternUnits="userSpaceOnUse">
        <circle cx="7" cy="7" r=".72" fill="#ffffff35" /></pattern>
    </defs>
    <rect width="320" height="152" fill={'url(#' + id + 'bg)'}/>
    <rect width="320" height="152" fill={'url(#' + id + 'dots)'}/>
    <g transform={'translate(160 76) rotate(' + (seed % 125 - 62) + ')'} fill="none">
      <ellipse rx="112" ry="65" stroke="#fff2" strokeWidth=".65" strokeDasharray="2 4"/>
      <circle cx="112" cy="0" r="2.5" fill="#fff9"/>
      <g stroke={'url(#' + id + 'line)'} strokeWidth=".85" opacity=".94">
        {Array.from({length: 26}, (_, i) => <polyline key={i} points={line(i * Math.PI / 13)} />)}
      </g>
    </g>
  </svg>;
}
