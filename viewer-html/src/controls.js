// The control to draw for a property of the form (a pure description; the page turns it into elements).

/** A number typed by the user: a JSON number when it reads back the same, else a decimal string; undefined when it is not a number. */
export function parseNumber(text) {
  const s = String(text).trim().replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return undefined;
  return String(Number(s)) === s ? Number(s) : s;
}

/**
 * @param {object} p a property of `describeItem`
 * @returns {{ kind: 'boolean'|'number'|'text'|'select'|'tiles'|'segmented', ... }}
 */
export function controlOf(p) {
  const locked = p.origin === 'bound';
  const disabled = locked || !p.visible;
  if (p.type === 'boolean') return { kind: 'boolean', checked: p.value === true, disabled };
  if (p.type === 'number') return { kind: 'number', value: p.value === null ? '' : String(p.value), min: p.min, max: p.max, step: p.step, integer: p.integer, unit: p.unit, disabled };
  if (p.type === 'text') return { kind: 'text', value: p.value ?? '', maxLength: p.maxLength, disabled };
  // a choice: only the allowed values can be picked; the others stay visible but disabled
  const allowed = new Set(p.allowed ?? p.values.map((v) => v.id));
  const options = p.values.map((v) => ({ id: v.id, label: v.label, media: v.media, description: v.description, disabled: disabled || !allowed.has(v.id), selected: p.value === v.id }));
  // up to 12 values are shown as tiles (a picture, a swatch or a plain card); more open a searchable picker
  const kind = options.length <= 12 ? 'tiles' : 'select';
  return { kind, options, value: p.value ?? null, disabled };
}
