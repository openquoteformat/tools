import { useRef, useState } from 'react';
import { Icon } from './icons.jsx';
import { PHASES } from '../engine.js';
import { productPictogram } from '../pictogram.js';
import { Problems } from './Panels.jsx';
import { t, UI_LANGS } from '../i18n.js';

const DEMO = [
  { type: 'window/casement', width: 1800, height: 1400, leaves: [{ opening: 'tilt-turn', hinge: 'left' }, { opening: 'casement', hinge: 'right' }], interiorColor: { ral: '9016' } },
  { type: 'door/entrance', width: 900, height: 2100, hinge: 'left', panel: 'glazed', exteriorColor: { ral: '7016' } },
  { type: 'roller-shutter/external', width: 1400, height: 1500, open: 0.25 },
];

/** The first screen: two clear choices side by side (the example price list, or your own file), then the smaller examples. */
export function Landing({ uiLang, onUiLang, onFiles, onUrl, onExample, examples, error, hosted, lastKind, onPickFolder, canLive, lastFolderName, onReopenFolder, problems = [] }) {
  const file = useRef(null), dir = useRef(null);
  const [url, setUrl] = useState('');
  const showcase = examples.filter((e) => e.group === 'showcase');
  const small = examples.filter((e) => e.group !== 'showcase');
  // the example opens in the language of the browser when the showcase has it; the visitor can switch
  const [lang, setLang] = useState(() => (showcase.some((e) => e.language === uiLang) ? uiLang : 'en'));
  const featured = showcase.find((e) => e.language === lang) ?? showcase[0] ?? small[0];
  return (
    <main className="landing">
      <div className="seg uiswitch uiswitch--landing" role="group" aria-label={t('ui.language')} title={t('ui.language')}>{UI_LANGS.map((l) => <button key={l} type="button" aria-pressed={l === uiLang} onClick={() => onUiLang(l)}>{l.toUpperCase()}</button>)}</div>
      <section className="landing__hero">
        <p className="eyebrow">{t('landing.eyebrow')}</p>
        <h1>{t('landing.h1a')}<em>{t('landing.h1b')}</em></h1>
        <p className="lead">{t('landing.lead')}</p>
      </section>
      {error && <div className="alert alert--error" role="alert"><Icon name="warn" /><div>{error}</div></div>}
      {problems.length > 0 && <Problems problems={problems} compact />}
      <div className="choices">
        <section className="choice choice--example" aria-labelledby="choice-a">
          <p className="eyebrow">{t('landing.startHere')}</p>
          <h2 id="choice-a">{t('landing.openExampleTitle')}</h2>
          {featured?.language && <p className="choice__tariff mono" lang={featured.language}>{featured.title}</p>}
          <p lang={featured?.language}>{featured ? featured.blurb : t('landing.exampleFallback')}</p>
          <div className="landing__pictos" aria-hidden="true">{DEMO.map((v, i) => <span key={i} dangerouslySetInnerHTML={{ __html: productPictogram(v, 70) }} />)}</div>
          <div className="choice__actions">
            <button className="btn" onClick={() => featured && onExample(featured.id)}><Icon name="cube" size={16} />{t('landing.openExample')}</button>
            {showcase.length > 1 && <div className="seg" role="group" aria-label={t('landing.exampleLang')}>{showcase.map((e) => <button key={e.id} type="button" aria-pressed={e.language === lang} onClick={() => setLang(e.language)}>{e.language.toUpperCase()}</button>)}</div>}
          </div>
        </section>
        <section className="choice choice--file" aria-labelledby="choice-b">
          <p className="eyebrow">{t('landing.own')}</p>
          <h2 id="choice-b">{t('landing.openOwn')}</h2>
          <div className="drop__zone">
            <Icon name="upload" size={28} />
            <strong>{t('landing.dropHere')}</strong>
            <span>{t('landing.dropKinds1')}<code>tariff.json</code>{t('landing.dropKinds2')}<code>.zip</code></span>
            <div className="drop__buttons">
              <button className="btn btn--ghost" onClick={() => file.current.click()}><Icon name="file" size={16} />{t('open.chooseFile')}</button>
              <button className="btn btn--ghost" disabled={!canLive} onClick={onPickFolder} title={canLive ? t('open.liveTitle') : t('open.noLiveTitle')}><Icon name="folder" size={16} />{t('open.liveFolder')}</button>
              {!canLive && <button className="btn btn--ghost" onClick={() => dir.current.click()} title={t('landing.snapshotTitle')}><Icon name="folder" size={16} />{t('open.snapshot')}</button>}
              {lastFolderName && <button className="btn btn--ghost" onClick={onReopenFolder}><Icon name="reset" size={16} />{t('open.reopen', { name: lastFolderName })}</button>}
            </div>
            <span className="hint">{canLive ? t('landing.hintLive') : t('landing.hintNoLive')}</span>
            <input ref={file} type="file" hidden accept=".json,.zip,.oqf" multiple onChange={(e) => { onFiles([...e.target.files]); e.target.value = ''; }} />
            <input ref={dir} type="file" hidden webkitdirectory="" directory="" multiple onChange={(e) => { onFiles([...e.target.files]); e.target.value = ''; }} />
          </div>
          <form className="drop__url" onSubmit={(e) => { e.preventDefault(); if (url.trim()) onUrl(url.trim()); }}>
            <label htmlFor="open-url">{t('landing.orAddress')}</label>
            <div className="drop__urlrow">
              <input id="open-url" className="field" inputMode="url" placeholder={t('landing.urlPlaceholder')} value={url} onChange={(e) => setUrl(e.target.value)} spellCheck="false" />
              <button className="btn" type="submit" disabled={!url.trim()}><Icon name="link" size={16} />{t('open.go')}</button>
            </div>
          </form>
        </section>
      </div>
      {small.length > 0 && (
        <section className="examples">
          <h2>{t('landing.small')}</h2>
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
        <span><Icon name="lock" size={14} /> {t('landing.local')}</span>
        {hosted && <a href="oqf-viewer.html" download>{t('landing.offline')}</a>}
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
        <p className="eyebrow">{t('loading.eyebrow')}</p>
        <h2>{t('loading.title')}</h2>
        <div className="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(fraction * 100)}><i style={{ width: `${Math.max(4, fraction * 100)}%` }} /></div>
        <ol className="phases">
          {PHASES.slice(0, 4).map(([k, label], i) => <li key={k} className={i < at ? 'done' : i === at ? 'now' : ''}><i />{t(`phase.${k}`)}{i === at && detail && k === 'compiling' ? <small>{detail}</small> : null}</li>)}
        </ol>
        <p className="loading__note">{t('loading.note')}</p>
      </div>
    </main>
  );
}
