// names.js: names shared by the renderer and the checks of Part 4. Pure: no node: import.

/** The functions of Part 3 that write an amount (section 8.7): refused in a form (rule F10). */
export const PRICE_FUNCTIONS = ['price', 'from', 'option', 'options', 'grid', 'matrix', 'example', 'explain', 'swatch', 'amount', 'minimum', 'surcharge', 'euros', 'per_m2', 'per_lm', 'cell', 'price_text', 'manual'];

/** The problem `checkDesign` reports for a slot that is declared, not drawn and not `unused`: a warning under rule F12, never a violation. */
export const UNUSED_SLOT = /is not drawn and not declared unused/;
