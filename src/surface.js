// What a board is drawn on: paper (light) or a blackboard (dark).
//
// Items keep the colours they were drawn in; only how they are shown depends on the
// surface. A colour that would be hard to see on it is shown with its lightness turned
// over, made lighter (or darker) until it reads: black ink becomes white chalk on the
// blackboard, and white chalk becomes dark ink on paper. So a board can change between the
// two at any time and stays readable, and its files are drawn the same way.
//
// Pure, tested headless.

export const SURFACES = ['paper', 'blackboard'];

/**
 * The board's colour, its patterns' (dots, grid, lines), how highlighter mixes in, and the
 * quiet colours of frames (slides: their outline, and their name).
 */
export const LOOK = {
  paper: { fill: '#fcfbf8', dots: '#c3c9d1', grid: '#dfe4ea', lines: '#cfdbe8', blend: 'multiply', frame: '#9aa5b1', label: '#5f6b78' },
  blackboard: { fill: '#1e2b27', dots: '#45534f', grid: '#33423d', lines: '#3c4e57', blend: 'screen', frame: '#6d807a', label: '#a9bab4' },
};

export const lookOf = (surface) => LOOK[surface] ?? LOOK.paper;

const HEX = /^#[0-9a-f]{6}$/i;

const rgbOf = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const hexOf = (rgb) => `#${rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;

/** Relative luminance (WCAG). */
function luminance(hex) {
  const [r, g, b] = rgbOf(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast ratio of two colours (WCAG): 1 to 21. */
export function contrast(a, b) {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function toHsl(hex) {
  const [r, g, b] = rgbOf(hex).map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return [h, s, l];
}

function fromHsl(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return hexOf([f(0) * 255, f(8) * 255, f(4) * 255]);
}

// how much contrast a colour must have to be kept as it is, and how much it is given when not
const RULE = {
  blackboard: { keep: 3, want: 4.5, lightest: 0.94 },
  paper: { keep: 1.35, want: 3, darkest: 0.08 },
};

const memo = new Map();

/** How ink of `color` is shown on `surface`. */
export function inkOn(color, surface) {
  if (typeof color !== 'string' || !HEX.test(color)) return color;
  const key = `${surface}:${color}`;
  let out = memo.get(key);
  if (out) return out;
  const look = lookOf(surface);
  const rule = RULE[surface] ?? RULE.paper;
  out = color;
  if (contrast(color, look.fill) < rule.keep) {
    const [h, s] = toHsl(color);
    let l = 1 - toHsl(color)[2];
    if (surface === 'blackboard') {
      l = Math.min(l, rule.lightest);
      while (contrast(fromHsl(h, s, l), look.fill) < rule.want && l < rule.lightest) l = Math.min(rule.lightest, l + 0.02);
    } else {
      while (contrast(fromHsl(h, s, l), look.fill) < rule.want && l > rule.darkest) l = Math.max(rule.darkest, l - 0.02);
    }
    out = fromHsl(h, s, l);
  }
  if (memo.size > 2000) memo.clear();
  memo.set(key, out);
  return out;
}

/**
 * A highlighter's colour already mixed into the bare surface (multiplied on paper, screened
 * on the blackboard), for drawing where there is nothing beneath it yet: a tile is
 * transparent, and a blend over nothing is just the colour, which on the blackboard would
 * come out darker than over the board itself (and in files).
 */
export function highlightOn(color, surface) {
  if (typeof color !== 'string' || !HEX.test(color)) return color;
  const look = lookOf(surface);
  const f = rgbOf(look.fill);
  return hexOf(rgbOf(color).map((c, i) => (look.blend === 'screen' ? c + f[i] - (c * f[i]) / 255 : (c * f[i]) / 255)));
}
