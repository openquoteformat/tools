import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import examples from 'virtual:examples';
import { Icon } from './icons.jsx';
import { Ctx, Sheet, Seg, Copy, downloadText, Boundary } from './common.jsx';
import { Landing, Loading } from './Landing.jsx';
import { Catalogue, Tree } from './Catalogue.jsx';
import { Configurator } from './Configurator.jsx';
import { Summary, SummaryBar } from './Summary.jsx';
import { Cases, Translations, JsonView, Problems } from './Panels.jsx';
import { useDebounced, useMedia } from './hooks.js';
import { openPackage } from '../engine.js';
import { readZip } from '../zip.js';
import { filesFromList, mediaUrls } from '../package.js';
import { filesFromDrop } from '../dropfiles.js';
import { evaluateView, freshInput, cleanInput, nodeAt, catalogueView, rangeIndex, imageOf, VARIANTS } from '../model.js';
import { searchProducts } from '../search.js';
import { whatChanged } from '../format.js';
import { choiceEffect } from '../delta.js';
import { runAllCases } from '../cases.js';
import { fromIssues, runtimeProblem } from '../diagnostics.js';
import { encodeState, decodeState } from '../state.js';
import { agreementDocs, conditionRowsOf, conditionLayers, enabledLayers, plannedDate, todayIso } from '../agreements.js';
import { supportsFolderPicker, readDirectory, changedPaths, manifestFor, rememberFolder, recallFolder, ensureAccess } from '../livefolder.js';
import { loadFromUrl, UrlError, mediaAddress } from '../url.js';
import { productPictogram } from '../pictogram.js';
import { changesSince, editionFor, emptySettings, nameLayers, readSettings, rename, seen, toggleMark, withEdition } from '../edition.js';
import { buildSearchIndex } from '../search.js';
import { MySettings, Star } from './MySettings.jsx';
import { resolvePlugin3d } from './View3D.jsx';
import { describe, labelText, markedBy, validateDealerSettings } from '../../../reader/src/browser.js';
import { t, tp, setUiLang, detectUiLang, matchLanguage, uiLangOf, UI_LANGS } from '../i18n.js';

const enc = new TextEncoder();
const THEMES = ['auto', 'light', 'dark'];
function applyTheme(t) { if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = t; }
const hosted = /^https?:$/.test(location.protocol);

/** The state of the supplier agreements panel: documents `{ file, doc, on }`, codes typed, dealer id, groups (a text), advantages chosen, delay in days, planned date ('' = today + delay), customer view. */
// `layers`: the dealer conditions as layers (Part 1 sections 13.3, 13.4), from `conditions/` of the package or loaded, each switched on or off
const EMPTY_AGR = { docs: [], layers: [], codes: [], dealer: '', groups: '', choices: [], delay: 30, date: '', customer: false };

function exampleFiles(ex) { return new Map(Object.entries(ex.files).map(([p, t]) => [p, /\.json$/.test(p) ? enc.encode(t) : Uint8Array.from(atob(t), (c) => c.charCodeAt(0))])); }

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(`oqf-viewer.${k}`)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(`oqf-viewer.${k}`, JSON.stringify(v)); } catch { /* private mode */ } },
};

/**
 * The viewer as a React component. Without `tariff` or `files` it is the standalone page (landing, drop zone, examples);
 * with one of them it opens that tariff and is an embeddable viewer.
 * Props: tariff (parsed tariff.json), files ({ path: text | Uint8Array } or Map, for a package: translations, includes, media),
 * language, market, product, input (an explicit configured item), variant ('default' | 'simple' | ...), audience ('technical' | 'simple'),
 * settings (a dealer settings file, Part 5: favourites, names, conditions) and onSettings(settings) when the visitor changes it,
 * theme ('auto' | 'light' | 'dark'), plugin3d (an OQF3D plugin; else window.OQF3D), onChange(item, result), onOpen(summary).
 */
export function OqfViewer(props = {}) {
  const embedded = !!(props.tariff || props.files);
  const [stage, setStage] = useState(embedded ? 'loading' : 'landing'); // landing | loading | ready
  const [progress, setProgress] = useState({ phase: 'reading', fraction: 0 });
  const [error, setError] = useState(null);
  const [doc, setDoc] = useState(null);
  const [input, setInput] = useState(null);
  // the interface language: ?ui= / #ui= (else lang=), else the saved choice, else the browser's; the prop of the React component wins
  const urlParams = useMemo(() => { const q = new URLSearchParams(location.search), h = new URLSearchParams(location.hash.slice(1)); return { ui: h.get('ui') ?? q.get('ui'), lang: h.get('lang') ?? q.get('lang') }; }, []);
  const [uiLang, setUiLangState] = useState(() => (props.uiLanguage ? uiLangOf(props.uiLanguage) ?? 'en' : detectUiLang({ ui: urlParams.ui, lang: urlParams.lang, saved: store.get('ui'), browser: navigator.languages ?? [navigator.language] })));
  setUiLang(uiLang); // before anything below renders: t() reads it
  const uiExplicit = useRef(!!urlParams.ui);
  const [language, setLanguage] = useState(props.language ?? null);
  const [market, setMarket] = useState(props.market ?? '');
  const [variant, setVariant] = useState(() => props.variant ?? store.get('variant') ?? 'default');
  const [audience, setAudience] = useState(() => props.audience ?? store.get('audience') ?? 'technical');
  const [view, setView] = useState('catalogue');
  const [path, setPath] = useState([]);
  const [query, setQuery] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [condRows, setCondRows] = useState({});
  const [agr, setAgr] = useState(EMPTY_AGR); // supplier agreements (section 13.1): the documents, the codes typed, the dealer, the planned order date, the view
  const [theme, setTheme] = useState(() => props.theme ?? new URLSearchParams(location.hash.slice(1)).get('theme') ?? store.get('theme') ?? 'auto');
  const [dragging, setDragging] = useState(false);
  const [settings, setSettings] = useState(() => { const s = props.settings ?? (embedded ? null : store.get('settings')); return s && validateDealerSettings(s).valid ? s : emptySettings(); }); // Part 5: favourites, names, conditions; one file
  const [mySheet, setMySheet] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [menu, setMenu] = useState(false);
  const lastEdit = useRef(null);
  const pending = useRef(null); // state from the address, applied once a tariff is open
  const urlsRef = useRef(null);
  const narrow = useMedia('(max-width: 1060px)');
  const uiLangRef = useRef(uiLang);
  uiLangRef.current = uiLang;

  // ---- opening ----
  const viewRef = useRef('catalogue');
  const beforeProblems = useRef(null);
  const keepNext = useRef(false); // the next opening is a reload: keep what the visitor was doing
  const [live, setLive] = useState(null); // { handle, stamps } while a working folder is watched
  const [toast, setToast] = useState(null);
  const [extra, setExtra] = useState([]); // problems the checks of a package did not make: a file that cannot be opened, an exception
  const [manifestSheet, setManifestSheet] = useState(null);
  const [lastFolder, setLastFolder] = useState(null);
  const folderInput = useRef(null);
  viewRef.current = view;

  const open = useCallback(async (files, source, base = '', opts = {}) => {
    const keep = opts.keep ?? keepNext.current; keepNext.current = false;
    setError(null);
    if (!keep) { setStage('loading'); setProgress({ phase: 'reading', fraction: 0.02 }); }
    try {
      const r = await openPackage(files, { checkHashes: opts.checkHashes !== false, onProgress: (phase, fraction, detail) => { if (!keep) setProgress({ phase, fraction, detail }); } });
      if (!r.pkg.tariff) { // a file that cannot be read (while editing: a half-written JSON): keep what is shown, say what is wrong
        setExtra(r.pkg.problems);
        setError(doc ? t('err.folderUnreadable') : t('err.cannotOpen'));
        if (doc) setView('problems');
        return setStage(doc ? 'ready' : 'landing');
      }
      setExtra([]);
      if (urlsRef.current) for (const u of urlsRef.current.values()) URL.revokeObjectURL(u);
      urlsRef.current = base ? new Map() : mediaUrls(r.pkg.media, (b, type) => URL.createObjectURL(new Blob([b], { type })));
      const s = r.summary;
      setDoc({ ...r, source, base, files });
      if (keep) { // a reload: the product, the inputs, the language, the market and the view stay
        setInput((cur) => (cur && s.products.some((p) => p.id === cur.product) ? cur : null));
        setLanguage((l) => (l && s.languages.includes(l) ? l : s.defaultLanguage));
        if (!s.valid && viewRef.current !== 'problems') { beforeProblems.current = viewRef.current; setView('problems'); }
        else if (s.valid && viewRef.current === 'problems' && beforeProblems.current) { setView(beforeProblems.current); beforeProblems.current = null; }
        setAgr((a) => ({ ...a, docs: agreementDocs(r.pkg.files).map((x) => ({ ...x, on: a.docs.find((d) => d.file === x.file)?.on ?? true })), layers: [...conditionLayers(r.pkg.files).map((x) => ({ ...x, on: a.layers.find((d) => d.file === x.file)?.on ?? true })), ...a.layers.filter((l) => l.loaded)] }));
        setStage('ready');
        return r;
      }
      const st = pending.current; pending.current = null;
      // the tariff language: the address, else the visitor's saved choice, else the browser's (the format's fallback chain), else the tariff's default
      const lang = st?.input?.language ?? matchLanguage([store.get('tariffLang'), uiLangRef.current, ...(navigator.languages ?? [navigator.language])].filter(Boolean), s.languages, s.defaultLanguage);
      setLanguage(lang); setMarket(st?.input?.market ?? s.defaultMarket ?? '');
      if (st?.variant) setVariant(st.variant);
      setPath([]); setQuery(''); setCondRows(conditionRowsOf(r.pkg.files) ?? {});
      { const { off = [], ...rest } = st?.agr ?? {}; setAgr({ ...EMPTY_AGR, docs: agreementDocs(r.pkg.files).map((x) => ({ ...x, on: true })), layers: conditionLayers(r.pkg.files).map((x) => ({ ...x, on: !off.includes(x.file) })), ...rest }); }
      const known = st?.input?.product && s.products.some((p) => p.id === st.input.product);
      setInput(known ? { ...freshInput(st.input.product, {}, s), ...st.input } : null);
      setView(!s.valid ? 'problems' : known ? 'configure' : st?.view && ['cases', 'translations', 'json', 'problems'].includes(st.view) ? st.view : 'catalogue');
      setStage('ready');
      store.set('last', source.kind === 'example' ? { kind: 'example', id: source.id } : source.kind === 'url' ? { kind: 'url', url: source.url } : { kind: 'file' });
      return r;
    } catch (e) { setExtra([runtimeProblem(e, 'opening the package')]); setError(t('err.openFailed', { m: e.message })); setStage(doc ? 'ready' : 'landing'); return null; }
  }, [doc]);

  /** A settings file of a dealer: its favourites, names and conditions, for every tariff. Returns false when the file is something else. */
  const loadSettings = useCallback(async (file) => {
    const r = readSettings(await file.text(), settings); if (!r) return false;
    if (r.error) { setError(t('my.refused', { m: r.error })); return true; }
    setSettings(r.settings); setToast(t('my.loaded')); props.onSettings?.(r.settings); return true;
  }, [settings]); // eslint-disable-line react-hooks/exhaustive-deps
  const openFileList = useCallback(async (list) => {
    if (list.length === 1 && /\.json$/i.test(list[0].name) && await loadSettings(list[0])) return;
    try { const files = await filesFromList(list, readZip); await open(files, { kind: 'file', name: list[0]?.name ?? 'tariff', folder: !!list[0]?.webkitRelativePath }); }
    catch (e) { setError(e.message); setStage(doc ? 'ready' : 'landing'); }
  }, [open, doc, loadSettings]);

  // ---- working folder: open it through the File System Access API, watch it, reload on change ----
  const openFolderHandle = useCallback(async (handle) => {
    setLive(null);
    try {
      const { files, stamps } = await readDirectory(handle);
      const r = await open(files, { kind: 'live', name: handle.name }, '', { checkHashes: false, keep: false });
      if (r) { setLive({ handle, stamps }); rememberFolder(handle); setLastFolder(handle); }
    } catch (e) { setError(t('err.readFolder', { m: e.message })); setStage(doc ? 'ready' : 'landing'); }
  }, [open, doc]);
  const pickFolder = useCallback(async () => {
    if (!supportsFolderPicker()) return folderInput.current?.click(); // Firefox, Safari: a snapshot through <input webkitdirectory>
    try { openFolderHandle(await window.showDirectoryPicker({ mode: 'read' })); } catch (e) { if (e.name !== 'AbortError') setError(t('err.openFolder', { m: e.message })); }
  }, [openFolderHandle]);
  const reopenFolder = useCallback(async () => {
    try { if (lastFolder && (await ensureAccess(lastFolder))) openFolderHandle(lastFolder); else setError(t('err.noAccess')); } catch (e) { setError(e.message); }
  }, [lastFolder, openFolderHandle]);
  useEffect(() => { if (!embedded && supportsFolderPicker()) recallFolder().then((h) => h && setLastFolder(h)); }, [embedded]);
  useEffect(() => {
    if (!live) return undefined;
    let busy = false;
    const check = async () => {
      if (busy) return;
      busy = true;
      try {
        const now = await readDirectory(live.handle, { read: false });
        const changed = changedPaths(live.stamps, now.stamps);
        if (changed.length) {
          const full = await readDirectory(live.handle);
          keepNext.current = true;
          const r = await open(full.files, doc.source, '', { checkHashes: false, keep: true });
          setLive((l) => (l ? { ...l, stamps: full.stamps } : l));
          if (r) setToast(tp('toast.reloaded', changed.length) + (r.summary.valid ? '' : tp('toast.andErrors', r.summary.errors.length)));
        }
      } catch (e) { setToast(t('toast.folderUnreadable', { m: e.message })); } finally { busy = false; }
    };
    // polling (every second, and when the window gets the focus) works everywhere; FileSystemObserver, where the browser has it, reacts at once
    const timer = setInterval(check, 1000);
    addEventListener('focus', check);
    let observer = null;
    try { if (typeof FileSystemObserver === 'function') { observer = new FileSystemObserver(() => check()); observer.observe(live.handle, { recursive: true }).catch(() => {}); } } catch { observer = null; }
    return () => { clearInterval(timer); removeEventListener('focus', check); try { observer?.disconnect(); } catch { /* */ } };
  }, [live, doc, open]);
  useEffect(() => { if (!toast) return undefined; const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t); }, [toast]);

  const openUrl = useCallback(async (address) => {
    setError(null); setStage('loading'); setProgress({ phase: 'reading', fraction: 0.02 });
    try {
      const { files, base } = await loadFromUrl(address, (u, o) => fetch(u, o), location.href);
      await open(files, { kind: 'url', url: address, name: address.split('/').slice(-2).join('/') }, base);
    } catch (e) { setError(e instanceof UrlError ? e.message : t('err.openAddress', { m: e.message })); setStage(doc ? 'ready' : 'landing'); }
  }, [open, doc]);

  const openExample = useCallback((id) => { const ex = examples.find((e) => e.id === id); if (ex) open(exampleFiles(ex), { kind: 'example', id, name: ex.title }); }, [open]);

  // embedded: the tariff comes from the props
  useEffect(() => {
    if (!embedded) return;
    const files = new Map();
    for (const [p, v] of props.files instanceof Map ? props.files : Object.entries(props.files ?? {})) files.set(p, typeof v === 'string' ? enc.encode(v) : v);
    if (props.tariff) files.set('tariff.json', enc.encode(JSON.stringify(props.tariff)));
    pending.current = { input: props.input ?? (props.product ? { product: props.product, language: props.language, market: props.market } : undefined), variant: props.variant };
    open(files, { kind: 'props', name: 'tariff' });
  }, [props.tariff, props.files]); // eslint-disable-line react-hooks/exhaustive-deps

  // the address on first load: ?url=, #url=, #example=
  useEffect(() => {
    if (embedded) return;
    const q = new URLSearchParams(location.search);
    const st = decodeState(location.hash);
    pending.current = st;
    const url = q.get('url') ?? st.url;
    const last = store.get('last'); // a returning visitor goes back to the last example or address (a file cannot be reopened by a page)
    if (url) openUrl(url);
    else if (st.example) openExample(st.example);
    else if (last?.kind === 'example' && examples.some((e) => e.id === last.id)) openExample(last.id);
    else if (last?.kind === 'url' && last.url) openUrl(last.url);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // an automation hook for tests and scripts: window.oqfOpen(zipBytes) opens a package given as a zip
  useEffect(() => { if (embedded) return undefined; window.oqfOpen = async (bytes) => open(await readZip(bytes), { kind: 'file', name: 'package.zip' }); return () => { delete window.oqfOpen; }; }, [open, embedded]);

  // drag and drop anywhere
  useEffect(() => {
    let depth = 0;
    const has = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
    const enter = (e) => { if (has(e)) { depth++; setDragging(true); e.preventDefault(); } };
    const leave = (e) => { if (has(e) && --depth <= 0) { depth = 0; setDragging(false); } };
    const over = (e) => { if (has(e)) e.preventDefault(); };
    const drop = async (e) => { if (embedded || !has(e)) return; e.preventDefault(); depth = 0; setDragging(false); openFileList(await filesFromDrop(e.dataTransfer)); };
    addEventListener('dragenter', enter); addEventListener('dragleave', leave); addEventListener('dragover', over); addEventListener('drop', drop);
    return () => { removeEventListener('dragenter', enter); removeEventListener('dragleave', leave); removeEventListener('dragover', over); removeEventListener('drop', drop); };
  }, [openFileList]);

  // ---- the choices of the dealer (Part 5): its names are layers of texts over the tariff; an evaluation gives the same amounts
  const baseTariff = doc?.engine?.tariff ?? null, tariffId = doc?.summary?.id, valid = !!doc?.summary?.valid;
  const edition = useMemo(() => (tariffId ? editionFor(settings, tariffId, doc.pkg.edition) : null), [settings, tariffId, doc]);
  const layers = useMemo(() => (valid && edition ? nameLayers(edition, doc.summary.languages, doc.summary.defaultLanguage, doc.engine.tariff) : []), [valid, edition, doc]);
  const tariff = useMemo(() => (layers.length ? baseTariff.withCatalogues(layers) : baseTariff), [baseTariff, layers]);
  const summary = useMemo(() => (doc?.summary && tariff ? { ...doc.summary, label: labelText(tariff.document.tariff?.label, language, doc.summary.defaultLanguage, 'technical', doc.summary.languages, { catalogues: tariff.catalogues, key: 'tariff.label' }) || doc.summary.label } : doc?.summary ?? null), [doc, tariff, language]);
  const named = useRef(null); // the search index with the names, built on the first search
  useEffect(() => { named.current = new Map(); }, [tariff]);
  const searchIn = useCallback((l) => { if (!layers.length) return doc.searchIndex(l); if (!named.current.has(l)) named.current.set(l, buildSearchIndex(tariff, l)); return named.current.get(l); }, [layers, doc, tariff]);
  const change = useCallback((fn) => setSettings((s) => { const n = withEdition(s, tariffId, seen(fn(editionFor(s, tariffId, doc.pkg.edition)), baseTariff)); props.onSettings?.(n); return n; }), [tariffId, doc, baseTariff]); // eslint-disable-line react-hooks/exhaustive-deps
  const mine = useMemo(() => (edition && valid ? {
    edition, settings, marks: markedBy(edition, baseTariff), locked: (x) => (edition.locked ?? []).includes(x),
    toggle: (id, use) => change((e) => toggleMark(e, baseTariff, id, use)), rename: (l, key, text) => change((e) => rename(e, l, key, text)), printContent: (content) => change((e) => ({ ...e, print: { ...e.print, content } })),
  } : null), [edition, settings, valid, baseTariff, change]);
  useEffect(() => { if (!embedded) store.set('settings', settings); }, [settings, embedded]);
  const changed = useMemo(() => (mine && baseTariff ? changesSince(edition, baseTariff) : null), [mine, edition, baseTariff]);
  // the conditions of the settings file join the layers of the conditions (section 13.4)
  useEffect(() => { const own = (settings.conditions?.[doc?.summary?.supplier?.id] ?? []).map((d, i) => ({ file: `${t('my.title')} ${i + 1}`, doc: d, on: true, mine: true })); if (doc) setAgr((a) => ({ ...a, layers: [...a.layers.filter((x) => !x.mine), ...own.map((x) => ({ ...x, on: a.layers.find((y) => y.mine && y.file === x.file)?.on ?? true }))] })); }, [settings.conditions, doc]);

  // ---- evaluation ----
  const inputEff = useMemo(() => (input ? { ...input, language, ...(market ? { market } : {}) } : null), [input, language, market]);
  const debounced = useDebounced(inputEff, 50);
  // the dealer conditions in layers (sections 13.3, 13.4) act during the evaluation: their restrictions grey out, hide or flag; the date is the
  // planned order date of the summary (section 13.2), the same for the restrictions with a period, the dates of the layers and the agreements
  const today = useMemo(() => todayIso(), []);
  const planned = plannedDate({ today, delay: agr.delay, date: agr.date });
  const restr = useMemo(() => { const on = enabledLayers(agr.layers); return on.length ? { conditions: on, date: planned } : null; }, [agr.layers, planned]);
  const evalFn = useCallback((t, i) => { const o = { ...restr, ...(layers.length ? { catalogues: layers } : {}) }; return doc.engine.evaluate(t, i, o); }, [doc, restr, layers]);
  const ev = useMemo(() => (doc && valid && debounced ? evaluateView(tariff, debounced, { audience, variant, evaluate: evalFn, restrictions: restr }) : null), [doc, valid, debounced, audience, variant, tariff, evalFn, restr]);
  useEffect(() => { if (ev?.result && props.onChange) props.onChange(cleanInput(inputEff), ev.result); }, [ev]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (summary && props.onOpen) props.onOpen(summary); }, [summary]); // eslint-disable-line react-hooks/exhaustive-deps
  const prevForm = useRef(null);
  const stamp = useRef(0);
  const changes = useMemo(() => ({ ...whatChanged(prevForm.current, ev?.form ?? null, lastEdit.current), stamp: ++stamp.current }), [ev]);
  useEffect(() => { prevForm.current = ev?.form ?? null; }, [ev]);

  // ---- catalogue ----
  const catalogue = useMemo(() => (valid ? catalogueView(tariff, { language, market: market || null, variant, audience, restrictions: restr }) : null), [tariff, valid, language, market, variant, audience, restr]);
  // the list of the settings panel: the names of the supplier stay in sight beside those of the dealer
  const supplierList = useMemo(() => { if (!mySheet || !valid) return null; const c = catalogueView(baseTariff, { language, market: market || null, variant, audience, restrictions: restr }), of = doc.summary; return { ranges: c.ranges, products: c.products, title: labelText(baseTariff.document.tariff?.label, language, of.defaultLanguage, 'technical', of.languages, { catalogues: baseTariff.catalogues, key: 'tariff.label' }) || of.label }; }, [mySheet, valid, baseTariff, language, market, variant, audience, restr, doc]);
  const rangeIdx = useMemo(() => (tariff ? rangeIndex(tariff.document) : new Map()), [tariff]);
  const results = useMemo(() => {
    if (!doc || !valid || !query.trim()) return [];
    const avail = new Map(catalogue.products.map((p) => [p.id, p]));
    return searchProducts(searchIn(language), query).filter((r) => avail.has(r.id)).map((r) => ({ ...r, mode: avail.get(r.id).mode }));
  }, [doc, valid, query, language, catalogue, searchIn]);

  const pictCache = useRef(new Map());
  useEffect(() => { pictCache.current = new Map(); }, [doc]);
  const pictogram = useCallback((id) => {
    const c = pictCache.current;
    if (!c.has(id)) {
      let svg = null;
      try { svg = productPictogram(doc.engine.evaluate(tariff, freshInput(id, {}, summary)).visual, 64); } catch { /* no visual */ }
      c.set(id, svg);
    }
    return c.get(id);
  }, [doc, tariff, summary]);
  // "from" price of a product: its default configuration, evaluated once
  const fromCache = useRef(new Map());
  useEffect(() => { fromCache.current = new Map(); }, [doc, evalFn]);
  const fromPrice = useCallback((id) => {
    const c = fromCache.current;
    if (!c.has(id)) {
      let v = null;
      try { const r = evalFn(tariff, freshInput(id, {}, summary)); v = { total: r.unitTotal, status: r.status, components: (r.components ?? []).length, options: (r.properties ?? []).filter((p) => p.visible !== false).length }; } catch { /* no price */ }
      c.set(id, v);
    }
    return c.get(id);
  }, [doc, tariff, summary, evalFn]);
  // what choosing a value would do to the unit total (the whole tariff decides: rules, other lines): "+120.00", "-10.00", "blocked", or null
  const deltaCache = useRef(new Map());
  useEffect(() => { deltaCache.current = new Map(); }, [ev, doc]);
  const priceDelta = useCallback((path, propId, valueId) => {
    if (!ev?.result || !inputEff) return null;
    const key = `${path.join('.')}/${propId}=${valueId}`;
    const c = deltaCache.current;
    if (!c.has(key)) {
      let d = null;
      try {
        const n = structuredClone(inputEff);
        (nodeAt(n, path, true).values ??= {})[propId] = valueId;
        d = choiceEffect(ev.result, evalFn(tariff, n));
      } catch { d = null; }
      c.set(key, d);
    }
    return c.get(key);
  }, [ev, inputEff, doc, tariff, evalFn]);
  const describeProduct = useCallback((id) => {
    const d = describe(tariff.document.products[id], variant, language, tariff);
    return d && d.length > 130 ? `${d.slice(0, 127)}…` : d;
  }, [tariff, variant, language]);

  const plugin3d = useMemo(() => resolvePlugin3d(props.plugin3d), [props.plugin3d]);
  // 3D thumbnails of products that have no image: made once, remembered, the pictogram stays until they arrive
  const thumbs = useRef(new Map());
  const queue = useRef(Promise.resolve()); // one thumbnail at a time: each costs a few hundred milliseconds of drawing
  useEffect(() => { thumbs.current = new Map(); }, [doc]);
  const thumb3d = useCallback((id) => {
    if (!plugin3d?.thumbnail) return null;
    const c = thumbs.current;
    if (!c.has(id)) {
      let p = null;
      try {
        const item = doc.engine.evaluate(tariff, freshInput(id, {}, summary));
        p = plugin3d.supports?.(item) === false ? Promise.resolve(null) : (queue.current = queue.current.then(() => Promise.resolve(plugin3d.thumbnail(item, { width: 224, height: 224 })).catch(() => null)));
      } catch { p = Promise.resolve(null); }
      c.set(id, p);
    }
    return c.get(id);
  }, [plugin3d, doc, tariff, summary]);
  // a 3D capture of a configured item ({ visual, components }), for products the 2D pictograms do not draw; null without the 3D plugin
  const capture3d = useCallback((item, size = 480) => {
    if (!plugin3d?.thumbnail || plugin3d.supports?.(item) === false) return null;
    return (queue.current = queue.current.then(() => Promise.resolve(plugin3d.thumbnail(item, { width: size, height: size })).catch(() => null)));
  }, [plugin3d]);

  const mediaSrc = useCallback((p) => (doc?.base ? mediaAddress(p, doc.base) : urlsRef.current?.get(p) ?? null), [doc]);
  const cases = useMemo(() => (doc && valid ? runAllCases(baseTariff, doc.pkg.cases) : null), [doc, valid, baseTariff]);

  // ---- problems: files and JSON, structure and rules, manifest, and whatever went wrong while running ----
  const problems = useMemo(() => {
    if (!doc) return extra;
    const docs = doc.pkg.docs;
    const list = [...doc.pkg.problems, ...fromIssues(summary.errors, 'error', docs), ...fromIssues(summary.warnings, 'warning', docs), ...extra];
    if (ev?.error) list.push(runtimeProblem(new Error(ev.error), 'evaluating this configuration'));
    return list;
  }, [doc, summary, extra, ev]);
  const errorCount = problems.filter((p) => p.severity === 'error').length;
  const warningCount = problems.length - errorCount;
  const goProduct = (p) => (valid && /^products\./.test(p.path ?? '') && summary.products.find((x) => x.id === p.path.split(/[.[]/)[1])?.id) || null;
  const goProblem = (p) => {
    const id = goProduct(p);
    if (!id) return;
    pick(id);
    const idx = /properties\[(\d+)\]/.exec(p.path)?.[1];
    const prop = idx !== undefined ? tariff.document.products[id]?.properties?.[Number(idx)]?.id : null;
    if (prop) setTimeout(() => { const el = document.querySelector(`[data-prop="${prop}"]`); if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.add('is-changed'); } }, 350);
  };
  // nothing fails silently: an error nobody caught lands in the Problems list
  useEffect(() => {
    const add = (e, ctx) => { setExtra((cur) => (cur.length > 30 ? cur : [...cur, runtimeProblem(e?.reason ?? e?.error ?? e, ctx)])); setToast(t('toast.wrong')); };
    const onErr = (e) => add(e, 'running the viewer');
    addEventListener('error', onErr); addEventListener('unhandledrejection', onErr);
    return () => { removeEventListener('error', onErr); removeEventListener('unhandledrejection', onErr); };
  }, []);

  // ---- actions ----
  const edit = (fn, key) => { lastEdit.current = key ?? null; setInput((cur) => { const n = structuredClone(cur); fn(n); return n; }); };
  const actions = useMemo(() => ({
    set: (path, id, v) => edit((n) => { (nodeAt(n, path, true).values ??= {})[id] = v; }, `${path.join('.')}/${id}`),
    reset: (path, id) => edit((n) => { const x = nodeAt(n, path, true).values; if (x) delete x[id]; }, `${path.join('.')}/${id}`),
    has: (path, id) => { const v = nodeAt(input, path, false)?.values; return !!v && Object.hasOwn(v, id); },
    add: (path, cid, product) => edit((n) => { ((nodeAt(n, path, true).components ??= {})[cid] ??= []).push({ product }); }),
    remove: (path, cid, i) => edit((n) => { nodeAt(n, path, true).components[cid].splice(i, 1); }),
    top: (patch) => edit((n) => Object.assign(n, patch)),
  }), [input]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (id) => { lastEdit.current = null; setInput(freshInput(id, {}, summary)); setView('configure'); setQuery(''); scrollTo({ top: 0 }); };
  const addToQuote = async () => {
    const item = cleanInput(inputEff);
    props.onAddToQuote?.(item, ev.result);
    if (!props.onAddToQuote) { try { await navigator.clipboard.writeText(JSON.stringify(item, null, 2)); setToast(t('toast.copied')); } catch { setToast(t('toast.copyDenied')); } }
  };
  const goView = (v) => { setView(v); setSheet(false); };

  // ---- address, preferences ----
  useEffect(() => {
    if (!doc || embedded) return;
    const src = doc.source;
    const h = encodeState({ example: src.kind === 'example' ? src.id : undefined, url: src.kind === 'url' ? src.url : undefined, input: view === 'configure' ? inputEff && cleanInput(inputEff) : undefined, variant, view: view === 'configure' ? undefined : view, ui: uiExplicit.current ? uiLang : undefined, agr: agr.docs.length ? agr : undefined });
    history.replaceState(null, '', `${location.pathname}${location.search}#${h}`);
  }, [doc, inputEff, variant, view, uiLang, agr]);
  useEffect(() => { applyTheme(theme); store.set('theme', theme); }, [theme]);
  useEffect(() => { document.documentElement.lang = uiLang; }, [uiLang]);
  // a manual choice of the interface language is saved and wins over the detection; the tariff follows when it has that language
  const chooseUi = (l) => {
    uiExplicit.current = true; store.set('ui', l); setUiLangState(l);
    if (summary) { const m = matchLanguage([l], summary.languages, null); if (m) setLanguage(m); }
  };
  const chooseLanguage = (l) => { store.set('tariffLang', l); setLanguage(l); };
  useEffect(() => { store.set('variant', variant); store.set('audience', audience); }, [variant, audience]);
  useEffect(() => {
    const f = (e) => { if (e.key === '/' && view === 'catalogue' && !/input|textarea|select/i.test(document.activeElement?.tagName)) { e.preventDefault(); document.getElementById('catalogue-search')?.focus(); } };
    addEventListener('keydown', f); return () => removeEventListener('keydown', f);
  }, [view]);

  const markets = summary?.markets ?? [];
  const ctx = useMemo(() => ({ tariff, baseTariff, mine, summary, lang: language ?? 'en', uiLang, mediaSrc, pictogram, thumb3d, capture3d, fromPrice, priceDelta, describeProduct, rangeIdx, condRows, setCondRows, agr, setAgr, markets, today, planned }), [tariff, summary, language, uiLang, mediaSrc, pictogram, thumb3d, capture3d, fromPrice, priceDelta, describeProduct, rangeIdx, condRows, agr, markets, today, planned]);

  if (stage === 'loading') return <Loading phase={progress.phase} fraction={progress.fraction} detail={progress.detail} />;
  if (stage === 'landing' || !doc) return <><Landing key={uiLang} uiLang={uiLang} onUiLang={chooseUi} onFiles={openFileList} onUrl={openUrl} onExample={openExample} examples={examples} error={error} hosted={hosted} lastKind={store.get('last')?.kind} onPickFolder={pickFolder} canLive={supportsFolderPicker()} lastFolderName={lastFolder?.name} onReopenFolder={reopenFolder} problems={extra} /><input ref={folderInput} type="file" hidden webkitdirectory="" directory="" multiple onChange={(e) => { const l = [...e.target.files]; e.target.value = ''; if (l.length) openFileList(l); }} />{dragging && <DropOverlay />}</>;

  const form = ev?.form;
  const crumbs = [];
  const unranged = [];
  const tabs = [['catalogue', t('tab.catalogue'), 'list'], ['configure', t('tab.configure'), 'sliders', !input], ['cases', `${t('tab.cases')}${cases?.total ? ` ${cases.passed}/${cases.total}` : ''}`, 'beaker'], ['translations', t('tab.translations'), 'globe'], ['json', t('tab.json'), 'braces'], ['problems', `${t('tab.problems')}${problems.length ? ` ${problems.length}` : ''}`, errorCount ? 'warn' : 'check']];

  return (
    <Ctx.Provider value={ctx}>
      <div className="app" key={uiLang}>
        {/* the page's h1, for screen readers: the configurator has its own (the product), an embedding page has its own too */}
        {!embedded && !(view === 'configure' && form) && <h1 className="oqf-sr">{t('page.h1')}</h1>}
        <header className="top">
          <div className="top__row">
            <button className="brand" disabled={embedded} onClick={() => { setStage('landing'); setDoc(null); setInput(null); history.replaceState(null, '', location.pathname); }} title={t('top.openAnother')}><span className="brand__mark" aria-hidden="true"><i /><i /><i /></span><span>OQF viewer</span></button>
            <div className="tariff-id">
              <strong>{summary.label}</strong>
              <span className="tariff-id__meta">
                {summary.supplier && <span>{summary.supplier.name}</span>}
                {summary.version && <span className="mono">v{summary.version}</span>}
                {(summary.validFrom || summary.validTo) && <span>{t('top.valid', { from: summary.validFrom ?? '…', to: summary.validTo ?? '…' })}</span>}
                {summary.currency && <span className="mono">{summary.currency}</span>}
              </span>
            </div>
            {mine && <button className="btn btn--ghost btn--sm" onClick={() => setMySheet(true)} title={t('my.hint')} aria-label={t('my.title')}><Icon name="star" size={15} /><span className="btn__wide">{t('my.title')}</span></button>}
            {live && <span className="chip chip--live" title={t('top.liveTitle')}><i />{t('top.live', { name: live.handle.name })}</span>}
            {!live && doc.source.folder && <button className="btn btn--ghost btn--sm" onClick={() => { keepNext.current = true; folderInput.current?.click(); }} title={t('top.reloadFolderTitle')}><Icon name="reset" size={14} />{t('top.reloadFolder')}</button>}
            <button className={`status ${errorCount ? 'status--bad' : 'status--ok'}`} onClick={() => setView('problems')} title={errorCount ? t('status.badTitle') : t('status.okTitle')}><i />{errorCount ? tp('status.errors', errorCount) : t('status.valid')}</button>
            {warningCount > 0 && <button className="status status--warn" onClick={() => setView('problems')} title={t('status.warnTitle')}><i />{tp('status.warnings', warningCount)}</button>}
            <button className="icon-btn" onClick={() => setTheme(THEMES[(THEMES.indexOf(theme) + 1) % 3])} title={t('theme.title', { theme: t(`theme.${theme}`) })} aria-label={t('theme.label', { theme: t(`theme.${theme}`) })}><Icon name={theme === 'dark' ? 'moon' : theme === 'light' ? 'sun' : 'half'} size={18} /></button>
            {!embedded && <div className="top__menu">
              <button className="btn btn--ghost btn--sm" onClick={() => setMenu(!menu)} aria-expanded={menu}><Icon name="folder" size={15} />{t('menu.open')}</button>
              {menu && <OpenMenu uiLang={uiLang} onClose={() => setMenu(false)} onFiles={(l) => { setMenu(false); openFileList(l); }} onUrl={(u) => { setMenu(false); openUrl(u); }} onExample={(id) => { setMenu(false); openExample(id); }} onPickFolder={() => { setMenu(false); pickFolder(); }} canLive={supportsFolderPicker()} lastFolderName={lastFolder?.name} onReopenFolder={() => { setMenu(false); reopenFolder(); }} hosted={hosted} />}
            </div>}
          </div>
          <div className="top__row top__row--tools">
            <nav className="tabs" aria-label={t('tabs.label')}>{tabs.map(([id, label, icon, off]) => <button key={id} className="tab" aria-current={view === id} disabled={off} onClick={() => goView(id)}><Icon name={icon} size={16} /><span>{label}</span></button>)}</nav>
            <div className="selects">
              <div className="seg uiswitch" role="group" aria-label={t('ui.language')} title={t('ui.language')}>{UI_LANGS.map((l) => <button key={l} type="button" aria-pressed={l === uiLang} onClick={() => chooseUi(l)}>{l.toUpperCase()}</button>)}</div>
              <label><span>{t('sel.language')}</span><select value={language} onChange={(e) => chooseLanguage(e.target.value)}>{summary.languages.map((l) => <option key={l}>{l}</option>)}</select></label>
              {markets.length > 0 && <label><span>{t('sel.market')}</span><select value={market} onChange={(e) => setMarket(e.target.value)}><option value="">{t('sel.all')}</option>{markets.map((m) => <option key={m}>{m}</option>)}</select></label>}
              <label><span>{t('sel.wording')}</span><select value={audience} onChange={(e) => setAudience(e.target.value)}><option value="technical">{t('sel.trade')}</option><option value="simple">{t('sel.customer')}</option></select></label>
              <label><span>{t('sel.description')}</span><select value={variant} onChange={(e) => setVariant(e.target.value)}>{VARIANTS.map((v) => <option key={v} value={v}>{t(`variant.${v}`)}</option>)}</select></label>
            </div>
          </div>
        </header>

        {doc.source.kind === 'live' && <div className="devbar"><Icon name="info" size={15} /><span><b>{t('dev.mode')}</b>{t('dev.text')}</span><button className="link" onClick={async () => { const t = doc.files.get('tariff.json'); setManifestSheet(JSON.stringify(await manifestFor(doc.files, t ? JSON.parse(new TextDecoder().decode(t)) : {}), null, 2)); }}>{t('dev.showManifest')}</button></div>}
        {error && <div className="alert alert--error wide" role="alert"><Icon name="warn" /><div>{error}</div><button className="icon-btn" onClick={() => setError(null)} aria-label={t('alert.dismiss')}><Icon name="x" size={16} /></button></div>}

        {changed && <div className="alert alert--info wide" role="status"><Icon name="info" /><div>{t('my.changed', { from: changed.from, to: changed.to })}{changed.added.length > 0 && ` ${tp('my.added', changed.added.length)}`}{changed.gone.length > 0 && ` ${t('my.gone', { list: changed.gone.join(', ') })}`} <button className="link" onClick={() => change((e) => ({ ...e, tariff: { id: e.tariff.id } }))}>{t('my.seen')}</button></div></div>}
        {!valid && view !== 'problems' && view !== 'json' && view !== 'translations' && <div className="alert alert--error wide"><Icon name="warn" /><div>{tp('alert.blocked', summary.errors.length)}<button className="link" onClick={() => setView('problems')}>{t('alert.seeProblems')}</button></div></div>}

        <div className={`layout layout--${view}`}>
          {valid && (view === 'catalogue' || view === 'configure') && !narrow && catalogue.ranges.length > 0 && (
            <aside className="side"><Tree ranges={catalogue.ranges} path={path} setPath={(p) => { setPath(p); setView('catalogue'); setQuery(''); }} unranged={catalogue.products.filter((p) => !JSON.stringify(catalogue.ranges).includes(`"id":"${p.id}"`))} onPick={pick} current={input?.product} /></aside>
          )}
          <main className="main" id="main">
            <Boundary resetKey={`${view}|${input?.product}`} context={t('ctx.showing', { view })} onError={(e, c) => setExtra((cur) => [...cur, runtimeProblem(e, c ?? 'showing the page')])}>
            {view === 'catalogue' && valid && <Catalogue catalogue={catalogue} path={path} setPath={setPath} query={query} setQuery={setQuery} results={results} onPick={pick} unranged={unranged} />}
            {view === 'configure' && valid && (form ? <Configurator form={form} visual={ev.result.visual} result={ev.result} plugin3d={plugin3d} input={inputEff} actions={actions} changedProps={changes.props} showHidden={showHidden} setShowHidden={setShowHidden} onBack={() => setView('catalogue')} crumbs={[]} />
              : ev?.error ? <div className="alert alert--error"><Icon name="warn" /><div>{ev.error}</div></div> : <p className="hint pad">{t('hint.chooseProduct')}</p>)}
            {view === 'cases' && valid && <Cases report={cases} onLoad={(i) => { setInput({ ...freshInput(i.product, {}, summary), ...structuredClone(i) }); if (i.language) setLanguage(i.language); if (i.market) setMarket(i.market); setView('configure'); }} />}
            {view === 'translations' && valid && <Translations />}
            {view === 'json' && valid && <JsonView input={inputEff && cleanInput(inputEff)} result={ev?.result} tariff={baseTariff} name={summary.id ?? 'tariff'} />}
            {view === 'problems' && <Problems problems={problems} onGo={goProblem} canGo={goProduct} />}
            </Boundary>
          </main>
          {view === 'configure' && form && !narrow && <div className="rail"><Summary form={form} result={ev.result} changes={changes} input={cleanInput(inputEff)} onAdd={addToQuote} addLabel={props.onAddToQuote ? t('add.toQuote') : t('add.copy')} /></div>}
        </div>
        {view === 'configure' && form && narrow && <SummaryBar form={form} changes={changes} onOpen={() => setSheet(true)} />}
        {sheet && form && <Sheet title={t('summary.sheet')} onClose={() => setSheet(false)} wide><Summary form={form} result={ev.result} changes={changes} input={cleanInput(inputEff)} onAdd={addToQuote} addLabel={props.onAddToQuote ? t('add.toQuote') : t('add.copy')} /></Sheet>}
        {mySheet && mine && <MySettings onClose={() => setMySheet(false)} {...supplierList} onFile={async (f) => { if (!(await loadSettings(f))) setError(t('my.refused', { m: t('my.notSettings') })); }} />}
        {manifestSheet && <Sheet title={t('manifest.title')} onClose={() => setManifestSheet(null)} wide><p className="hint">{t('manifest.hint1')}<code>manifest.json</code>{t('manifest.hint2')}</p><pre className="json json--sheet" tabIndex={0}>{manifestSheet}</pre><div className="summary__actions"><Copy text={manifestSheet} /><button className="btn btn--ghost btn--sm" onClick={() => downloadText('manifest.json', manifestSheet)}><Icon name="download" size={15} />{t('common.download')}</button></div></Sheet>}
        {toast && <div className="toast" role="status"><Icon name="reset" size={15} />{toast}</div>}
        <input ref={folderInput} type="file" hidden webkitdirectory="" directory="" multiple onChange={(e) => { const l = [...e.target.files]; e.target.value = ''; if (l.length) openFileList(l); }} />
        {dragging && <DropOverlay />}
      </div>
    </Ctx.Provider>
  );
}

function DropOverlay() { return <div className="dropveil" aria-hidden="true"><div><Icon name="upload" size={36} /><strong>{t('drop.title')}</strong></div></div>; }

function OpenMenu({ uiLang, onClose, onFiles, onUrl, onExample, onPickFolder, canLive, lastFolderName, onReopenFolder, hosted: isHosted }) {
  const file = useRef(null), dir = useRef(null);
  const [url, setUrl] = useState('');
  return (
    <Sheet title={t('open.title')} onClose={onClose}>
      <div className="openmenu">
        <div className="openmenu__row">
          <button className="btn" onClick={() => file.current.click()}><Icon name="file" size={16} />{t('open.chooseFile')}</button>
          <button className="btn btn--ghost" disabled={!canLive} onClick={onPickFolder} title={canLive ? t('open.liveTitle') : t('open.noLiveTitle')}><Icon name="folder" size={16} />{t('open.liveFolder')}</button>
          {!canLive && <button className="btn btn--ghost" onClick={() => dir.current.click()}><Icon name="folder" size={16} />{t('open.snapshot')}</button>}
          {lastFolderName && <button className="btn btn--ghost" onClick={onReopenFolder}><Icon name="reset" size={16} />{t('open.reopen', { name: lastFolderName })}</button>}
          <input ref={file} type="file" hidden accept=".json,.zip,.oqf" multiple onChange={(e) => onFiles([...e.target.files])} />
          <input ref={dir} type="file" hidden webkitdirectory="" directory="" multiple onChange={(e) => onFiles([...e.target.files])} />
        </div>
        <form onSubmit={(e) => { e.preventDefault(); if (url.trim()) onUrl(url.trim()); }} className="drop__urlrow">
          <input className="field" placeholder={t('open.urlPlaceholder')} value={url} onChange={(e) => setUrl(e.target.value)} aria-label={t('open.urlLabel')} />
          <button className="btn" disabled={!url.trim()}><Icon name="link" size={16} />{t('open.go')}</button>
        </form>
        <h3>{t('open.examples')}</h3>
        <ul className="picklist">{examples.map((e) => <li key={e.id}><button className="pick" onClick={() => onExample(e.id)}><span className="pick__text"><span>{e.titles?.[uiLang] ?? e.title}</span><small>{e.blurbs?.[uiLang] ?? e.blurb}</small></span></button></li>)}</ul>
        {isHosted && <a className="link" href="oqf-viewer.html" download>{t('open.offline')}</a>}
      </div>
    </Sheet>
  );
}

/** The standalone page. */
export default function App() { return <OqfViewer />; }
