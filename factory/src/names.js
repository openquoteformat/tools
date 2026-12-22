// names.js: names shared by the renderer and the checks of Part 4. Pure: no node: import.

/** The functions of Part 3 that write an amount (section 8.7): refused in a form (rule F10). */
export const PRICE_FUNCTIONS = ['price', 'from', 'option', 'options', 'grid', 'matrix', 'example', 'explain', 'swatch', 'amount', 'minimum', 'surcharge', 'euros', 'per_m2', 'per_lm', 'cell', 'price_text', 'manual'];

/** The problem `checkDesign` reports for a slot that is declared, not drawn and not `unused`: a warning under rule F12, never a violation. */
export const UNUSED_SLOT = /is not drawn and not declared unused/;

/** The paths that a source `{ "order": … }` may read (Part 4 section 4.2): a closed list, so that no amount of the order reaches a form. */
const ORDER_PATHS = new Set([
  'order.id', 'order.date', 'order.reference', 'order.requestedDelivery', 'order.comment', 'order.market',
  'supplier.id', 'tariff.id', 'tariff.version',
  'dealer.id', 'dealer.name', 'dealer.account', 'dealer.contact.name', 'dealer.contact.email', 'dealer.contact.phone',
  'delivery.name', 'delivery.address.lines', 'delivery.address.postalCode', 'delivery.address.city', 'delivery.address.country',
  'delivery.contact.name', 'delivery.contact.email', 'delivery.contact.phone', 'delivery.instructions',
]);
const EXTENSION_PATH = /^(order|dealer|delivery)\.x-[A-Za-z0-9_-]+$/;
export const isOrderPath = (p) => ORDER_PATHS.has(p) || (typeof p === 'string' && EXTENSION_PATH.test(p));

/** The source that a slot of this type must have (section 4.2). */
const SOURCE_OF_TYPE = { check: 'check', choice: 'value' };

/** What the source of a slot breaks, `{ rule, message }`, or null: the order path (F10), the source of a box or of a group of choices (F4). */
export function sourceProblem(slot) {
  const from = slot?.from ?? {};
  if ('order' in from && !isOrderPath(from.order)) return { rule: 'F10', message: `'${from.order}' is not one of the order paths a form may read (Part 4 section 4.2)` };
  const need = SOURCE_OF_TYPE[slot?.type];
  if (need && !(need in from)) return { rule: 'F4', message: `a slot of type ${slot.type} has a '${need}' source and no other` };
  return null;
}
