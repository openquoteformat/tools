// fieldspec.js: what a form field may bring into a PDF (Part 3 §11.3). The specification of a field is an attribute of the HTML, which anyone who
// writes a template can write by hand: it is checked here, and nothing but a calculation of §11.3 ever becomes a script of the PDF.

const TYPES = ['text', 'textarea', 'select', 'checkbox', 'radio', 'number'];
const NAME = /^[\w-]+$/;
const refuse = (message) => Object.assign(new Error(message), { rule: 'P8' });

/** Throws unless `calc` is an expression of §11.3: numbers, names of fields, `+ - * /`, parentheses, `round2(a)`, `min(a, …)`, `max(a, …)`. */
export function assertCalc(calc) {
  const text = String(calc), tokens = text.match(/\d+(?:\.\d+)?|[A-Za-z_]\w*|[-+*/(),]|\S/g) ?? [];
  let i = 0, ok = typeof calc === 'string' && text.length <= 500 && /^[\w \t\-+*/(),.]*$/.test(text);
  const next = (t) => (tokens[i] === t ? (i++, true) : false);
  const expr = () => { term(); while (ok && (next('+') || next('-'))) term(); };
  const term = () => { factor(); while (ok && (next('*') || next('/'))) factor(); };
  const factor = () => {
    if (!ok) return;
    if (next('-')) { if (tokens[i] === '-') ok = false; else factor(); return; } // "--" is not a calculation
    if (next('(')) { expr(); ok = ok && next(')'); return; }
    const t = tokens[i++] ?? '';
    if (/^\d/.test(t)) return;
    if (!/^[A-Za-z_]/.test(t)) { ok = false; return; }
    if (!next('(')) return; // the name of a field
    let count = 0;
    do { expr(); count++; } while (ok && next(','));
    ok = ok && next(')') && (t === 'min' || t === 'max' || (t === 'round2' && count === 1));
  };
  if (ok) expr();
  if (!ok || i !== tokens.length) throw refuse(`field-calc: "${text.slice(0, 80)}" is not a calculation (Part 3 §11.3: names of fields, + - * /, round2, min, max)`);
}

/** Throws unless the specification of a field (the value of `data-oqf-field`) is one that the tag writes. */
export function assertFieldSpec(spec) {
  if (!spec || typeof spec !== 'object' || !NAME.test(spec.name ?? '') || (spec.group != null && !NAME.test(spec.group))) throw refuse('field-name: the name and the group of a field are letters, digits, _ and -');
  if (!TYPES.includes(spec.type)) throw refuse(`field-type: "${String(spec.type).slice(0, 20)}" is not a type of field`);
  if (spec.calc != null && spec.calc !== '') assertCalc(spec.calc);
}

/** The rights of a model (§3.4) that the fields of its output need and that it does not have. */
export function missingFieldRights(specs, rights) {
  const have = new Set(rights ?? []);
  return [specs.length && !have.has('forms.fill') ? 'forms.fill' : null, specs.some((s) => s.calc != null && s.calc !== '') && !have.has('pdf.script') ? 'pdf.script' : null].filter(Boolean);
}
