// colors.js: the two colours of a dealer (Part 5 §9.5). The others are computed, and every text keeps a contrast of at least 4.5 to 1 with its background.
const clamp = (x) => Math.min(1, Math.max(0, x));
const read = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const write = (c) => '#' + c.map((x) => Math.round(clamp(x) * 255).toString(16).padStart(2, '0')).join('');
const linear = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
const luminance = (hex) => { const [r, g, b] = read(hex).map(linear); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** WCAG contrast of two colours, from 1 to 21. */
export const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/** `part` (0 to 1) of `b` in `a`. */
const mix = (a, b, part) => { const x = read(a), y = read(b); return write(x.map((v, i) => v + (y[i] - v) * part)); };
/** `color`, darkened or lightened as little as needed to be read on `background`. */
export function readable(color, background, least = 4.5) {
  const towards = luminance(background) > 0.18 ? '#000000' : '#ffffff';
  for (let t = 0; t <= 1; t += 0.02) { const c = mix(color, towards, t); if (contrast(c, background) >= least) return c; }
  return towards;
}
/**
 * The CSS variables for two colours, and the colours that had to be changed to stay readable.
 * @param {{ primary: string, secondary: string }} colors
 * @returns {{ variables: Record<string, string>, changed: { use: string, from: string, to: string }[] }}
 */
export function brandColors({ primary, secondary }) {
  const paper = '#ffffff', title = readable(primary, paper), accent = readable(secondary, paper), soft = mix(primary, paper, 0.88);
  const on = (c) => (contrast('#ffffff', c) >= contrast('#000000', c) ? '#ffffff' : '#000000');
  return {
    variables: { '--oqf-brand-primary': primary, '--oqf-brand-secondary': secondary, '--oqf-brand-on-primary': on(primary), '--oqf-title-color': title, '--oqf-accent-color': accent, '--oqf-grid-head-bg': soft, '--oqf-brand-on-soft': readable(primary, soft), '--oqf-brand-line': mix(primary, paper, 0.6), '--oqf-brand-stripe': mix(primary, paper, 0.96) },
    changed: [...(title === primary ? [] : [{ use: 'titles', from: primary, to: title }]), ...(accent === secondary ? [] : [{ use: 'prices', from: secondary, to: accent }])],
  };
}
