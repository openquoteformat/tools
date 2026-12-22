// Rule P2 while the HTML is made: a package is data that nobody vouches for, and nothing outside its folder is read, whether a template,
// a setting, the media index or a symbolic link leads there. Every case hides a marker next to the package and looks for it in all that was written.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { build } from '../src/build.js';
import { validatePackage } from '../src/validate.js';
import { hasSpec } from './support.js';
import { cleanup, copyExample, seal, write, manifestOf, writeManifest, mkdir } from './pkg-helpers.js';

after(cleanup);
const MARK = 'OUTSIDEMARKER';
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
/** A copy of the example with secrets next to it (outside), and the `how` of a case applied to it. */
function hostile(how) {
  const pkg = copyExample('roller-shutter'), base = path.dirname(pkg);
  const files = { 's.liquid': MARK, 's.svg': `<svg>${MARK}</svg>`, 's.css': `p::after{content:"${MARK}"}`, 's.md': MARK, 's.json': JSON.stringify({ [MARK]: MARK, images: [], template: MARK }), 's.woff2': MARK };
  for (const [n, t] of Object.entries(files)) fs.writeFileSync(path.join(base, n), t);
  const main = path.join(pkg, 'print/models/price-list/main.liquid');
  const h = {
    pkg, base, out: (n) => path.join(base, n),
    body: (text) => fs.writeFileSync(main, fs.readFileSync(main, 'utf8').replace('{% block body %}', `{% block body %}${text}`)),
    manifest: (f) => { const m = manifestOf(pkg); f(m, m.models.find((x) => x.id === 'price-list')); writeManifest(pkg, m); },
    settings: (f) => { const p = path.join(pkg, 'print/models/price-list/settings.json'), s = JSON.parse(fs.readFileSync(p, 'utf8')); f(s); fs.writeFileSync(p, JSON.stringify(s)); },
    write: (rel, text) => write(pkg, rel, text),
  };
  how(h);
  return h;
}
/** From print/models/price-list (and from its images/ folder) up to the folder that holds the package. */
const UP = '../../../../';
const links = (h, rel, target) => { const l = path.join(h.pkg, rel); fs.mkdirSync(path.dirname(l), { recursive: true }); fs.rmSync(l, { force: true }); fs.symlinkSync(h.out(target), l); };
const image = (name) => (h) => h.body(`{{ "${name(h)}" | img }}`);
const index = (file) => (h) => { h.write('media.json', JSON.stringify({ images: [{ id: 'secret.svg', file: file(h), words: ['zzsecret'] }] })); h.manifest((m) => { delete m.media; }); h.body('{{ "secret.svg" | img }}'); };
const style = (url) => (h) => h.write('models/price-list/style.css', `@font-face{font-family:x;src:url("${url(h)}")} p{font-family:x}`);

const CASES = {
  'img with ..': image(() => '../s.svg'), 'img with a deeper ..': image(() => `${UP}../s.svg`), 'img with an absolute path': image((h) => h.out('s.svg')),
  'img through a symbolic link': (h) => { links(h, 'print/images/l.svg', 's.svg'); h.body('{{ "l.svg" | img }}'); },
  'media index with ..': index(() => '../s.svg'), 'media index with an absolute path': index((h) => h.out('s.svg')),
  'media index through a link': (h) => { links(h, 'media/l.svg', 's.svg'); index(() => 'media/l.svg')(h); },
  'the media index itself outside': (h) => h.manifest((m) => { m.media = '../../s.json'; }),
  'url() with ..': style(() => `${UP}s.woff2`), 'url() with an absolute path': style((h) => h.out('s.woff2')),
  'a font through a link': (h) => { links(h, 'print/models/price-list/f.woff2', 's.woff2'); style(() => 'f.woff2')(h); },
  'render with ..': (h) => h.body(`{% render "${UP}s.liquid" %}`),
  'render through a link': (h) => { links(h, 'print/shared/l.liquid', 's.liquid'); h.body('{% render "l" %}'); },
  'layout with an absolute path': (h) => h.write('models/price-list/main.liquid', `{% layout "${h.out('s')}" %}`),
  'layout with ..': (h) => h.write('models/price-list/main.liquid', `{% layout "${UP}s" %}`),
  'the template of the settings': (h) => h.manifest((m, x) => { x.template = `${UP}s.liquid`; }),
  'a style sheet of the settings': (h) => h.settings((s) => { s.css = [`${UP}s.css`]; }),
  'a style sheet that is a link': (h) => links(h, 'print/models/price-list/style.css', 's.css'),
  'extends': (h) => h.settings((s) => { s.extends = '../../s.json'; }),
  'the path of a model': (h) => h.manifest((m, x) => { x.path = '../../'; x.settings = 's.json'; }),
  'a data file that is a link': (h) => links(h, 'print/models/price-list/data/d.json', 's.json'),
  'the variables that are a link': (h) => links(h, 'print/models/price-list/variables.json', 's.json'),
  'a Markdown page with ..': (h) => h.manifest((m, x) => { delete x.template; x.pages = [`${UP}s.md`]; }),
  'a Markdown page that is a link': (h) => { links(h, 'print/models/price-list/p.md', 's.md'); h.manifest((m, x) => { delete x.template; x.pages = ['p.md']; }); },
  'another package': (h) => h.settings((s) => { s.packages = { other: '../../../../s.json' }; }),
};

describe('nothing outside the package is read while the HTML is made', { skip: !hasSpec && 'spec examples not found' }, () => {
  for (const [name, how] of Object.entries(CASES)) test(name, async () => {
    const h = hostile(how);
    seal(h.pkg);
    const out = mkdir();
    // refused by the renderer (rule P2), or before it by the reader, which refuses a symbolic link in a package
    await assert.rejects(build({ package: h.pkg, model: 'price-list', out, rights: 'off' }), (e) => e.rule === 'P2' || /symbolic link|link/i.test(e.message) || assert.fail(e.message));
    for (const f of walk(out)) assert.ok(!fs.readFileSync(f, 'utf8').includes(MARK), `${path.relative(out, f)} holds the marker`);
    const v = await validatePackage(h.pkg, { model: 'price-list' });
    assert.ok(v.violations.length, 'validate refuses it too');
    assert.ok(!JSON.stringify(v).includes(MARK), 'and says nothing of what the file holds');
  });
  test('include is not a tag of a template (Part 3 §5.1): its file is never opened', async () => {
    for (const name of [`${UP}s`, 'ABS']) {
      const h = hostile((x) => x.body(`{% include "${name === 'ABS' ? x.out('s') : name}" %}`)); seal(h.pkg);
      const r = await build({ package: h.pkg, model: 'price-list', out: mkdir(), rights: 'off' });
      assert.ok(!r.html.includes(MARK)); assert.equal(r.report.errors[0].code, 'tag-not-allowed');
    }
  });
  test('an id of the media index cannot write outside images/', async () => {
    const h = hostile((x) => { index(() => 'print/images/shutter.svg')(x); x.write('media.json', JSON.stringify({ images: [{ id: '../../escaped.svg', file: 'print/images/shutter.svg', words: ['zzsecret'] }] })); x.write('models/price-list/main.liquid', fs.readFileSync(path.join(x.pkg, 'print/models/price-list/main.liquid'), 'utf8').replace('"secret.svg" | img', '"../../escaped.svg" | img')); });
    seal(h.pkg);
    const out = mkdir();
    await build({ package: h.pkg, model: 'price-list', out: path.join(out, 'a', 'b'), rights: 'off' });
    assert.ok(fs.readdirSync(path.join(out, 'a', 'b', 'images')).some((f) => f.includes('escaped')), 'the image of the index was copied');
    assert.ok(!fs.existsSync(path.join(out, 'a', 'escaped.svg')) && !fs.existsSync(path.join(out, 'escaped.svg')));
  });
  test('a library named outside the package is not opened (validate reports P2)', async () => {
    const h = hostile((x) => x.manifest((m) => { m.libs = [{ id: 'x', role: 'other', version: '1', license: 'MIT', path: '../../s.json', sha256: '0'.repeat(64) }]; }));
    seal(h.pkg);
    const v = await validatePackage(h.pkg, { model: 'price-list' });
    assert.ok(v.rules.includes('P2') && !v.rules.includes('P5'), JSON.stringify(v.violations));
  });
  test('a file of the package is read, `..` included', async () => {
    const h = hostile((x) => x.body('{{ "../../../images/shutter.svg" | img }}'));
    seal(h.pkg);
    await build({ package: h.pkg, model: 'price-list', out: mkdir(), rights: 'off' });
  });
});
