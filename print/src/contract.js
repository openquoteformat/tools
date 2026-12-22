// contract.js: the exact list of the `oqf-*` classes, the `data-*` attributes and the CSS variables that the engine writes (the contract of Part 3 §4.3, §7.2 and Annex A).
// A test (test/review.test.js) fails when the engine writes something that is not here, and when CONTRACT.md is not what `contractMarkdown()` gives.
import { VARIABLES } from './theme.js';

/** [class, element]. A pattern ends with `<x>`: any suffix of the same kind. */
export const CLASSES = [
  ['oqf-page', 'a page: it starts on a new sheet (§8.4); written by the models and the Markdown pages'],
  ['oqf-keep', 'a block that is not cut by a page break (§8.4)'],
  ['oqf-only-screen', 'an element hidden in print'], ['oqf-only-print', 'an element hidden on screen'],
  ['oqf-price', 'any marked amount (§7.2)'], ['oqf-price--on-request', 'a price on request'],
  ['oqf-from', 'tag `from`'],
  ['oqf-manual', 'a declared amount (tag `manual`)'],
  ['oqf-grid', 'table of tag `grid` (and of filter `matrix`)'], ['oqf-grid--matrix', 'table of filter `matrix`'], ['oqf-grid--large', 'a wide table (size step 1)'], ['oqf-grid--xl', 'a wide table (size step 2)'], ['oqf-grid--xxl', 'a wide table (size step 3)'],
  ['oqf-grid--dense', 'a dense grid (smaller type)'], ['oqf-grid__legend', 'legend under a grid'], ['oqf-grid-figure', 'the figure that holds a grid'], ['oqf-grid-figure--dense', 'figure: dense grid'], ['oqf-grid-figure--zebra', 'figure: striped rows'], ['oqf-grid-figure--duo', 'figure: two grids side by side'], ['oqf-grid-figure__legend', 'legend under a figure'],
  ['oqf-grid__corner', 'corner cell of a grid'], ['oqf-grid__head', 'column head'], ['oqf-grid__row', 'row head'], ['oqf-grid__group', 'group head of a matrix'],
  ['oqf-grid__cell', 'price cell'], ['oqf-grid__cell--empty', 'empty cell'], ['oqf-grid__cell--hl', 'highlighted cell'],
  ['oqf-grid__sep-r', 'thick rule on the right of a cell'], ['oqf-grid__sep-b', 'thick rule under a cell'], ['oqf-grid__tint-c', 'tinted column'], ['oqf-grid__tint-r', 'tinted row'],
  ['oqf-grid__zone-<x>', 'colour zone `a`, `b` or `c`'], ['oqf-fr-t', 'frame: top rule'], ['oqf-fr-b', 'frame: bottom rule'], ['oqf-fr-l', 'frame: left rule'], ['oqf-fr-r', 'frame: right rule'],
  ['oqf-legend-cells', 'legend of the cells (tag `legend`)'], ['oqf-legend-cells__item', 'an item of the legend'], ['oqf-legend-cells__sample', 'its sample square'],
  ['oqf-options', 'options (tag `options`)'], ['oqf-options-group', 'a group of options'], ['oqf-options__note', 'note under options'],
  ['oqf-option', 'one option'], ['oqf-option__label', 'its label'], ['oqf-option__price', 'its price'], ['oqf-option__included', 'text "included"'], ['oqf-price__scope', 'what a base price does not hold'], ['oqf-option__limit', 'mention of a value limited to some sizes or choices, or fitted by default for some'], ['oqf-grid-figure__scope', 'what the prices of a grid hold, and what they do not'], ['oqf-option__form', 'sentence generated from the price form (§7.6)'],
  ['oqf-example', 'worked example (tag `example`)'], ['oqf-example__title', 'its title'], ['oqf-example__lines', 'its table of lines'], ['oqf-example__component', 'a line of a component'], ['oqf-example__total', 'its total line'], ['oqf-example__eco', 'its eco-tax line'],
  ['oqf-explain', 'explanation (tag `explain`)'],
  ['oqf-image', 'image'], ['oqf-image--missing', 'image missing (§9.3)'],
  ['oqf-swatch', 'colour swatches (tag `swatch`)'], ['oqf-swatch__cell', 'one cell'], ['oqf-swatch__dot', 'its colour dot'], ['oqf-swatch__dot--neutral', 'the neutral dot'], ['oqf-swatch__label', 'its label'],
  ['oqf-banner', 'banner'], ['oqf-banner--<x>', 'banner colour'], ['oqf-dot', 'dot'], ['oqf-dot--<x>', 'dot colour'], ['oqf-new', 'mark "new"'], ['oqf-noteref', 'note reference'], ['oqf-star', 'star'], ['oqf-arrow', 'arrow'],
  ['oqf-qr', 'QR code (tag `qrcode`)'],
  ['oqf-callout', 'a `:::` block'], ['oqf-callout--<x>', 'its name'], ['oqf-callout__title', 'its title'], ['oqf-columns-md', 'columns of `::: columns`'],
  ['oqf-error', 'a visible error (§5.6)'], ['oqf-error--inline', 'an error inside a line of text'],
  ['oqf-field', 'form field (tag `field`)'], ['oqf-anchor', 'the anchor that becomes the field in the PDF (§11.3)'],
  ['oqf-cover', 'cover of the built-in models'], ['oqf-cover__logo', 'its logo'], ['oqf-cover__title', 'its title'], ['oqf-cover__sub', 'its subtitle'],
  ['oqf-toc', 'table of contents'], ['oqf-pgref', 'page number written by the second pass'], ['oqf-pgtotal', 'page total written by the second pass'],
  ['oqf-product', 'a product section of the built-in models'], ['oqf-product__title', 'its title'], ['oqf-product__range', 'its range'], ['oqf-common', 'common options of the built-in models'],
];
/** [attribute, meaning] */
export const ATTRIBUTES = [
  ['data-amount', 'the exact amount of a marked element (§7.2)'], ['data-product', 'the product that gives it'], ['data-input', 'the input (JSON) that gives it'], ['data-line', 'the line of the evaluation (absent: the unit total)'],
  ['data-versus', 'a difference of two totals: the input that is subtracted'], ['data-component', 'the path of a component whose total is printed'],
  ['data-versus-line', 'with data-versus: the line of the subtracted input that is put back, so that the difference counts from the base price'],
  ['data-part', 'a price: `base` when it is the base price alone'], ['data-includes', 'a base price or a grid: the choices given by the author that it holds'], ['data-with', 'a grid cell: the choices added because the defaults cannot make the article'], ['data-price', 'a grid: `total` when its cells are unit totals'],
  ['data-x', 'grid cell: value on the first axis'], ['data-y', 'grid cell: value on the second axis'], ['data-row', 'grid cell: value of the row axis'], ['data-column', 'grid cell: value of the column axis'],
  ['data-axes', 'the axes of a table or of a cell, by comma'], ['data-axis-x', 'the property of axis x'], ['data-axis-y', 'the property of axis y'], ['data-axis-row', 'the property of the rows'], ['data-axis-column', 'the property of the columns'],
  ['data-via', 'how the amount was produced (`filter`)'], ['data-oqf', 'the tag that wrote the element'], ['data-oqf-function', 'on an error: the function that failed'], ['data-oqf-error', 'on an error: its code (§5.6)'],
  ['data-property', 'the property of a swatch'], ['data-value', 'the value of a swatch cell'],
  ['data-oqf-field', 'a form field (§11.3); its JSON may carry `checked`, `selected` and `readonly` (pre-set box, radio or list; read-only of any type); the PDF step uses @cantoo/pdf-lib, one-line text is 10 pt unless `fontSize` is given, several lines are sized automatically (at most 9 pt)'], ['data-oqf-calc', 'its calculation'], ['data-oqf-toc', 'the table of contents to complete'], ['data-oqf-token', 'internal: a placeholder that never reaches the output'],
  ['data-page', 'a named page (§8.3)'],
];
/** CSS variables that the engine writes inline, on an element. */
export const INLINE_VARIABLES = [['--oqf-tint', 'tint of a column or a row'], ['--oqf-columns', 'number of columns of a swatch list']];

const patterns = CLASSES.filter(([c]) => c.endsWith('<x>')).map(([c]) => new RegExp('^' + c.replace('<x>', '[\\w-]+') + '$'));
const names = new Set(CLASSES.map(([c]) => c));
/** Is `cls` a class of the contract? */
export const isContractClass = (cls) => names.has(cls) || patterns.some((r) => r.test(cls));
export const isContractAttribute = (a) => ATTRIBUTES.some(([n]) => n === a);

/** CONTRACT.md: the contract in Markdown (generated, not edited). */
export function contractMarkdown() {
  const row = (a) => `| \`${a[0]}\` | ${a[1]} |`;
  return `# Contract of the output (generated: \`src/contract.js\`)

What \`@openquoteformat/print\` writes in a document, and nothing else. A test fails when the engine writes a class or an attribute that is not in these lists.
Every class that does not start with \`oqf-\` is the author's own (\`class: "house"\`).

## Classes \`oqf-*\`

| Class | Element |
|---|---|
${CLASSES.map(row).join('\n')}

## Attributes \`data-*\`

| Attribute | Meaning |
|---|---|
${ATTRIBUTES.map(row).join('\n')}

## CSS variables

Stable variables (Part 3 §4.3), with their French alias. The engine supplies a default for each, with no weight (\`:where(:root)\`): any \`:root\` rule, the theme first, wins.

| Variable | French alias |
|---|---|
${Object.entries(VARIABLES).map(([k, v]) => `| \`${k}\` | \`${v}\` |`).join('\n')}

Variables written inline on an element:

| Variable | Use |
|---|---|
${INLINE_VARIABLES.map(row).join('\n')}
`;
}
