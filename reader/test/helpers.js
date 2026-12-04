// Shared helpers for the tests.
import { validateTariff } from '../src/index.js';

/** A small valid tariff document; tests mutate a deep copy. */
export function baseDoc() {
  return {
    oqf: '0.1',
    tariff: { id: 't', version: '1', currency: 'EUR', defaultLanguage: 'en', defaultDiscountCode: 'std' },
    supplier: { id: 's', name: 'S' },
    discountCodes: [{ id: 'std' }, { id: 'other' }],
    products: {
      p: {
        label: 'P',
        properties: [{ id: 'width', type: 'number' }],
        lines: [{ id: 'base', kind: 'base', price: '10' }],
      },
    },
  };
}

/** Build a document from the base one with a mutation. */
export function doc(mutate) {
  const d = structuredClone(baseDoc());
  mutate?.(d);
  return d;
}

/** Document with one product `p` whose members are replaced/added by `members`. */
export function withProduct(members, extra) {
  return doc((d) => {
    Object.assign(d.products.p, members);
    extra?.(d);
  });
}

export function errorsOf(d) {
  return validateTariff(d).errors;
}

export const fmt = (errs) => errs.map((e) => `${e.path}: ${e.message}`).join('\n');
