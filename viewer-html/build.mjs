// Builds dist/oqf-viewer.html: one file with the page, its style sheet, the script (React, the reference reader and the viewer,
// bundled by esbuild) and the embedded examples. Usage: node build.mjs
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const spec = join(here, '..', '..', 'spec', 'examples');

// esbuild and React come from this folder's node_modules (npm install), else from OQF_NODE_MODULES
const roots = [join(here, 'node_modules'), process.env.OQF_NODE_MODULES].filter((p) => p && existsSync(join(p, 'esbuild')));
if (!roots.length) throw new Error('esbuild not found: run `npm install` in tools/viewer-html, or set OQF_NODE_MODULES');
const nodeModules = roots[0];
const esbuild = await import(pathToFileURL(join(nodeModules, 'esbuild', 'lib', 'main.js')).href);

// the examples of the specification repository, embedded as { id, title, blurb, group, files: { path: text } }:
// the showcase package first (when they exist in the checkout), then the smaller examples
const SMALL = [
  ['pergola', 'Pergola with screens', 'A bioclimatic pergola that holds vertical screens as components: grids, rules and eco-contribution.'],
  ['roller-shutter', 'Roller shutter', 'A made-to-measure shutter with a price grid by height and width, motors and accessories.'],
  ['window', 'Windows in three languages', 'PVC and aluminium windows, French and Dutch catalogues, two markets, measures and performances.'],
  ['entrance-door', 'Entrance door', 'A door with side panels, glazing and hardware, and the certifications it carries.'],
  ['kitchen-cabinet', 'Kitchen base cabinet', 'A cabinet made of products: fronts, worktop and inserts, each priced on its own, sized by the cabinet.'],
  ['bathroom-vanity', 'Bathroom vanity unit', 'A vanity with its basin top, mirror or mirror cabinet and taps; rules of the unit read its children.'],
  ['office-bench', 'Office bench', 'Two to six face-to-face desks on one frame, with acoustic screens and pedestals.'],
  ['fitted-wardrobe', 'Fitted wardrobe', 'A made-to-measure wardrobe split into bays, each a product, behind sliding or hinged doors.'],
  ['bicycle', 'City bike', 'Another trade, three levels deep: bike, wheels, tyres, and panniers.'],
  ['supplier-agreements', 'Supplier agreements', 'Promotions, a negotiated net price, a franco and a code to type, granted by the supplier on the purchase price: load the agreements, type AUTOMNE26, move the order date.'],
  ['dealer-conditions', 'Dealer conditions in layers', 'Supplier, software and dealer conditions added up: discounts in cascade, restrictions that hide, grey out or warn, by country and by date, and the purchase after each layer.'],
  ['car', 'Sedan with trims and packs', 'A trim to choose first (essential, medium, premium); option packs include, reprice or remove options.'],
];
function readDir(dir, base = dir) {
  const out = {};
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) Object.assign(out, readDir(p, base));
    else if (/\.(json|svg|png|jpe?g|webp)$/.test(e)) out[relative(base, p).split('\\').join('/')] = /\.json$/.test(e) ? readFileSync(p, 'utf8') : readFileSync(p).toString('base64');
  }
  return out;
}
/** Embedded examples are minified (the page is one file): the JSON loses its indentation and the manifest is rewritten for the new bytes. */
function minify(files) {
  for (const [p, t] of Object.entries(files)) if (/\.json$/.test(p) && p !== 'manifest.json') files[p] = JSON.stringify(JSON.parse(t));
  if (files['manifest.json']) {
    const m = JSON.parse(files['manifest.json']);
    const bytes = (p) => (/\.json$/.test(p) ? Buffer.from(files[p]) : Buffer.from(files[p], 'base64'));
    m.files = Object.keys(files).filter((p) => p !== 'manifest.json').sort((a, b) => a.localeCompare(b)).map((p) => ({ path: p, sha256: createHash('sha256').update(bytes(p)).digest('hex') }));
    files['manifest.json'] = JSON.stringify(m);
  }
  return files;
}
const examples = [];
if (existsSync(join(spec, 'showcase'))) {
  // one package for every language: the texts are inline in English and French; the title and blurb follow the interface language
  const files = minify(readDir(join(spec, 'showcase')));
  const label = JSON.parse(files['tariff.json']).tariff?.label ?? {};
  const titles = typeof label === 'string' ? { en: label } : label;
  examples.push({ id: 'showcase', group: 'showcase', title: titles.en ?? 'showcase', titles, blurb: 'Eleven product families with their options, rules and prices.', blurbs: { en: 'Eleven product families with their options, rules and prices.', fr: 'Onze familles de produits, avec leurs options, leurs règles et leurs prix.' }, files });
}
for (const [id, title, blurb] of SMALL) {
  const files = readDir(join(spec, id));
  delete files['order.json']; // not part of the tariff
  delete files['scenarios.json']; // the reader's scenarios of supplier-agreements: they are not shown here
  minify(files);
  examples.push({ id, group: 'small', title, blurb, files });
}

const virtual = {
  name: 'virtual-examples',
  setup(b) {
    b.onResolve({ filter: /^virtual:examples$/ }, () => ({ path: 'examples', namespace: 'virtual' }));
    b.onLoad({ filter: /.*/, namespace: 'virtual' }, () => ({ contents: `export default ${JSON.stringify(examples)};`, loader: 'js' }));
  },
};

const common = { bundle: true, write: false, minify: true, target: ['es2022'], jsx: 'automatic', loader: { '.css': 'text' }, plugins: [virtual], nodePaths: [nodeModules], legalComments: 'none', define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'warning', logOverride: { 'import-is-undefined': 'silent' } };
const result = await esbuild.build({ ...common, entryPoints: [join(here, 'src', 'main.jsx')], format: 'iife' });
const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = readFileSync(join(here, 'src', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/ ?([{};:,>]) ?/g, '$1');

/** The page. `plugin`: the text of an optional 3D plugin script, inlined before the viewer (demo build only). */
function page(plugin = '') {
  // no network except what "open from a URL" needs: https fetches (and the images of that package); the 3D demo build also allows workers
  const csp = `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob: https:; connect-src https:; ${plugin ? "worker-src blob:; " : ''}base-uri 'none'; form-action 'none'`;
  // the content of #root is what shows while the rest of the file is downloading; React replaces it
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>OpenQuote Format viewer</title>
<meta name="description" content="Open an OpenQuote Format price list, configure a product and see the price. Works offline, in one file.">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%231f4fbf'/%3E%3Cpath d='M8 9h16M8 16h16M8 23h10' stroke='%23fff' stroke-width='3' stroke-linecap='round'/%3E%3C/svg%3E">
<style>${css}</style>
</head>
<body>
<div id="root"><h1 class="oqf-sr">OpenQuote Format viewer and configurator</h1><p class="oqf-boot">Loading… <span lang="fr">Chargement…</span></p></div>
<noscript><style>.oqf-boot{display:none}</style>This viewer needs JavaScript. It runs entirely in your browser and sends nothing anywhere.</noscript>
${plugin ? `<script>${plugin.replace(/<\/script/gi, '<\\/script')}</script>\n` : ''}<script>${js}</script>
</body>
</html>
`;
}
mkdirSync(join(here, 'dist'), { recursive: true });
const html = page();
writeFileSync(join(here, 'dist', 'oqf-viewer.html'), html);
console.log(`dist/oqf-viewer.html: ${(html.length / 1024).toFixed(0)} KB (script ${(js.length / 1024).toFixed(0)} KB)`);

// the demo build with the optional 3D plugin, when the (private) render-3d bundle exists next to this repository
const plugin3d = join(here, '..', '..', 'render-3d', 'dist', 'oqf-3d-plugin.js');
if (existsSync(plugin3d)) {
  const h3 = page(readFileSync(plugin3d, 'utf8'));
  writeFileSync(join(here, 'dist', 'oqf-viewer-3d.html'), h3);
  console.log(`dist/oqf-viewer-3d.html: ${(h3.length / 1024).toFixed(0)} KB (local demo, not for publication)`);
}

// the component for other React applications: an ES module, React left to the host, the style sheet injected on import
const lib = await esbuild.build({ ...common, entryPoints: [join(here, 'src', 'lib.jsx')], format: 'esm', external: ['react', 'react-dom', 'react/jsx-runtime'] });
writeFileSync(join(here, 'dist', 'oqf-viewer-react.js'), lib.outputFiles[0].text);
console.log(`dist/oqf-viewer-react.js: ${(lib.outputFiles[0].text.length / 1024).toFixed(0)} KB (React not included)`);
