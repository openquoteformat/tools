// Clean-room pictograms drawn from the `visual` of a configured item (profiles: window, door, roller-shutter, screen, pergola).
// Pure functions returning SVG markup (a string); every number is computed here and every colour is checked, so the markup is safe to inject.
// The opening symbols follow the usual drawing convention: the apex of a dashed triangle points to the hinge.
import { colourOf } from './colour.js';

const safe = (c, fallback) => { const x = colourOf(c); return /^#[0-9a-f]{3,6}$/i.test(x ?? '') ? x : fallback; };
const n = (x) => Math.round(x * 10) / 10;
const INK = 'currentColor';
/** Black or white, whichever reads on this colour (a dark frame needs light marks). */
function onColour(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return INK;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b < 110 ? '#f4f7fb' : INK;
}

/** A sash of size w x h at (x, y): frame, glass and the symbol of the opening. */
function leaf(x, y, w, h, { opening = 'fixed', hinge = 'left', frame, glass, sw = 2, open = 0 }) {
  const f = Math.max(sw * 2.2, Math.min(w, h) * 0.08);
  const gx = x + f, gy = y + f, gw = w - 2 * f, gh = h - 2 * f;
  const out = [`<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="1.5" fill="${frame}" stroke="${INK}" stroke-width="${sw}"/>`,
    `<rect x="${n(gx)}" y="${n(gy)}" width="${n(gw)}" height="${n(gh)}" fill="${glass}" stroke="${INK}" stroke-width="${sw * 0.6}" opacity="1"/>`];
  const dash = `fill="none" stroke="${INK}" stroke-width="${sw * 0.7}" stroke-dasharray="${sw * 2.2} ${sw * 1.6}" stroke-linejoin="round"`;
  const left = hinge === 'left';
  const mx = gx + gw / 2, my = gy + gh / 2;
  const turn = () => { // apex at the middle of the hinge side, base on the free side
    const hx = left ? gx : gx + gw, fx = left ? gx + gw : gx;
    out.push(`<path d="M${n(fx)} ${n(gy)} L${n(hx)} ${n(my)} L${n(fx)} ${n(gy + gh)}" ${dash}/>`);
  };
  const tilt = () => out.push(`<path d="M${n(gx)} ${n(gy)} L${n(mx)} ${n(gy + gh)} L${n(gx + gw)} ${n(gy)}" ${dash}/>`);
  if (opening === 'casement') turn();
  else if (opening === 'tilt-turn') { turn(); tilt(); }
  else if (opening === 'tilt') tilt();
  else if (opening === 'sliding') {
    const dir = left ? -1 : 1, ax = mx - dir * gw * 0.22, bx = mx + dir * gw * 0.22;
    out.push(`<path d="M${n(ax)} ${n(my)} H${n(bx)} M${n(bx - dir * sw * 3)} ${n(my - sw * 2.4)} L${n(bx)} ${n(my)} L${n(bx - dir * sw * 3)} ${n(my + sw * 2.4)}" fill="none" stroke="${INK}" stroke-width="${sw * 0.9}" stroke-linecap="round" stroke-linejoin="round"/>`);
  } else if (opening === 'fixed') {
    out.push(`<path d="M${n(gx)} ${n(gy)} L${n(gx + gw)} ${n(gy + gh)} M${n(gx + gw)} ${n(gy)} L${n(gx)} ${n(gy + gh)}" fill="none" stroke="${INK}" stroke-width="${sw * 0.5}" opacity=".55"/>`);
  }
  if (opening !== 'fixed' && opening !== 'sliding') { // the handle, on the free side
    const hx = left ? x + w - f / 2 : x + f / 2;
    out.push(`<rect x="${n(hx - sw * 0.7)}" y="${n(y + h * 0.5 - sw * 3)}" width="${n(sw * 1.4)}" height="${n(sw * 6)}" rx="${n(sw * 0.7)}" fill="${onColour(frame)}"/>`);
  }
  return out.join('');
}

const wrap = (vbw, vbh, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(vbw)} ${n(vbh)}" fill="none" role="img">${body}</svg>`;

/** Scale a real size (mm) into a box of `max` units on its longest side, keeping the ratio. */
function fit(width, height, max) {
  const w = Number(width) > 0 ? Number(width) : 1000, h = Number(height) > 0 ? Number(height) : 1000;
  const k = max / Math.max(w, h);
  return { w: Math.max(max * 0.28, w * k), h: Math.max(max * 0.28, h * k) };
}

function windowOrDoor(v, size) {
  const frame = safe(v.exteriorColor ?? v.interiorColor, '#f4f6f8');
  const frosted = v.glazing?.frosted === true;
  const glass = frosted ? '#e4e9f1' : '#dbe8f7';
  const { w, h } = fit(v.width, v.height, size);
  const leaves = Array.isArray(v.leaves) && v.leaves.length ? v.leaves : [{ opening: String(v.type).startsWith('window/sliding') ? 'sliding' : v.type === 'window/fixed' ? 'fixed' : 'casement', hinge: 'left' }];
  const pad = 6, lw = w / leaves.length;
  const body = [`<rect x="${pad - 2}" y="${pad - 2}" width="${n(w + 4)}" height="${n(h + 4)}" rx="2" fill="${frame}" stroke="${INK}" stroke-width="2.4"/>`];
  leaves.forEach((l, i) => body.push(leaf(pad + i * lw + 1.5, pad + 1.5, lw - 3, h - 3, { opening: l.opening, hinge: l.hinge, frame, glass, sw: 1.8 })));
  return wrap(w + pad * 2, h + pad * 2, body.join(''));
}

function door(v, size) {
  const frame = safe(v.exteriorColor ?? v.interiorColor, '#e4ecfb');
  const { w, h } = fit(v.width, v.height, size);
  const pad = 6, glazed = v.panel && v.panel !== 'plain' || (v.glazing && v.panel !== 'plain' && v.panel !== undefined);
  const left = v.hinge !== 'right';
  const mark = onColour(frame);
  const body = [`<rect x="${pad - 2}" y="${pad - 2}" width="${n(w + 4)}" height="${n(h + 4)}" rx="2" fill="${frame}" stroke="${INK}" stroke-width="2.4"/>`,
    `<rect x="${pad + w * 0.1}" y="${pad + h * 0.06}" width="${n(w * 0.8)}" height="${n(h * 0.88)}" fill="${frame}" stroke="${mark}" stroke-width="1.2" opacity=".8"/>`];
  if (glazed) body.push(`<rect x="${pad + w * 0.25}" y="${pad + h * 0.12}" width="${n(w * 0.5)}" height="${n(h * 0.3)}" rx="2" fill="#dbe8f7" stroke="${INK}" stroke-width="1.2"/>`);
  // the swing: a dashed triangle with its apex on the hinge side
  const hx = left ? pad : pad + w, fx = left ? pad + w : pad;
  body.push(`<path d="M${n(fx)} ${n(pad)} L${n(hx)} ${n(pad + h / 2)} L${n(fx)} ${n(pad + h)}" fill="none" stroke="${mark}" stroke-width="1.3" stroke-dasharray="4 3"/>`);
  body.push(`<circle cx="${n(left ? pad + w * 0.84 : pad + w * 0.16)}" cy="${n(pad + h * 0.52)}" r="${n(Math.max(2, w * 0.03))}" fill="${mark}"/>`);
  return wrap(w + pad * 2, h + pad * 2, body.join(''));
}

function shutter(v, size) {
  const slat = safe(v.slatColor, '#e6ebf2'), box = safe(v.box?.color, '#cfd8e6');
  const { w, h } = fit(v.width, v.height, size);
  const pad = 6, bh = Math.max(8, h * 0.16), open = Math.max(0, Math.min(1, Number(v.open) || 0));
  const body = [`<rect x="${pad}" y="${pad}" width="${n(w)}" height="${n(bh)}" rx="3" fill="${box}" stroke="${INK}" stroke-width="2"/>`];
  const ch = (h - bh) * (1 - open);
  const step = 5;
  for (let y = pad + bh; y < pad + bh + ch - 1; y += step) body.push(`<rect x="${pad + 3}" y="${n(y)}" width="${n(w - 6)}" height="${step - 1}" fill="${slat}" stroke="${INK}" stroke-width=".9"/>`);
  body.push(`<path d="M${pad} ${pad + bh} V${n(pad + h)} M${n(pad + w)} ${pad + bh} V${n(pad + h)}" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/>`);
  return wrap(w + pad * 2, h + pad * 2, body.join(''));
}

function screen(v, size) {
  const fabric = '#cdd5e1', box = safe(v.box_color ?? v.boxColor, '#aeb9cb');
  const { w, h } = fit(v.width, v.height, size);
  const pad = 6;
  const body = [`<rect x="${pad}" y="${pad}" width="${n(w)}" height="${n(Math.max(6, h * 0.08))}" rx="2.5" fill="${box}" stroke="${INK}" stroke-width="1.8"/>`,
    `<rect x="${pad + 2}" y="${pad + h * 0.08}" width="${n(w - 4)}" height="${n(h * 0.92)}" fill="${fabric}" stroke="${INK}" stroke-width="1.2"/>`];
  for (let x = pad + 6; x < pad + w - 4; x += 4) body.push(`<path d="M${n(x)} ${n(pad + h * 0.1)} V${n(pad + h - 1)}" stroke="${INK}" stroke-width=".4" opacity=".3"/>`);
  return wrap(w + pad * 2, h + pad * 2, body.join(''));
}

function pergola(v, size) {
  const { w, h } = fit(v.width, v.depth ?? v.projection ?? v.height, size);
  const pad = 6, frame = safe(v.frameColor ?? v.color, '#d8e0ec');
  const body = [`<rect x="${pad}" y="${pad}" width="${n(w)}" height="${n(h)}" fill="none" stroke="${INK}" stroke-width="2.2"/>`];
  for (let x = pad + 5; x < pad + w - 2; x += 6) body.push(`<rect x="${n(x)}" y="${pad + 2}" width="3.6" height="${n(h - 4)}" fill="${frame}" stroke="${INK}" stroke-width=".8"/>`);
  for (const [cx, cy] of [[pad, pad], [pad + w, pad], [pad, pad + h], [pad + w, pad + h]]) body.push(`<rect x="${n(cx - 3)}" y="${n(cy - 3)}" width="6" height="6" fill="${INK}"/>`);
  return wrap(w + pad * 2, h + pad * 2, body.join(''));
}


function garage(v, size) {
  const panel = safe(v.panelColor ?? v.color ?? v.exteriorColor, '#e6ebf2');
  const { w, h } = fit(v.width ?? 2500, v.height ?? 2125, size);
  const pad = 6, kind = String(v.type).split('/')[1] ?? 'sectional';
  const body = [`<rect x="${pad - 2}" y="${pad - 2}" width="${n(w + 4)}" height="${n(h + 4)}" fill="none" stroke="${INK}" stroke-width="2.4"/>`];
  if (kind === 'side-hinged') {
    const lw = w / 2;
    for (let i = 0; i < 2; i++) body.push(`<rect x="${n(pad + i * lw + 1)}" y="${pad + 1}" width="${n(lw - 2)}" height="${n(h - 2)}" fill="${panel}" stroke="${INK}" stroke-width="1.4"/>`);
    body.push(`<path d="M${pad} ${pad} L${n(pad + lw - 2)} ${n(pad + h / 2)} L${pad} ${n(pad + h)} M${n(pad + w)} ${pad} L${n(pad + lw + 2)} ${n(pad + h / 2)} L${n(pad + w)} ${n(pad + h)}" stroke="${INK}" stroke-width="1.1" stroke-dasharray="3.5 3"/>`);
  } else {
    const rows = kind === 'roller' ? 14 : kind === 'up-and-over' ? 1 : 5;
    const rh = h / rows;
    for (let i = 0; i < rows; i++) body.push(`<rect x="${pad + 1}" y="${n(pad + i * rh + 0.5)}" width="${n(w - 2)}" height="${n(rh - 1)}" fill="${panel}" stroke="${INK}" stroke-width="${rows > 5 ? 0.9 : 1.4}"/>`);
    if (kind === 'up-and-over') body.push(`<path d="M${pad + 4} ${n(pad + h - 4)} L${n(pad + w / 2)} ${pad + 6} L${n(pad + w - 4)} ${n(pad + h - 4)}" stroke="${INK}" stroke-width="1.1" stroke-dasharray="3.5 3"/>`);
  }
  return wrap(w + pad * 2, h + pad * 2, body.join(''));
}

function swingShutter(v, size) {
  const colour = safe(v.frameColor ?? v.color ?? v.exteriorColor, '#c9d4e4');
  const { w, h } = fit(v.width ?? 1200, v.height ?? 1400, size);
  const pad = 6, leaves = Math.max(1, Math.min(4, Number(v.leaves) || 2)), lw = w / leaves, louvred = String(v.panelStyle ?? 'louvred-fixed').startsWith('louvred');
  const body = [];
  for (let i = 0; i < leaves; i++) {
    const x = pad + i * lw + 1;
    body.push(`<rect x="${n(x)}" y="${pad}" width="${n(lw - 2)}" height="${n(h)}" fill="${colour}" stroke="${INK}" stroke-width="1.6"/>`);
    for (let y = pad + 5; y < pad + h - 3; y += louvred ? 4 : 99) body.push(`<path d="M${n(x + 3)} ${n(y)} H${n(x + lw - 5)}" stroke="${INK}" stroke-width="1.2" opacity=".7"/>`);
    if (!louvred) body.push(`<rect x="${n(x + 4)}" y="${pad + 4}" width="${n(lw - 10)}" height="${n(h - 8)}" fill="none" stroke="${INK}" stroke-width=".8" opacity=".6"/>`);
  }
  return wrap(w + pad * 2, h + pad * 2, body.join(''));
}

function venetian(v, size) {
  const slat = safe(v.slatColor, '#cdd7e6'), head = safe(v.headrail?.color, '#aeb9cb');
  const { w, h } = fit(v.width ?? 1500, v.height ?? 1800, size);
  const pad = 6, open = Math.max(0, Math.min(1, Number(v.open) || 0)), tilt = Math.max(0, Math.min(90, Number(v.tilt) || 25)) / 90;
  const body = [`<rect x="${pad}" y="${pad}" width="${n(w)}" height="${n(Math.max(6, h * 0.07))}" rx="2.5" fill="${head}" stroke="${INK}" stroke-width="1.8"/>`];
  const top = pad + Math.max(6, h * 0.07), len = (h - Math.max(6, h * 0.07)) * (1 - open);
  for (let y = top + 2; y < top + len - 1; y += 5) body.push(`<path d="M${pad + 2} ${n(y + tilt * 2)} L${n(pad + w - 2)} ${n(y - tilt * 2)}" stroke="${INK}" stroke-width="${n(2 + tilt * 1.5)}" stroke-linecap="round" opacity=".85"/><path d="M${pad + 2} ${n(y + tilt * 2)} L${n(pad + w - 2)} ${n(y - tilt * 2)}" stroke="${slat}" stroke-width="${n(0.8 + tilt)}" stroke-linecap="round"/>`);
  body.push(`<path d="M${pad + 3} ${n(top)} V${n(top + len)} M${n(pad + w - 3)} ${n(top)} V${n(top + len)}" stroke="${INK}" stroke-width="1.6"/>`);
  return wrap(w + pad * 2, h + pad * 2, body.join(''));
}

function awning(v, size) {
  const fabric = safe(v.fabricColor, '#dbe3f0'), frame = safe(v.frameColor, '#aeb9cb');
  const { w, h } = fit(v.width ?? 4000, v.projection ?? v.depth ?? 2500, size);
  const pad = 6, d = h * 0.65, striped = v.fabricPattern === 'striped';
  const body = [`<rect x="${pad}" y="${pad}" width="${n(w)}" height="${n(Math.max(5, h * 0.12))}" rx="2.5" fill="${frame}" stroke="${INK}" stroke-width="1.8"/>`,
    `<path d="M${pad} ${n(pad + h * 0.12)} L${n(pad + w)} ${n(pad + h * 0.12)} L${n(pad + w)} ${n(pad + h * 0.12 + d * 0.9)} L${pad} ${n(pad + h * 0.12 + d)} Z" fill="${fabric}" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>`];
  if (striped) for (let x = pad + 5; x < pad + w; x += 10) body.push(`<path d="M${n(x)} ${n(pad + h * 0.12)} V${n(pad + h * 0.12 + d * (0.95 - (x - pad) / w * 0.05))}" stroke="${INK}" stroke-width="3" opacity=".12"/>`);
  body.push(`<path d="M${n(pad + w * 0.2)} ${n(pad + h * 0.12)} L${n(pad + w * 0.22)} ${n(pad + h * 0.12 + d * 0.97)} M${n(pad + w * 0.8)} ${n(pad + h * 0.12)} L${n(pad + w * 0.78)} ${n(pad + h * 0.12 + d * 0.92)}" stroke="${INK}" stroke-width="1.2" opacity=".7"/>`);
  return wrap(w + pad * 2, h + pad * 2, body.join(''));
}

function insectScreen(v, size) {
  const frame = safe(v.frameColor, '#cfd6e0');
  const { w, h } = fit(v.width ?? 1000, v.height ?? 1400, size);
  const pad = 6, pleated = String(v.type).includes('pleated');
  const body = [`<rect x="${pad}" y="${pad}" width="${n(w)}" height="${n(h)}" fill="${frame}" stroke="${INK}" stroke-width="2.2"/>`,
    `<rect x="${pad + 4}" y="${pad + 4}" width="${n(w - 8)}" height="${n(h - 8)}" fill="none" stroke="${INK}" stroke-width="1"/>`];
  const step = pleated ? 4 : 3;
  for (let x = pad + 6; x < pad + w - 5; x += step) body.push(`<path d="M${n(x)} ${pad + 5} V${n(pad + h - 5)}" stroke="${INK}" stroke-width=".5" opacity=".45"/>`);
  if (!pleated) for (let y = pad + 7; y < pad + h - 5; y += step) body.push(`<path d="M${pad + 5} ${n(y)} H${n(pad + w - 5)}" stroke="${INK}" stroke-width=".5" opacity=".45"/>`);
  return wrap(w + pad * 2, h + pad * 2, body.join(''));
}

function gate(v, size) {
  const colour = safe(v.frameColor ?? v.color ?? v.exteriorColor, '#c9d4e4');
  const { w, h } = fit(v.width ?? 3500, v.height ?? 1600, size);
  const pad = 6, sliding = String(v.type).includes('sliding'), two = !sliding && Number(v.leaves) !== 1;
  const body = [`<path d="M${pad - 3} ${n(pad + h + 4)} V${pad - 2} M${n(pad + w + 3)} ${n(pad + h + 4)} V${pad - 2}" stroke="${INK}" stroke-width="3.2" stroke-linecap="round"/>`];
  const leaf1 = (x, lw) => { body.push(`<rect x="${n(x)}" y="${pad + 2}" width="${n(lw)}" height="${n(h - 6)}" fill="${colour}" stroke="${INK}" stroke-width="1.6"/>`); for (let b = x + 4; b < x + lw - 2; b += 4.5) body.push(`<path d="M${n(b)} ${pad + 5} V${n(pad + h - 7)}" stroke="${INK}" stroke-width="1" opacity=".75"/>`); };
  if (two) { leaf1(pad + 1, w / 2 - 2); leaf1(pad + w / 2 + 1, w / 2 - 2); } else leaf1(pad + 1, w - 2);
  if (sliding) body.push(`<path d="M${n(pad + w * 0.25)} ${n(pad + h + 3)} H${n(pad + w * 0.8)} M${n(pad + w * 0.8 - 4)} ${n(pad + h + 0.5)} L${n(pad + w * 0.8)} ${n(pad + h + 3)} L${n(pad + w * 0.8 - 4)} ${n(pad + h + 5.5)}" fill="none" stroke="${INK}" stroke-width="1.2" stroke-linecap="round"/>`);
  return wrap(w + pad * 2, h + pad * 2 + (sliding ? 5 : 0), body.join(''));
}

function generic(v, size) {
  const { w, h } = fit(v?.width, v?.height, size);
  const pad = 8;
  return wrap(w + pad * 2, h + pad * 2, `<rect x="${pad}" y="${pad}" width="${n(w)}" height="${n(h)}" rx="3" fill="none" stroke="${INK}" stroke-width="2"/>`
    + `<path d="M${pad} ${n(pad + h + 5)}H${n(pad + w)} M${n(pad + w + 5)} ${pad}V${n(pad + h)}" stroke="${INK}" stroke-width="1" opacity=".5"/>`
    + `<path d="M${pad} ${pad}L${n(pad + w)} ${n(pad + h)}" stroke="${INK}" stroke-width=".6" opacity=".25"/>`);
}

/**
 * The pictogram of a configured item.
 * @param {object} visual the `visual` of a result (or a form)
 * @param {number} [size] the longest side in drawing units
 * @returns {string|null} SVG markup, or null without a visual
 */
export function productPictogram(visual, size = 64) {
  if (!visual || typeof visual !== 'object') return null;
  const draw = drawerOf(visual);
  return draw ? draw(visual, size) : generic(visual, size);
}

// the families drawn in 2D, by the start of the visual type
const DRAWERS = [['window', (v, s) => windowOrDoor(v, s)], ['door', (v, s) => door(v, s)], ['roller-shutter', (v, s) => shutter(v, s)],
  ['awning', (v, s) => awning(v, s)], ['screen', (v, s) => screen(v, s)], ['pergola', (v, s) => pergola(v, s)], ['garage-door', (v, s) => garage(v, s)],
  ['swing-shutter', (v, s) => swingShutter(v, s)], ['venetian', (v, s) => venetian(v, s)], ['insect-screen', (v, s) => insectScreen(v, s)], ['gate', (v, s) => gate(v, s)]];
const drawerOf = (visual) => { const t = String(visual?.type ?? ''); return DRAWERS.find(([k]) => t.startsWith(k))?.[1] ?? null; };

/** True when the family of the visual has its own 2D drawing; the others get a generic frame (a 3D capture is better, when there is one). */
export const hasPictogram = (visual) => !!visual && typeof visual === 'object' && drawerOf(visual) !== null;

/** What kind of opening a choice value stands for (by its id or label), or null. `side` for a left / right choice. */
export function openingOf(id, label = '') {
  const s = `${id} ${label}`.toLowerCase().replace(/[_\s]+/g, '-');
  const side = /\b(left|gauche|links)\b/.test(s) ? 'left' : /\b(right|droite|rechts)\b/.test(s) ? 'right' : null;
  let opening = null;
  if (/tilt-?(and-?)?turn|turn-?(and-?)?tilt|oscillo|dreh-?kipp/.test(s)) opening = 'tilt-turn';
  else if (/slid|coulis|schuif/.test(s)) opening = 'sliding';
  else if (/\btilt\b|kipp|soufflet/.test(s)) opening = 'tilt';
  else if (/casement|turn\b|battant|draai/.test(s)) opening = 'casement';
  else if (/\b(fixed|fixe|vast)\b/.test(s)) opening = 'fixed';
  return opening || side ? { opening, side } : null;
}

/** A small pictogram of one leaf with an opening, for an option tile. */
export function openingPictogram({ opening, side }, colour) {
  const frame = safe(colour, '#f4f6f8');
  const body = leaf(6, 4, 38, 52, { opening: opening ?? 'casement', hinge: side ?? 'left', frame, glass: '#dbe8f7', sw: 1.8 });
  return wrap(50, 60, body);
}

// ---- the section of a roller-shutter box, for a choice of box shape ----

/** Which box shape a choice value stands for (by id or label), or null. */
export function shapeOf(id, label = '') {
  const s = `${id} ${label}`.toLowerCase().replace(/[_\s]+/g, '-');
  if (/half-?round|semi-?circ/.test(s)) return 'half-round';
  if (/chamfer/.test(s)) return 'chamfered';
  if (/\bround(ed)?\b/.test(s)) return /rounded/.test(s) ? 'rounded' : 'round';
  if (/\bsquare\b/.test(s)) return 'square';
  return null;
}

/** A pictogram of the side section of a box with that shape (the slats leave at the bottom front, on the right). */
export function shapePictogram(shape, colour) {
  const fill = safe(colour, '#cfd8e6');
  const x0 = 8, y0 = 10, w = 34, h = 34; // the box
  const path = {
    square: `M${x0} ${y0}H${x0 + w}V${y0 + h}H${x0}Z`,
    chamfered: `M${x0} ${y0}H${x0 + w - 12}L${x0 + w} ${y0 + 12}V${y0 + h}H${x0}Z`,
    rounded: `M${x0} ${y0}H${x0 + w}V${y0 + h - 22}Q${x0 + w} ${y0 + h} ${x0 + w - 22} ${y0 + h}H${x0}Z`,
    round: `M${x0} ${y0}H${x0 + w - 30}Q${x0 + w} ${y0} ${x0 + w} ${y0 + 30}V${y0 + h}H${x0}Z`,
    'half-round': `M${x0} ${y0}H${x0 + w - 17}A17 17 0 0 1 ${x0 + w - 17} ${y0 + h}H${x0}Z`,
  }[shape] ?? `M${x0} ${y0}H${x0 + w}V${y0 + h}H${x0}Z`;
  return wrap(50, 60, `<path d="${path}" fill="${fill}" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/><path d="M${x0 + w - 6} ${y0 + h}V56" stroke="${INK}" stroke-width="2.4" stroke-dasharray="3 2"/><path d="M${x0 + 6} ${y0 + 8}h12" stroke="${INK}" stroke-width="1" opacity=".35"/>`);
}
