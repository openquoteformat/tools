import { useRef, useState } from 'react';
import { Icon } from './icons.jsx';
import { PHASES } from '../engine.js';
import { productPictogram } from '../pictogram.js';
import { Problems } from './Panels.jsx';

const DEMO = [
  { type: 'window/casement', width: 1800, height: 1400, leaves: [{ opening: 'tilt-turn', hinge: 'left' }, { opening: 'casement', hinge: 'right' }], interiorColor: { ral: '9016' } },
  { type: 'door/entrance', width: 900, height: 2100, hinge: 'left', panel: 'glazed', exteriorColor: { ral: '7016' } },
  { type: 'roller-shutter/external', width: 1400, height: 1500, open: 0.25 },
];

/** The first screen: two clear choices side by side (the example price list, or your own file), then the smaller examples. */
export function Landing({ onFiles, onUrl, onExample, examples, error, hosted, lastKind, onPickFolder, canLive, lastFolderName, onReopenFolder, problems = [] }) {
  const file = useRef(null), dir = useRef(null);
  const [url, setUrl] = useState('');
  const showcase = examples.filter((e) => e.group === 'showcase');
  const small = examples.filter((e) => e.group !== 'showcase');
  // the example opens in the language of the browser when the showcase has it; the visitor can switch
  const [lang, setLang] = useState(() => (/^fr\b/i.test(navigator.language ?? '') && showcase.some((e) => e.language === 'fr') ? 'fr' : 'en'));
  const featured = showcase.find((e) => e.language === lang) ?? showcase[0] ?? small[0];
  return (
    <main className="landing">
      <section className="landing__hero">
        <p className="eyebrow">OpenQuote Format viewer</p>
        <h1>Open a price list. <em>See the price.</em></h1>
        <p className="lead">Configure a product from a tariff and watch the price follow every choice. It runs in your browser: nothing is uploaded, nothing is installed.</p>
      </section>
      {error && <div className="alert alert--error" role="alert"><Icon name="warn" /><div>{error}</div></div>}
      {problems.length > 0 && <Problems problems={problems} compact />}
      <div className="choices">
        <section className="choice choice--example" aria-labelledby="choice-a">
          <p className="eyebrow">A · Start here</p>
          <h2 id="choice-a">Open the example price list</h2>
          {featured?.language && <p className="choice__tariff mono" lang={featured.language}>{featured.title}</p>}
          <p lang={featured?.language}>{featured ? featured.blurb : 'A complete tariff to explore.'}</p>
          <div className="landing__pictos" aria-hidden="true">{DEMO.map((v, i) => <span key={i} dangerouslySetInnerHTML={{ __html: productPictogram(v, 70) }} />)}</div>
          <div className="choice__actions">
            <button className="btn" onClick={() => featured && onExample(featured.id)}><Icon name="cube" size={16} />Open the example</button>
            {showcase.length > 1 && <div className="seg" role="group" aria-label="Language of the example">{showcase.map((e) => <button key={e.id} type="button" aria-pressed={e.language === lang} onClick={() => setLang(e.language)}>{e.language.toUpperCase()}</button>)}</div>}
          </div>
        </section>
        <section className="choice choice--file" aria-labelledby="choice-b">
          <p className="eyebrow">B · Your own tariff</p>
          <h2 id="choice-b">Open your own file</h2>
          <div className="drop__zone">
            <Icon name="upload" size={28} />
            <strong>Drop a price list here</strong>
            <span>a <code>tariff.json</code>, a package folder or a <code>.zip</code></span>
            <div className="drop__buttons">
              <button className="btn btn--ghost" onClick={() => file.current.click()}><Icon name="file" size={16} />Choose a file</button>
              <button className="btn btn--ghost" disabled={!canLive} onClick={onPickFolder} title={canLive ? 'Open a folder and reload it whenever you save a file' : 'Your browser cannot watch a folder (it needs showDirectoryPicker: Chrome or Edge). Use the snapshot folder button instead.'}><Icon name="folder" size={16} />Open a folder (live)</button>
              {!canLive && <button className="btn btn--ghost" onClick={() => dir.current.click()} title="Reads the folder once; pick it again to reload"><Icon name="folder" size={16} />Choose a folder (snapshot)</button>}
              {lastFolderName && <button className="btn btn--ghost" onClick={onReopenFolder}><Icon name="reset" size={16} />Reopen {lastFolderName}</button>}
            </div>
            <span className="hint">{canLive ? 'A live folder reloads when you save a file: handy while you write a tariff.' : 'Live folders need Chrome or Edge. Here a folder is read once; use Reload to read it again.'}</span>
            <input ref={file} type="file" hidden accept=".json,.zip,.oqf" multiple onChange={(e) => { onFiles([...e.target.files]); e.target.value = ''; }} />
            <input ref={dir} type="file" hidden webkitdirectory="" directory="" multiple onChange={(e) => { onFiles([...e.target.files]); e.target.value = ''; }} />
          </div>
          <form className="drop__url" onSubmit={(e) => { e.preventDefault(); if (url.trim()) onUrl(url.trim()); }}>
            <label htmlFor="open-url">Or open it from an address</label>
            <div className="drop__urlrow">
              <input id="open-url" className="field" inputMode="url" placeholder="https://example.com/tariff.json or …/package.zip" value={url} onChange={(e) => setUrl(e.target.value)} spellCheck="false" />
              <button className="btn" type="submit" disabled={!url.trim()}><Icon name="link" size={16} />Open</button>
            </div>
          </form>
        </section>
      </div>
      {small.length > 0 && (
        <section className="examples">
          <h2>Smaller examples</h2>
          <div className="examples__grid">
            {small.map((e) => (
              <button key={e.id} className="example" onClick={() => onExample(e.id)}>
                <span className="example__sheet"><Icon name="cube" size={20} /><span className="mono">examples/{e.id}</span></span>
                <strong>{e.title}</strong>
                <span>{e.blurb}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      <footer className="landing__foot">
        <span><Icon name="lock" size={14} /> Everything stays on your device.</span>
        {hosted && <a href="oqf-viewer.html" download>Download for offline use</a>}
      </footer>
    </main>
  );
}

/** The loading screen: named phases and a progress bar. */
export function Loading({ phase, fraction, detail }) {
  const at = Math.max(0, PHASES.findIndex(([k]) => k === phase));
  return (
    <main className="loading" aria-live="polite">
      <div className="loading__card">
        <p className="eyebrow">Opening</p>
        <h2>Opening the tariff</h2>
        <div className="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(fraction * 100)}><i style={{ width: `${Math.max(4, fraction * 100)}%` }} /></div>
        <ol className="phases">
          {PHASES.slice(0, 4).map(([k, label], i) => <li key={k} className={i < at ? 'done' : i === at ? 'now' : ''}><i />{label}{i === at && detail && k === 'compiling' ? <small>{detail}</small> : null}</li>)}
        </ol>
        <p className="loading__note">A large tariff can take a few seconds to open. After that, every change is instant.</p>
      </div>
    </main>
  );
}
