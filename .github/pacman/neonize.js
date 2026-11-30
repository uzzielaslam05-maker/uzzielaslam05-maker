#!/usr/bin/env node
// Restyles SVGs from abozanona/pacman-contribution-graph into a neon arcade cabinet.
// Supports: pacman, breakout, galaga (auto-detected from the SVG itself).
//  - pixel-art HUD (drawn as shapes, so it never depends on installed fonts)
//  - a live score that counts up as the game eats / breaks / shoots your real contributions
//  - glowing neon colours, light-sweep frame, starfield, scanlines
// Usage: node neonize.js <input.svg> <output.svg> [palette name or number]
const fs = require('fs');

const [, , input, output] = process.argv;
if (!input || !output) {
  console.error('usage: neonize.js <input.svg> <output.svg>');
  process.exit(2);
}

const src = fs.readFileSync(input, 'utf8');
const head = src.match(/<svg\b[^>]*\bwidth="(\d+(?:\.\d+)?)"[^>]*\bheight="(\d+(?:\.\d+)?)"[^>]*>/);
const gameMatch = src.match(/Generated with ([a-z-]+)-contribution-graph/);
const game = gameMatch ? gameMatch[1] : null;
if (!head || !src.trimEnd().endsWith('</svg>') || !['pacman', 'breakout', 'galaga'].includes(game)) {
  console.error(`Unsupported or unrecognised SVG (game: ${game}); leaving it untouched.`);
  process.exit(1);
}
const W = Number(head[1]);
const H = Number(head[2]);
// Loop length = the longest animation duration in the file.
const DUR = Math.max(0, ...[...src.matchAll(/\bdur="(\d+)ms"/g)].map((m) => Number(m[1])));

// ---------------------------------------------------------------- themes
const THEMES = {
  pacman: {
    sweep: ['#00e5ff', '#b13cff'], aura: '#3a1f9e', accent: '#ffe600', ready: 'READY!', level: 'LEVEL 01',
    colors: { '#161b22': '#171355', '#0e4429': '#2a33b8', '#006d32': '#3f5bff', '#26a641': '#00c2ff', '#39d353': '#9bf9ff', '#8b949e': '#8f95ff', '#ffffff': '#7d96ff' },
  },
  breakout: {
    sweep: ['#ff2bd6', '#ffb347'], aura: '#7a1f6e', accent: '#ff9a4d', ready: 'BREAK OUT!', level: 'STAGE 01',
    colors: { '#161b22': '#1a1038', '#0e4429': '#6a2bb8', '#006d32': '#d81b9b', '#26a641': '#ff6a3d', '#39d353': '#ffd84a', '#8b949e': '#c9a6ff', '#aaaaaa': '#c9a6ff' },
  },
  galaga: {
    sweep: ['#00ffa3', '#00b3ff'], aura: '#0a4f5c', accent: '#7dffcf', ready: 'FIGHTER READY', level: 'STAGE 01',
    colors: { '#0e4429': '#16507c', '#006d32': '#1e88e5', '#26a641': '#26e0c2', '#39d353': '#b6ff7a', '#8b949e': '#8fe9ff', '#aaaaaa': '#8fe9ff' },
  },
};

// Pac-Man gets a random neon palette on every run (pass a name/number as argv[4] or
// NEON_PALETTE to force one, handy for testing).
const PALETTES = [
  { name: 'Cyber Blue', sweep: ['#00e5ff', '#b13cff'], aura: '#3a1f9e', empty: '#171355', ramp: ['#2a33b8', '#3f5bff', '#00c2ff', '#9bf9ff'], wall: '#7d96ff', label: '#8f95ff' },
  { name: 'Hot Magenta', sweep: ['#ff2bd6', '#7a3cff'], aura: '#7a1f6e', empty: '#2a0f45', ramp: ['#7b2aa8', '#c026d3', '#ff4fd8', '#ffc2f2'], wall: '#ff7be5', label: '#e59bff' },
  { name: 'Matrix Green', sweep: ['#00ff9d', '#00b3ff'], aura: '#0a5c3a', empty: '#0b2a2e', ramp: ['#0f6b4a', '#12a36b', '#2bff9a', '#b8ffd9'], wall: '#3dffb0', label: '#8fffd0' },
  { name: 'Sunset Orange', sweep: ['#ff7a18', '#ff2e63'], aura: '#7a2a0a', empty: '#2e1414', ramp: ['#8a2f12', '#d9480f', '#ff8a2b', '#ffd27a'], wall: '#ff9a4d', label: '#ffb38f' },
  { name: 'Purple Haze', sweep: ['#b13cff', '#00e5ff'], aura: '#3b1a7a', empty: '#1d1048', ramp: ['#4b2a9e', '#7c4dff', '#b388ff', '#e6d6ff'], wall: '#a78bfa', label: '#c4b5fd' },
  { name: 'Crimson Fire', sweep: ['#ff2e4d', '#ff9a3c'], aura: '#7a0f24', empty: '#2a0f1c', ramp: ['#8a1230', '#d6234a', '#ff5470', '#ffc0cb'], wall: '#ff6b85', label: '#ff9fb2' },
  { name: 'Arctic Mint', sweep: ['#7df9ff', '#5eead4'], aura: '#0d4f5c', empty: '#0c2a3a', ramp: ['#14606e', '#1fa6b8', '#5eead4', '#d5fff7'], wall: '#8ff3ff', label: '#a5f3fc' },
];
function pickPalette() {
  const want = process.argv[4] || process.env.NEON_PALETTE;
  if (want !== undefined && want !== '') {
    const byIndex = PALETTES[Number(want)];
    const byName = PALETTES.find((p) => p.name.toLowerCase() === String(want).toLowerCase());
    if (byIndex || byName) return byIndex || byName;
  }
  return PALETTES[Math.floor(Math.random() * PALETTES.length)];
}

let palette = null;
if (game === 'pacman') {
  palette = pickPalette();
  const r = palette.ramp;
  THEMES.pacman = {
    ...THEMES.pacman,
    sweep: palette.sweep,
    aura: palette.aura,
    label: palette.label,
    colors: { '#161b22': palette.empty, '#0e4429': r[0], '#006d32': r[1], '#26a641': r[2], '#39d353': r[3], '#8b949e': palette.label, '#ffffff': palette.wall },
  };
}
const T = { label: '#8f95ff', ...THEMES[game] };

// ---------------------------------------------------------------- score events
// Each contribution cell animates its fill through colour levels down to "empty".
// Every drop is one hit (pellet eaten / brick broken / enemy shot): +10 points.
const isEmpty = (v) => v === '#161b22' || v === 'transparent';
const hitTimes = [];
for (const m of src.matchAll(/<rect\b[^>]*\bwidth="20"[^>]*>\s*<animate[^>]*?attributeName="fill"[^>]*?values="([^"]*)"[^>]*?keyTimes="([^"]*)"/g)) {
  const vals = m[1].split(';').map((v) => v.trim().toLowerCase());
  const kts = m[2].split(';').map(Number);
  if (vals.length !== kts.length) continue;
  for (let i = 1; i < vals.length; i++) {
    if (!isEmpty(vals[i - 1]) && vals[i] !== vals[i - 1]) hitTimes.push(kts[i]);
  }
}
hitTimes.sort((a, b) => a - b);
const POINTS = 10;

// ---------------------------------------------------------------- pixel font (5x7)
const FONT = {
  '0': '01110 10001 10011 10101 11001 10001 01110', '1': '00100 01100 00100 00100 00100 00100 01110',
  '2': '01110 10001 00001 00010 00100 01000 11111', '3': '11110 00001 00001 01110 00001 00001 11110',
  '4': '00010 00110 01010 10010 11111 00010 00010', '5': '11111 10000 11110 00001 00001 10001 01110',
  '6': '00110 01000 10000 11110 10001 10001 01110', '7': '11111 00001 00010 00100 01000 01000 01000',
  '8': '01110 10001 10001 01110 10001 10001 01110', '9': '01110 10001 10001 01111 00001 00010 01100',
  A: '01110 10001 10001 11111 10001 10001 10001', B: '11110 10001 10001 11110 10001 10001 11110',
  C: '01110 10001 10000 10000 10000 10001 01110', D: '11110 10001 10001 10001 10001 10001 11110',
  E: '11111 10000 10000 11110 10000 10000 11111', F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01110 10001 10000 10111 10001 10001 01111', H: '10001 10001 10001 11111 10001 10001 10001',
  I: '01110 00100 00100 00100 00100 00100 01110', J: '00111 00010 00010 00010 00010 10010 01100',
  K: '10001 10010 10100 11000 10100 10010 10001', L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001', N: '10001 11001 10101 10011 10001 10001 10001',
  O: '01110 10001 10001 10001 10001 10001 01110', P: '11110 10001 10001 11110 10000 10000 10000',
  Q: '01110 10001 10001 10001 10101 10010 01101', R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110', T: '11111 00100 00100 00100 00100 00100 00100',
  U: '10001 10001 10001 10001 10001 10001 01110', V: '10001 10001 10001 10001 10001 01010 00100',
  W: '10001 10001 10001 10101 10101 11011 10001', X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 01010 00100 00100 00100 00100', Z: '11111 00001 00010 00100 01000 10000 11111',
  '!': '00100 00100 00100 00100 00100 00000 00100', ' ': '00000 00000 00000 00000 00000 00000 00000',
};

function pixelPath(text, s) {
  let d = '';
  let x0 = 0;
  for (const ch of text) {
    const rows = (FONT[ch] || FONT[' ']).split(' ');
    rows.forEach((row, y) => {
      for (let x = 0; x < 5; x++) {
        if (row[x] !== '1') continue;
        let run = 1;
        while (row[x + run] === '1') run++;
        d += `M${x0 + x * s} ${y * s}h${run * s}v${s}h${-run * s}z`;
        x += run - 1;
      }
    });
    x0 += 6 * s;
  }
  return { d, w: x0 - s };
}

function pixelText(text, x, y, s, fill, anchor = 'start') {
  const { d, w } = pixelPath(text, s);
  const ox = anchor === 'middle' ? x - w / 2 : anchor === 'end' ? x - w : x;
  return `<path transform="translate(${ox},${y})" d="${d}" fill="${fill}" shape-rendering="crispEdges"/>`;
}

// ---------------------------------------------------------------- restyle the original
let inner = src.slice(head.index + head[0].length, src.lastIndexOf('</svg>'));
inner = inner.replace(/<rect width="100%" height="100%" fill="#[0-9a-fA-F]{6}"\s*\/>/, '');
inner = inner.replace(/<desc>[\s\S]*?<\/desc>/, '');

// Cell shapes: pacman gets round pellets, breakout/galaga get slightly inset tiles.
inner = inner.replace(
  /<rect( id="c-\d+-\d+")? x="(-?[\d.]+)" y="(-?[\d.]+)" width="20" height="20" rx="\d+"/g,
  (_, id, x, y) => (game === 'pacman'
    ? `<rect${id || ''} x="${Number(x) + 3}" y="${Number(y) + 3}" width="14" height="14" rx="7"`
    : `<rect${id || ''} x="${Number(x) + 1}" y="${Number(y) + 1}" width="18" height="18" rx="4"`),
);

inner = inner.replace(/#[0-9a-fA-F]{6}\b/g, (c) => T.colors[c.toLowerCase()] || c);
inner = inner.replace(/<text /g, '<text font-family="ui-monospace,Menlo,Consolas,monospace" ');

if (game === 'pacman') {
  // One glow filter over the whole maze (a single group is far cheaper than per-wall filters).
  const wallRe = /<rect id="w[hv]-[^>]*><\/rect>/g;
  const walls = [...inner.matchAll(wallRe)];
  if (walls.length) {
    const a = walls[0].index;
    const last = walls[walls.length - 1];
    const b = last.index + last[0].length;
    if (inner.slice(a, b).replace(wallRe, '').replace(/\s+/g, '') === '') {
      inner = `${inner.slice(0, a)}<g filter="url(#neonBlue)">${inner.slice(a, b)}</g>${inner.slice(b)}`;
    }
  }
  inner = inner.replace('<path id="pacman"', '<path id="pacman" filter="url(#glowSoft)"');
}

if (game === 'breakout') {
  inner = inner.replace(/<rect id="paddle"([^>]*?)fill="#[0-9a-fA-F]{6}"/, '<rect id="paddle"$1fill="url(#paddleGrad)" filter="url(#glowSoft)"');
  inner = inner.replace(/<circle id="ball"([^>]*?)fill="#[0-9a-fA-F]{6}" stroke="#[0-9a-fA-F]{6}"/, '<circle id="ball"$1fill="#ffffff" stroke="#7df9ff" filter="url(#glowSoft)"');
}

if (game === 'galaga') {
  // The action embeds the same two sprites hundreds of times (~1 MB). Define each once and <use> it.
  const sprites = new Map();
  inner = inner.replace(/<image\b([^>]*)>([\s\S]*?)<\/image>/g, (whole, attrs, kids) => {
    const href = attrs.match(/\bhref="(data:[^"]+)"/);
    const w = attrs.match(/\bwidth="([\d.]+)"/);
    const h = attrs.match(/\bheight="([\d.]+)"/);
    if (!href || !w || !h) return whole;
    const key = `${href[1]}|${w[1]}|${h[1]}`;
    if (!sprites.has(key)) sprites.set(key, { id: `spr${sprites.size}`, uri: href[1], w: w[1], h: h[1] });
    const sp = sprites.get(key);
    const rest = attrs.replace(/\bhref="[^"]*"/, '').replace(/\bpreserveAspectRatio="[^"]*"/, '');
    return `<use${rest} href="#${sp.id}">${kids}</use>`;
  });
  const defs = [...sprites.values()]
    .map((sp) => `<symbol id="${sp.id}" viewBox="0 0 ${sp.w} ${sp.h}"><image width="${sp.w}" height="${sp.h}" href="${sp.uri}"/></symbol>`)
    .join('');
  inner = `<defs>${defs}</defs>${inner}`;
}

// ---------------------------------------------------------------- layout
const PX = 24, TOP = 70, BOT = 50;
const NW = W + PX * 2;
const NH = H + TOP + BOT;
const blinkAnim = '<animate attributeName="opacity" values="1;0" keyTimes="0;0.5" dur="1.2s" calcMode="discrete" repeatCount="indefinite"/>';

// ---------------------------------------------------------------- live score
const DIGITS = 6;
const S = 3;
const ADV = 6 * S;
const scoreW = DIGITS * ADV - S;
const total = hitTimes.length * POINTS;
const pad = (n) => String(n).padStart(DIGITS, '0').slice(-DIGITS);

const steps = [];
{
  let score = 0;
  for (const t of hitTimes) {
    score += POINTS;
    if (steps.length && steps[steps.length - 1][0] === t) steps[steps.length - 1][1] = score;
    else steps.push([t, score]);
  }
}
const startScore = steps.length && steps[0][0] <= 0 ? steps.shift()[1] : 0;

const fmt = (t) => Number(t.toFixed(6)).toString();
function scoreDigits(x, y, fill) {
  let out = '';
  for (let p = 0; p < DIGITS; p++) {
    const px = x + p * ADV;
    const timeline = [[0, pad(startScore)[p]]];
    for (const [t, sc] of steps) {
      const dgt = pad(sc)[p];
      if (dgt !== timeline[timeline.length - 1][1]) timeline.push([t, dgt]);
    }
    if (timeline.length === 1 || !DUR) {
      out += `<use href="#g${timeline[0][1]}" x="${px}" y="${y}" fill="${fill}"/>`;
      continue;
    }
    for (let d = 0; d <= 9; d++) {
      const ds = String(d);
      if (!timeline.some(([, v]) => v === ds)) continue;
      const kt = timeline.map(([t]) => fmt(t)).join(';');
      const vals = timeline.map(([, v]) => (v === ds ? 'visible' : 'hidden')).join(';');
      out += `<use href="#g${d}" x="${px}" y="${y}" fill="${fill}" visibility="${timeline[0][1] === ds ? 'visible' : 'hidden'}">`
        + `<animate attributeName="visibility" dur="${DUR}ms" repeatCount="indefinite" calcMode="discrete" keyTimes="${kt}" values="${vals}"/></use>`;
    }
  }
  return out;
}
const glyphDefs = Array.from({ length: 10 }, (_, d) => `<path id="g${d}" d="${pixelPath(String(d), S).d}" shape-rendering="crispEdges"/>`).join('');

// ---------------------------------------------------------------- starfield (deterministic)
let seed = 7;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
let stars = '';
for (let i = 0; i < 46; i++) {
  const inTop = i % 2 === 0;
  const x = 14 + rnd() * (NW - 28);
  const y = inTop ? 8 + rnd() * (TOP - 14) : NH - BOT + 4 + rnd() * (BOT - 12);
  const r = (0.5 + rnd() * 0.8).toFixed(2);
  const dur = (2 + rnd() * 3).toFixed(1);
  const col = rnd() > 0.7 ? '#ff9bf0' : '#9bd8ff';
  stars += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" fill="${col}" opacity="0.5">`
    + `<animate attributeName="opacity" values="0.15;0.85;0.15" dur="${dur}s" begin="-${(rnd() * 4).toFixed(1)}s" repeatCount="indefinite"/></circle>`;
}

// ---------------------------------------------------------------- lives icons (per game)
const botY = H + TOP + BOT / 2 - 1;
function lives() {
  let out = '';
  for (let i = 0; i < 3; i++) {
    const cx = PX + 8 + i * 20;
    if (game === 'pacman') {
      const R = 7, c = (R * Math.cos(Math.PI / 6)).toFixed(2), s = (R * Math.sin(Math.PI / 6)).toFixed(2);
      out += `<path d="M${cx} ${botY}L${cx + Number(c)} ${botY + Number(s)}A${R} ${R} 0 1 1 ${cx + Number(c)} ${botY - Number(s)}Z" fill="#ffe600"/>`;
    } else if (game === 'breakout') {
      out += `<rect x="${cx - 8}" y="${botY - 2.5}" width="16" height="5" rx="2.5" fill="url(#paddleGrad)"/>`;
    } else {
      out += `<path d="M${cx} ${botY - 8}L${cx + 6} ${botY + 6}L${cx} ${botY + 3}L${cx - 6} ${botY + 6}Z" fill="#dfe7ff"/><rect x="${cx - 1}" y="${botY - 2}" width="2" height="5" fill="#ff4d4d"/>`;
    }
  }
  return out;
}

const out = `<svg xmlns="http://www.w3.org/2000/svg" width="${NW}" height="${NH}" viewBox="0 0 ${NW} ${NH}">
<title>${game} playing on my GitHub contributions</title>
<defs>
  ${glyphDefs}
  <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#0b0730"/><stop offset="0.55" stop-color="#05021a"/><stop offset="1" stop-color="#03010d"/>
  </linearGradient>
  <radialGradient id="aura" cx="50%" cy="52%" r="60%">
    <stop offset="0" stop-color="${T.aura}" stop-opacity="0.4"/><stop offset="1" stop-color="${T.aura}" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="vig" cx="50%" cy="50%" r="75%">
    <stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.55"/>
  </radialGradient>
  <linearGradient id="sweep" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${NW}" y2="0" spreadMethod="repeat">
    <stop offset="0" stop-color="${T.sweep[0]}"/><stop offset="0.5" stop-color="${T.sweep[1]}"/><stop offset="1" stop-color="${T.sweep[0]}"/>
    <animateTransform attributeName="gradientTransform" type="translate" from="0 0" to="${NW} 0" dur="7s" repeatCount="indefinite"/>
  </linearGradient>
  <linearGradient id="paddleGrad" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="#00e5ff"/><stop offset="1" stop-color="#b13cff"/>
  </linearGradient>
  <pattern id="scan" width="4" height="4" patternUnits="userSpaceOnUse">
    <rect width="4" height="1" y="3" fill="#000" opacity="0.30"/>
  </pattern>
  <filter id="neonBlue" x="-3%" y="-15%" width="106%" height="130%">
    <feGaussianBlur in="SourceGraphic" stdDeviation="2.6" result="b"/>
    <feMerge><feMergeNode in="b"/><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
  </filter>
  <filter id="glowSoft" x="-60%" y="-60%" width="220%" height="220%">
    <feGaussianBlur in="SourceGraphic" stdDeviation="3" result="b"/>
    <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
  </filter>
  <filter id="glowText" x="-20%" y="-60%" width="140%" height="220%">
    <feGaussianBlur in="SourceGraphic" stdDeviation="1.4" result="b"/>
    <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
  </filter>
</defs>
<rect width="${NW}" height="${NH}" rx="20" fill="url(#bg)"/>
<rect width="${NW}" height="${NH}" rx="20" fill="url(#aura)"/>
${stars}
<rect x="2" y="2" width="${NW - 4}" height="${NH - 4}" rx="18" fill="none" stroke="url(#sweep)" stroke-width="2.5" filter="url(#neonBlue)"/>
<rect x="10" y="10" width="${NW - 20}" height="${NH - 20}" rx="12" fill="none" stroke="${T.sweep[0]}" stroke-width="1" opacity="0.35"/>
<g filter="url(#glowText)">
  <g>${pixelText('1UP', PX, 14, 2, '#ff3b3b')}${blinkAnim}</g>
  ${pixelText('HIGH SCORE', NW / 2, 14, 2, '#ffffff', 'middle')}
  ${pixelText('CREDIT 01', NW - PX, 14, 2, T.label, 'end')}
  ${scoreDigits(PX, 38, '#ffffff')}
  ${pixelText(pad(total), NW / 2 - scoreW / 2, 38, S, '#ffe600')}
</g>
<rect x="${PX - 8}" y="${TOP - 8}" width="${W + 16}" height="${H + 16}" rx="12" fill="#04011a" fill-opacity="0.6" stroke="${T.sweep[0]}" stroke-opacity="0.35"/>
<g transform="translate(${PX},${TOP})">${inner}</g>
${lives()}
<g filter="url(#glowText)">
  <g>${pixelText(T.ready, NW / 2, botY - 10, 3, T.accent, 'middle')}${blinkAnim}</g>
  ${pixelText(T.level, NW - PX, botY - 7, 2, T.label, 'end')}
</g>
<rect width="${NW}" height="${NH}" rx="20" fill="url(#scan)" pointer-events="none"/>
<rect width="${NW}" height="${NH}" rx="20" fill="url(#vig)" pointer-events="none"/>
</svg>
`;

fs.writeFileSync(output, out);
console.log(`${game}${palette ? ` [${palette.name}]` : ''}: ${output} (${NW}x${NH}, ${(out.length / 1024).toFixed(0)} KB, ${hitTimes.length} hits, final score ${total})`);
