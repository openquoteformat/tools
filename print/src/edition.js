// edition.js: what an edition (Part 5) changes in a document: the products, the names, who signs, the prices. It computes no price: the sale prices are
// those that the reader gives from the conditions of the dealer (Part 1 §13), and the purchase price is dropped here, before anything can print it.

/** A refusal or a finding of Part 5, with the number of its rule. */
export class EditionError extends Error { constructor(rule, message) { super(`rule ${rule}: ${message}`); this.rule = rule; } }

/** A result where every amount is a sale price. The purchase, the discounts and the trace of the layers are gone. */
function sold(r) {
  return { ...r, unitTotal: r.saleUnitTotal, total: r.saleTotal, lines: r.lines.filter((l) => l.sale !== undefined).map(({ purchase, layers, sale, ...l }) => ({ ...l, amount: sale })), components: (r.components ?? []).map((c) => ({ ...c, instances: c.instances.map(sold) })),
    ...Object.fromEntries(['purchaseUnitTotal', 'purchaseTotal', 'purchaseByLayer', 'saleUnitTotal', 'saleTotal'].map((k) => [k, undefined])) };
}
/** The reader, answering sale prices. With `conditions`, its restrictions apply too (Part 1 §13.3). */
export const sellingReader = (reader, conditions, date) => ({ ...reader, evaluate: (tariff, input, o) => { const r = reader.evaluate(tariff, input, { ...o, conditions, date }); return Array.isArray(r.lines) && r.status !== 'blocked' ? sold(reader.applyConditions(tariff, r, conditions)) : r; } });

/** True when every discount code has the same factor: "+ 10 % of the base price" is then still right in sale prices (§9.3). */
function sameFactor(conditions, codes) {
  const factor = (code) => { let f = 1, k = 1; for (const d of conditions) { const r = d.codes?.[code] ?? d.codes?.['*']; for (const x of r?.discounts ?? []) f *= 1 - Number(x) / 100; if (r?.coefficient !== undefined) k = Number(r.coefficient); } return (f * k).toFixed(9); };
  return new Set((codes.length ? codes : ['*']).map(factor)).size === 1;
}

/**
 * Prepares a document.
 * @param {object} o { edition, settings (a dealer settings file), conditions, company, pkg (the tariff), reader, date (YYYY-MM-DD), contentSha256 }
 * @returns {object} { edition, company, conditions, signature, right, prices, products (a Set of ids), marks, names, colors, brand, source, notes, reader }
 */
export function prepareEdition({ edition, settings, conditions, company, pkg, reader, date, contentSha256 }) {
  const doc = pkg.document, id = doc.tariff.id, notes = [], check = (r, what) => { if (!r.valid) throw new EditionError(r.errors[0].rule ?? 'E9', `${what}: ${r.errors[0].path}: ${r.errors[0].message}`); };
  if (settings) check(reader.validateDealerSettings(settings), 'the settings file');
  const e = edition ?? settings?.editions?.[id] ?? { oqf: reader.EDITION_VERSION, tariff: { id }, ...(settings?.defaults ?? {}) }, valid = reader.validateEdition(e, pkg); check(valid, 'the edition');
  for (const w of valid.warnings) notes.push({ code: 'unknown-target', message: `${w.path} ${w.message}` });
  const who = company ?? settings?.company ?? e.company ?? null, docs = [conditions ?? settings?.conditions?.[doc.supplier.id] ?? []].flat();
  // who signs (§5)
  const s = reader.signatureOf({ tariff: doc.supplier.whiteLabel, conditions: reader.whiteLabelOf(docs, date), declaration: e.identity?.declaration?.company, company: who?.name, signature: e.identity?.signature });
  if (s.warning) notes.push({ code: 'signature', message: s.right === 'required' ? 'the supplier asks that its name be left out: the document bears the dealer alone' : `the signature "${e.identity.signature}" is ${s.right}: the document keeps the name of the supplier` });
  const shown = { supplier: ['both', 'supplier'].includes(s.signature), dealer: ['both', 'dealer'].includes(s.signature) && !!who };
  if (['both', 'dealer'].includes(s.signature) && !who) notes.push({ code: 'company', message: 'no company is given: the document bears no dealer' });
  const net = e.identity?.network, network = net && net.show !== false && ['both', 'dealer'].includes(s.signature) ? { name: net.name ?? '', logo: net.logo ?? '' } : null;
  // which prices (§9.3)
  let prices = e.print?.prices ?? 'sale';
  if (prices === 'sale' && !docs.length) { prices = 'list'; notes.push({ code: 'list-prices', message: 'no sale conditions for this supplier: the prices are the list prices, and the document says so' }); }
  // which products (§3.2, §3.3)
  const marks = reader.markedBy(e, pkg), content = e.print?.content ?? 'all', restricted = docs.length ? new Set(listed(reader.listForMarket(pkg, doc.tariff.defaultMarket ?? null, { conditions: docs, date }))) : null;
  const products = new Set(Object.keys(doc.products).filter((p) => (content === 'all' || (content === 'favorites' ? marks.favorites : marks.marked).has(p)) && !marks.omitted.has(p) && (!restricted || restricted.has(p))));
  if (!products.size) throw new EditionError('E8', `nothing is left to print (content "${content}")`);
  const first = network ?? (shown.dealer ? { name: who.name, logo: who.logo ?? '' } : shown.supplier ? { name: doc.supplier.name, logo: '' } : { name: '', logo: '' });
  return { edition: e, company: shown.dealer ? who : null, hidden: shown.dealer ? null : who, network: net ?? null, conditions: docs, ...s, prices, products, marks, names: e.names, colors: e.print?.colors, notes,
    brand: { ...shown, network, name: first.name, logo: first.logo },
    source: { version: doc.tariff.version, validFrom: doc.tariff.validFrom ?? null, validTo: doc.tariff.validTo ?? null, printed: date, reference: contentSha256.slice(0, 8) },
    percent: sameFactor(docs, (doc.discountCodes ?? []).map((c) => c.id)), reader: prices === 'sale' ? sellingReader(reader, docs, date) : reader };
}
/**
 * Options that are only a charge of the supplier to its dealer: a price, on a line that the customer does not see (Part 1 §9.5, `lineVisibility`). They have no sale price:
 * "included" would promise the customer something that the dealer pays. A document with sale prices, or with none, leaves them out, and the build says so.
 */
export const dealerCharge = (property) => property.lineVisibility === 'dealer' && [property, ...(property.values ?? [])].some((x) => x.price !== undefined);
/** The product ids that a listing (`listForMarket`) offers, at the root or in ranges. */
function listed(x) { const out = []; const walk = (n) => { if (Array.isArray(n)) n.forEach(walk); else if (n && typeof n === 'object') { if (Array.isArray(n.products)) for (const p of n.products) if (p.available !== false) out.push(p.id); walk(n.ranges); } }; walk(x); return out; }

const flat = (s) => String(s).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ');
/** The names to look for in a document that does not show the supplier (§10.2): its own, and those of the dealer and of the network when the document is neutral. */
export function namesToFind({ supplier = {}, signature, company, network, extra = [] }) {
  const of = (x) => [x?.name, x?.address, x?.phone, x?.email, x?.website];
  return [...new Set([...(['dealer', 'neutral'].includes(signature) ? of(supplier) : []), ...(signature === 'neutral' ? [...of(company), network?.name] : []), ...extra].map((x) => String(x ?? '').trim()).filter((x) => x.length >= 3))];
}
/** Those that a text still holds: [{ text, count }], without regard to case and accents. */
export const namesLeft = (text, names) => { const t = flat(text); return names.map((n) => ({ text: n, count: t.split(flat(n)).length - 1 })).filter((x) => x.count); };
