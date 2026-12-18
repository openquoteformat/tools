// The {% field %} tag: what it writes for pre-set boxes and lists.
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { fresh, hasSpec } from './support.js';
import { readFieldSpecs } from '../src/fields.js';

describe('field tag: checked and selected', { skip: !hasSpec && 'spec examples not found' }, () => {
  let o; before(async () => { o = await fresh(); });
  test('checked accepts true, "true" and 1, never the string "false"', async () => {
    for (const [v, on] of [['true', true], ['"true"', true], ['1', true], ['"false"', false], ['false', false], ['0', false]]) {
      const h = await o.render(`{% field name: "c", type: "checkbox", checked: ${v} %}`);
      assert.equal(readFieldSpecs(h)[0].checked === true, on, `checked: ${v}`);
      assert.equal(/<input[^>]* checked/.test(h), on, `on-screen checked: ${v}`);
    }
  });
  test('select: the chosen option is selected on screen and in the spec', async () => {
    const h = await o.render('{% field name: "d", type: "select", options: "a|b|c", selected: "b" %}');
    assert.match(h, /<option selected>b<\/option>/); assert.doesNotMatch(h, /<option selected>a/);
    assert.equal(readFieldSpecs(h)[0].selected, 'b');
  });
  test('select: a selected value outside the options is a visible error field-selected-unknown', async () => {
    const h = await o.render('{% field name: "d", type: "select", options: "a|b", selected: "z" %}');
    assert.match(h, /data-oqf-error="field-selected-unknown"/); assert.match(h, /field-selected-unknown: d/);
  });
});
