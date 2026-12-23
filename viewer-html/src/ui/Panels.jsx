import { useMemo, useState } from 'react';
import { Icon } from './icons.jsx';
import { Copy, Empty, downloadText, Seg, useApp } from './common.jsx';
import { coverage, extractCatalogue } from '../../../reader/src/browser.js';
import { groupProblems } from '../diagnostics.js';
import { t, tp, uiLang } from '../i18n.js';
import { translateProblem } from '../i18n-problems.js';

const show = (x) => (x === undefined ? 'undefined' : JSON.stringify(x));

export function Cases({ report, onLoad }) {
  const [open, setOpen] = useState(() => new Set());
  const [only, setOnly] = useState('all');
  if (!report || report.total === 0) return <Empty icon="beaker" title={t('cases.none')}>{t('cases.noneBody1')}<code>conformance/cases.json</code>{t('cases.noneBody2')}</Empty>;
  const all = report.files.flatMap((f) => f.cases.map((c) => ({ ...c, file: f.file })));
  const shown = all.filter((c) => only === 'all' || (only === 'fail' ? !c.ok : c.ok));
  const pct = Math.round((report.passed / report.total) * 100);
  return (
    <div className="panelpage">
      <header className={`verdict ${report.failed ? 'verdict--fail' : 'verdict--pass'}`}>
        <div><span className="cell-label">{t('cases.title')}</span><strong>{t('cases.pass', { p: report.passed, n: report.total })}</strong></div>
        <div className="verdict__bar" role="img" aria-label={t('cases.pct', { pct })}><i style={{ width: `${pct}%` }} /></div>
        <Seg label={t('cases.filter')} value={only} onChange={setOnly} options={[['all', t('cases.all', { n: report.total })], ['fail', t('cases.failing', { n: report.failed })], ['pass', t('cases.passing', { n: report.passed })]]} />
      </header>
      <ul className="cases">
        {shown.map((c) => {
          const o = open.has(c.file + c.id);
          return (
            <li key={c.file + c.id} className={c.ok ? 'is-pass' : 'is-fail'}>
              <button className="case__head" aria-expanded={o} onClick={() => { const s = new Set(open); o ? s.delete(c.file + c.id) : s.add(c.file + c.id); setOpen(s); }}>
                <Icon name={c.ok ? 'check' : 'x'} size={16} /><strong className="mono">{c.id}</strong><span className="case__desc">{c.description}</span><Icon name="down" size={15} className="case__chev" />
              </button>
              {o && (
                <div className="case__body">
                  {c.description && <p>{c.description}</p>}
                  {c.error && <div className="msg msg--error"><Icon name="warn" size={15} /><span>{c.error}</span></div>}
                  {c.differences.length > 0 && (
                    <table className="lines"><thead><tr><th>{t('cases.path')}</th><th>{t('cases.expected')}</th><th>{t('cases.got')}</th></tr></thead>
                      <tbody>{c.differences.map((d, i) => <tr key={i}><td className="mono">{d.path}{d.note && <small> {d.note}</small>}</td><td className="mono">{show(d.expected)}</td><td className="mono diff-got">{show(d.actual)}</td></tr>)}</tbody></table>
                  )}
                  {c.input && <div className="case__actions"><button className="btn btn--ghost btn--sm" onClick={() => onLoad(c.input)}><Icon name="sliders" size={15} />{t('cases.load')}</button><Copy text={JSON.stringify(c.input, null, 2)} label={t('sum.copyInput')} /></div>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function Translations() {
  const { baseTariff: tariff, summary } = useApp(); // the texts of the supplier, without the names of the dealer
  const tags = useMemo(() => { // the declared languages, then catalogue tags not already there (tags compare without case)
    const seen = new Set(summary.languages.map((t) => t.toLowerCase()));
    return [...summary.languages, ...(tariff.catalogues.tags?.() ?? []).filter((t) => !seen.has(t))];
  }, [summary, tariff]);
  const [tag, setTag] = useState(tags.find((t) => t !== summary.defaultLanguage) ?? summary.defaultLanguage);
  const [custom, setCustom] = useState('');
  const covs = useMemo(() => tags.map((t) => { const c = coverage(tariff, t); return { tag: t, total: c.total, present: c.present.length, missing: c.missing }; }), [tariff, tags]);
  const cur = covs.find((c) => c.tag === tag) ?? (() => { try { const c = coverage(tariff, tag); return { tag, total: c.total, present: c.present.length, missing: c.missing }; } catch { return null; } })();
  return (
    <div className="panelpage">
      <p className="hint">{t('tr.defaultLang')}<b>{summary.defaultLanguage}</b>.{t('tr.fallback1')}<span className="mono">fr-BE → fr → {t('tr.default')}</span>{t('tr.fallback2')}</p>
      <div className="langs">
        {covs.map((c) => {
          const pct = c.total ? Math.round((c.present / c.total) * 100) : 100;
          return (
            <button key={c.tag} className={`lang${c.tag === tag ? ' is-active' : ''}`} onClick={() => setTag(c.tag)} aria-pressed={c.tag === tag}>
              <strong className="mono">{c.tag}</strong>{c.tag === summary.defaultLanguage && <span className="chip">{t('tr.default')}</span>}
              <span className="lang__bar"><i style={{ width: `${pct}%` }} /></span>
              <span className="lang__n">{t('tr.texts', { p: c.present, n: c.total, pct })}</span>
            </button>
          );
        })}
      </div>
      <form className="inline-form" onSubmit={(e) => { e.preventDefault(); if (custom.trim()) { setTag(custom.trim()); } }}>
        <label>{t('tr.checkOther')}<input className="field field--sm" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder={t('tr.checkPlaceholder')} /></label><button className="btn btn--ghost btn--sm">{t('tr.check')}</button>
      </form>
      {cur && (
        <section className="panel">
          <header className="panel__head"><h3>{tp('tr.fallsBack', cur.missing.length, { tag: cur.tag })}</h3>
            <button className="btn btn--ghost btn--sm" onClick={() => downloadText(`${cur.tag}.json`, JSON.stringify(extractCatalogue(tariff, cur.tag), null, 2))}><Icon name="download" size={15} />{t('tr.draft')}</button></header>
          {cur.missing.length === 0 ? <p className="hint">{t('tr.complete')}</p> : (
            <table className="lines"><thead><tr><th>{t('tr.key')}</th><th>{t('tr.fallsTo')}</th><th>{t('tr.text')}</th></tr></thead>
              <tbody>{cur.missing.slice(0, 300).map((m) => <tr key={m.key}><td className="mono">{m.key}</td><td className="mono">{m.fallbackTag ?? '—'}</td><td>{String(m.fallbackText ?? '')}</td></tr>)}</tbody></table>
          )}
          {cur.missing.length > 300 && <p className="hint">{t('tr.more', { n: cur.missing.length - 300 })}</p>}
        </section>
      )}
    </div>
  );
}

function highlight(json) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return esc(json).replace(/("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/g, (m, s, colon, num, kw) => (s ? (colon ? `<span class="j-k">${s}</span>${colon}` : `<span class="j-s">${s}</span>`) : `<span class="j-n">${num ?? kw}</span>`));
}

export function JsonView({ input, result, tariff, name }) {
  const [what, setWhat] = useState('input');
  const text = useMemo(() => {
    const v = what === 'input' ? input : what === 'result' ? result : tariff.document;
    return v ? JSON.stringify(v, null, 2) : '';
  }, [what, input, result, tariff]);
  const big = text.length > 400000;
  return (
    <div className="panelpage">
      <header className="panel__head">
        <Seg label={t('json.document')} value={what} onChange={setWhat} options={[['input', t('json.input')], ['result', t('json.result')], ['tariff', t('json.tariff')]]} />
        <span className="panel__spacer" />
        <Copy text={text} /><button className="btn btn--ghost btn--sm" onClick={() => downloadText(`${what === 'tariff' ? name : input?.product ?? 'item'}-${what}.json`, text)}><Icon name="download" size={15} />{t('common.download')}</button>
      </header>
      {!text ? <Empty icon="braces" title={t('json.nothing')}>{t('json.nothingBody')}</Empty>
        : <pre className="json" tabIndex={0} dangerouslySetInnerHTML={{ __html: highlight(big ? text.slice(0, 400000) : text) + (big ? t('json.cut') : '') }} />}
    </div>
  );
}

/** The excerpt of a file around a syntax error, with line numbers and a caret under the column. */
function Excerpt({ location }) {
  return (
    <pre className="excerpt" tabIndex={0} aria-label={t('prob.lines', { line: location.line })}>
      {location.excerpt.map((l) => (
        <span key={l.n} className={l.caret !== null ? 'excerpt__bad' : undefined}>
          <i>{String(l.n).padStart(4)}</i>{` ${l.text}\n`}
          {l.caret !== null && <><i>{'    '}</i>{` ${' '.repeat(Math.max(0, l.caret - 1))}^ ${t('prob.lineCol', { line: location.line, column: location.column })}\n`}</>}
        </span>
      ))}
    </pre>
  );
}

function ProblemCard({ p: raw, onGo, canGo }) {
  const p = translateProblem(raw);
  const [open, setOpen] = useState(p.severity === 'error' && !!p.location);
  const target = canGo(p);
  return (
    <li className={`problem problem--${p.severity}`}>
      <button className="problem__head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={p.severity === 'error' ? 'warn' : 'info'} size={17} />
        <span className="problem__text"><strong>{p.title}</strong><span>{p.message}</span></span>
        <Icon name="down" size={15} className="case__chev" />
      </button>
      <div className="problem__meta">
        <span className="chip">{p.rule}</span>
        {p.path && <code className="problem__path">{p.path}</code>}
        {p.blocking && <span className="chip chip--err">{t('prob.blocks')}</span>}
      </div>
      {open && (
        <div className="problem__body">
          <p>{p.explanation}</p>
          {p.location && <Excerpt location={p.location} />}
          {p.snippet && <><span className="cell-label">{t('prob.textConcerned')}</span><pre className="excerpt" tabIndex={0}>{p.snippet}</pre></>}
          {target && <button className="btn btn--ghost btn--sm" onClick={() => onGo(p)}><Icon name="sliders" size={15} />{t('prob.show')}</button>}
        </div>
      )}
    </li>
  );
}

/** The problems of a package, like an IDE: grouped by file, errors first, each one expandable. */
export function Problems({ problems, onGo = () => {}, canGo = () => null, compact = false }) {
  const [only, setOnly] = useState('all');
  const errors = problems.filter((p) => p.severity === 'error').length;
  const warnings = problems.length - errors;
  const blocking = problems.some((p) => p.blocking);
  const groups = groupProblems(problems.filter((p) => only === 'all' || p.severity === (only === 'errors' ? 'error' : 'warning')));
  return (
    <div className={`panelpage problems${compact ? ' problems--compact' : ''}`}>
      <header className={`verdict ${blocking ? 'verdict--fail' : errors || warnings ? 'verdict--warn' : 'verdict--pass'}`}>
        <div>
          <span className="cell-label">{t('prob.check')}</span>
          <strong>{blocking ? tp('prob.cannot', errors) : errors ? tp('prob.toLook', errors) : warnings ? t('prob.usable') : t('prob.none')}</strong>
          <span className="problems__counts"><b>{errors}</b> {t(`prob.counts.e.${errors === 1 || (errors === 0 && uiLang() === 'fr') ? 'one' : 'other'}`)} · <b>{warnings}</b> {t(`prob.counts.w.${warnings === 1 || (warnings === 0 && uiLang() === 'fr') ? 'one' : 'other'}`)}</span>
        </div>
        <span />
        {problems.length > 0 && <Seg label={t('cases.filter')} value={only} onChange={setOnly} options={[['all', t('prob.allN', { n: problems.length })], ['errors', t('prob.errorsN', { n: errors })], ['warnings', t('prob.warningsN', { n: warnings })]]} />}
      </header>
      {blocking && <p className="hint">{t('prob.nothingEval')}{compact ? '' : t('prob.liveReload')}.</p>}
      {problems.length === 0 && <Empty icon="check" title={t('prob.sound')}>{t('prob.soundBody')}</Empty>}
      {groups.map((g) => (
        <section className="panel problems__group" key={g.file}>
          <h3><code>{g.file === '(general)' ? t('prob.general') : g.file}</code>{g.errors > 0 && <span className="badge-count badge-count--err">{g.errors}</span>}{g.warnings > 0 && <span className="badge-count">{g.warnings}</span>}</h3>
          <ul className="problemlist">{g.problems.slice(0, 200).map((p, i) => <ProblemCard key={`${p.file}-${i}-${p.message}`} p={p} onGo={onGo} canGo={canGo} />)}</ul>
          {g.problems.length > 200 && <p className="hint">{t('prob.moreInFile', { n: g.problems.length - 200 })}</p>}
        </section>
      ))}
    </div>
  );
}
