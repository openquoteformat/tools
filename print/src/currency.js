// currency.js: 0.3 prints euros only (Part 3 §7.7, rule P7): the tags write `€`, so a tariff in another currency would go out with false prices.

/** The message of rule P7 for a tariff document, or null when its currency is EUR (or not written: the euro). */
export function currencyProblem(document) {
  const c = document?.tariff?.currency;
  return c === undefined || c === 'EUR' ? null : `tariff.currency is "${c}": a tariff whose currency is not EUR is not printable (Part 3 §7.7)`;
}
/** Throws rule P7 for a tariff that may not be printed. */
export function assertPrintableCurrency(document) {
  const why = currencyProblem(document);
  if (why) throw Object.assign(new Error(`rule P7: ${why}`), { rule: 'P7' });
}
