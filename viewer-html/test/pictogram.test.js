import test from 'node:test';
import assert from 'node:assert/strict';
import { productPictogram, hasPictogram, openingOf, openingPictogram } from '../src/pictogram.js';

test('a window with leaves draws one sash per leaf and the opening symbols', () => {
  const svg = productPictogram({ type: 'window/casement', width: 2400, height: 1400, leaves: [{ opening: 'tilt-turn', hinge: 'left' }, { opening: 'fixed' }], interiorColor: { ral: '9016' } });
  assert.match(svg, /^<svg /);
  assert.equal((svg.match(/stroke-dasharray/g) ?? []).length, 2); // tilt-turn: a turn triangle and a tilt triangle
  assert.ok(svg.includes('M') && svg.includes('</svg>'));
});
test('colours are checked: nothing but a hex colour reaches the markup', () => {
  const svg = productPictogram({ type: 'window', width: 1000, height: 1000, exteriorColor: { hex: '#fff" onload="x' } });
  assert.ok(!svg.includes('onload'));
});
test('other types have a pictogram, an unknown one a generic frame, no visual gives null', () => {
  for (const t of ['garage-door/sectional', 'garage-door/roller', 'garage-door/up-and-over', 'garage-door/side-hinged', 'swing-shutter/hinged', 'venetian-blind/external', 'awning/cassette', 'insect-screen/pleated', 'gate/sliding', 'gate/swing', 'door/entrance', 'roller-shutter/external', 'screen/zip', 'pergola/bioclimatic', 'bicycle']) assert.match(productPictogram({ type: t, width: 3000, height: 2000 }), /^<svg /);
  assert.equal(productPictogram(null), null);
});
test('openingOf reads the opening of a choice value', () => {
  assert.deepEqual(openingOf('tilt_turn', 'Tilt and turn'), { opening: 'tilt-turn', side: null });
  assert.equal(openingOf('fixed', 'Fixed').opening, 'fixed');
  assert.equal(openingOf('sliding', '').opening, 'sliding');
  assert.equal(openingOf('left', 'Left').side, 'left');
  assert.equal(openingOf('white', 'White'), null);
  assert.match(openingPictogram({ opening: 'tilt', side: null }), /<svg/);
});

test('hasPictogram: true for the families drawn in 2D, false for the others (car, bicycle, furniture), which use a 3D capture', () => {
  for (const type of ['window/casement', 'door/entrance', 'roller-shutter', 'pergola/bioclimatic', 'gate/swing']) assert.equal(hasPictogram({ type }), true, type);
  for (const type of ['car/sedan', 'bicycle/city', 'furniture/wardrobe', '']) assert.equal(hasPictogram({ type }), false, type);
  assert.equal(hasPictogram(null), false);
});
