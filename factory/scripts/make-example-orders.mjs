// Writes the example orders of the two example packages (spec/examples/<package>/factory/examples/order-*.json): each item carries the `result` that the reader computes
// from its `input`, so the orders are valid by Part 2 section 4. The orders live inside factory/, so they cannot carry `tariff.sha256` (it is the hash of the manifest that lists them);
// they carry `tariff.contentSha256`, which only depends on what computes.
// usage: node scripts/make-example-orders.mjs [window | entrance-door ...]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate, loadTariff, checkOrder, tariffContentSha256 } from '@openquoteformat/reader';

const EXAMPLES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'spec', 'examples');

const dealer = {
  id: 'GB-0042', name: 'Northern Shutters (fictitious)', account: 'C01234',
  contact: { name: 'A. Taylor', email: 'orders@example.com', phone: '+44 20 7946 0000' },
};
const delivery = {
  name: 'Northern Shutters, depot',
  address: { lines: ['12 Workshop Street'], postalCode: 'AB1 2CD', city: 'Exampleton', country: 'GB' },
  contact: { name: 'Reception', phone: '+44 20 7946 0001' }, instructions: 'Dock no. 2',
};

/** An order whose items are `{ line, mark, product, quantity?, values }`. */
export function buildOrder(tariff, { id, reference, items, tariffRef }) {
  const head = tariff.document.tariff;
  return {
    oqf: '0.3',
    order: { id, date: '2026-11-12', reference, requestedDelivery: '2026-12-08' },
    supplier: { id: tariff.document.supplier.id },
    dealer, delivery,
    tariff: tariffRef ?? { id: head.id, version: head.version },
    items: items.map((it) => {
      const input = { product: it.product, stage: 'order', language: 'en', quantity: it.quantity ?? 1, values: it.values };
      return { line: it.line, mark: it.mark, input, result: evaluate(tariff, input) };
    }),
  };
}

const win = (line, mark, product, values, quantity = 1) => ({ line, mark, product, quantity, values });
const WINDOW_ORDERS = {
  'order-windows-and-shutters': {
    id: 'D-2026-00417', reference: 'Smith site',
    items: [
      win(1, 'Kitchen', 'pvc_1', { width: 1200, height: 1400, opening: 'tilt_turn', hinge: 'left', interior: 'white', exterior: 'anthracite', glazing_type: 'double', glass: 'clear' }),
      win(2, 'Pantry', 'pvc_1', { width: 1200, height: 1400, opening: 'tilt_turn', hinge: 'left', interior: 'white', exterior: 'anthracite', glazing_type: 'double', glass: 'clear' }),
      win(3, 'Landing', 'pvc_1', { width: 800, height: 1200, opening: 'fixed', hinge: 'left', interior: 'white', exterior: 'white', glazing_type: 'acoustic', glass: 'frosted' }),
      win(4, 'Bathroom', 'pvc_1', { width: 700, height: 900, opening: 'casement', hinge: 'right', handle_height: 500, interior: 'anthracite', exterior: 'anthracite', glazing_type: 'double', glass: 'frosted' }),
      win(5, 'Living room', 'pvc_2', { width: 2000, height: 1400, opening: 'tilt_turn', interior: 'white', exterior: 'white', glazing_type: 'triple', glass: 'clear' }),
      win(6, 'Bedroom 1', 'pvc_2', { width: 1800, height: 1400, opening: 'tilt_turn', interior: 'white', exterior: 'anthracite', glazing_type: 'double', glass: 'clear' }),
      win(7, 'Bedroom 2', 'pvc_2', { width: 1800, height: 1400, opening: 'tilt_turn', interior: 'white', exterior: 'anthracite', glazing_type: 'double', glass: 'clear' }),
      win(8, 'Living room', 'rs_box', { width: 2000, height: 1400, box_shape: 'square', slat_color: 'anthracite', motor: 'radio' }),
      win(9, 'Bedroom 1', 'rs_box', { width: 1800, height: 1400, box_shape: 'round', slat_color: 'white', motor: 'strap' }),
      win(10, 'Garage', 'rs_box', { width: 2400, height: 2000, box_shape: 'chamfered', slat_color: 'oak', motor: 'radio' }),
    ],
  },
};
const DOOR_ORDERS = {
  'order-doors': {
    id: 'D-2026-00418', reference: 'Jones house',
    items: [
      win(1, 'Front door', 'door_alu', { width: 1000, height: 2100, model: 'glazed_half', privacy: 'frosted', exterior: 'anthracite', interior: 'white', hinge: 'left', direction: 'inward', lock: 'motorised' }),
      win(2, 'Side door', 'door_alu', { width: 900, height: 2100, model: 'plain', exterior: 'green', interior: 'white', hinge: 'right', direction: 'outward', lock: 'manual' }),
      win(3, 'Garden door', 'door_alu', { width: 900, height: 2100, model: 'grooves', exterior: 'white', interior: 'white', hinge: 'right', direction: 'inward', lock: 'manual' }),
      win(4, 'Cellar door', 'door_alu', { width: 900, height: 2100, model: 'grooves', exterior: 'white', interior: 'white', hinge: 'right', direction: 'inward', lock: 'manual' }),
      win(5, 'Studio', 'door_alu', { width: 1100, height: 2300, model: 'glazed_strip', privacy: 'clear', exterior: 'anthracite', interior: 'anthracite', hinge: 'left', direction: 'outward', lock: 'motorised' }),
    ],
  },
};

const PACKAGES = { window: WINDOW_ORDERS, 'entrance-door': DOOR_ORDERS };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const name of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(PACKAGES)) {
    const dir = path.join(EXAMPLES, name);
    const tariff = loadTariff(dir);
    for (const [file, spec] of Object.entries(PACKAGES[name])) {
      const contentSha256 = tariffContentSha256(dir);
      const head = tariff.document.tariff;
      const order = buildOrder(tariff, { ...spec, tariffRef: { id: head.id, version: head.version, contentSha256 } });
      const report = checkOrder(tariff, order, { contentSha256 });
      if (!report.ok) throw new Error(`${name}/${file}: ${JSON.stringify(report).slice(0, 600)}`);
      const out = path.join(dir, 'factory', 'examples', `${file}.json`);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, JSON.stringify(order, null, 2) + '\n');
      console.log(`${path.relative(EXAMPLES, out)}: ${order.items.length} items`);
    }
  }
}
