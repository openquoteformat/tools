// errors.js: the error of the factory module. `rule` is the number of the rule of Part 4 section 12 that is broken (F1, F2, ... F11), when there is one.

export class FactoryError extends Error {
  /**
   * @param {string} code a short code: `order-refused`, `tariff-mismatch`, `bad-expression`, `bad-request`, `package`, ...
   * @param {string} message
   * @param {{ rule?: string, issues?: any[] }} [extra]
   */
  constructor(code, message, extra = {}) {
    super(message);
    this.name = 'FactoryError';
    this.code = code;
    if (extra.rule) this.rule = extra.rule;
    if (extra.issues) this.issues = extra.issues;
  }
}
