// The HTML shell and the style sheet of the page, kept as strings (the script is public/app.js).

export const INDEX_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>OpenQuote Format viewer</title>
<link rel="stylesheet" href="/style.css">
</head>
<body>
<header id="banner"></header>
<main>
  <section id="config"></section>
  <section id="result"></section>
</main>
<section id="bench"></section>
<script src="/app.js"></script>
</body>
</html>
`;

export const STYLE_CSS = `/* Sober, system fonts, light and dark through prefers-color-scheme. */
:root {
  --bg: #fafafa; --fg: #1c1c1e; --muted: #6b6b70; --line: #d8d8dc; --card: #fff; --accent: #2457c5;
  --ok: #1d7a3a; --warn: #a15c00; --bad: #b3261e; --okbg: #e3f4e8; --warnbg: #fdf0d9; --badbg: #fbe4e2;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #161618; --fg: #e8e8ea; --muted: #9a9aa0; --line: #38383d; --card: #1f1f22; --accent: #7da3f5;
    --ok: #6fd18c; --warn: #f0b45a; --bad: #f28b82; --okbg: #17301f; --warnbg: #3a2c12; --badbg: #3b1b19;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }
header, main, #bench { padding: 10px 16px; }
main { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; align-items: start; }
/* the price stays in view while the form scrolls */
#result { position: sticky; top: 10px; max-height: calc(100vh - 20px); overflow: auto; }
@media (max-width: 800px) { main { grid-template-columns: 1fr; } #result { position: static; max-height: none; } }
h2, h3 { margin: 0 0 6px; font-size: 15px; }
h3 { font-size: 13px; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; margin-top: 12px; }
section { min-width: 0; }
#config, #result, #bench { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 12px; }
#bench { margin: 0 16px 24px; }
#banner { display: flex; flex-wrap: wrap; gap: 6px 16px; align-items: center; border-bottom: 1px solid var(--line); }
#banner .issues { flex-basis: 100%; margin: 0; font-size: 13px; }
input, select, button { font: inherit; color: inherit; background: var(--card); border: 1px solid var(--line); border-radius: 5px; padding: 3px 7px; }
button { cursor: pointer; }
button:hover:not(:disabled) { border-color: var(--accent); }
button:disabled { opacity: .5; cursor: default; }
input[type=checkbox], input[type=radio] { padding: 0; }
.controls { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: end; margin-bottom: 8px; }
.controls label { display: flex; flex-direction: column; font-size: 12px; color: var(--muted); }
.controls label.inline { flex-direction: row; align-items: center; gap: 5px; }
.prop { display: grid; grid-template-columns: minmax(90px, 30%) 1fr; gap: 2px 10px; padding: 5px 0; border-top: 1px solid var(--line); align-items: center; }
.prop.hidden { opacity: .45; }
.prop .name small { color: var(--muted); }
.prop .ctl { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; }
.prop .ctl img, .inst-head img { height: 28px; border-radius: 3px; vertical-align: middle; }
.prop .note { grid-column: 2; font-size: 12px; }
.radios label { display: inline-flex; gap: 3px; align-items: center; }
.tag { font-size: 11px; padding: 0 6px; border: 1px solid var(--line); border-radius: 9px; color: var(--muted); }
.tag.o-input { color: var(--accent); border-color: var(--accent); }
.tag.o-bound { color: var(--warn); border-color: var(--warn); }
.tag.bad { color: var(--bad); border-color: var(--bad); }
.comp { border: 1px solid var(--line); border-radius: 6px; margin: 10px 0 0; padding: 6px 10px 8px; }
.comp legend { font-weight: 600; padding: 0 4px; }
.inst { border-left: 3px solid var(--accent); padding-left: 10px; margin: 6px 0; }
.inst-head { display: flex; gap: 8px; align-items: center; justify-content: space-between; }
.err, .bad { color: var(--bad); }
.muted { color: var(--muted); }
.badge { display: inline-block; padding: 1px 9px; border-radius: 9px; font-weight: 600; }
.s-ok, .badge.ok { background: var(--okbg); color: var(--ok); }
.s-on-request, .badge.on-request, .sev-warning { background: var(--warnbg); color: var(--warn); }
.s-blocked, .badge.blocked, .sev-error { background: var(--badbg); color: var(--bad); }
.msgs { list-style: none; padding: 0; margin: 6px 0; }
.msgs li { padding: 3px 8px; border-radius: 5px; margin-bottom: 3px; background: var(--bg); }
.msgs li.sev-request { background: var(--warnbg); color: var(--warn); }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th, td { text-align: left; padding: 3px 6px; border-top: 1px solid var(--line); vertical-align: top; }
th { color: var(--muted); font-weight: 500; }
td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
tr.total td { font-weight: 700; }
.res-inst { margin: 8px 0 0 14px; padding-left: 10px; border-left: 3px solid var(--line); }
.row-actions { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
.pass { color: var(--ok); font-weight: 700; }
.fail { color: var(--bad); font-weight: 700; }
tr.case { cursor: pointer; }
tr.case:hover { background: var(--bg); }
.bench-form { display: flex; flex-wrap: wrap; gap: 8px; align-items: end; margin-bottom: 10px; }
.bench-form label { display: flex; flex-direction: column; font-size: 12px; color: var(--muted); }
.table-wrap { overflow-x: auto; }
.catalogue { margin: 4px 0 10px; }
.catalogue details { margin-left: 12px; }
.catalogue summary { cursor: pointer; font-weight: 600; }
.catalogue ul.plain { list-style: none; padding: 0 0 0 12px; margin: 4px 0; display: flex; flex-wrap: wrap; gap: 4px; }
.catalogue button.on { border-color: var(--accent); color: var(--accent); }
.small { font-size: 12px; }
.eco h3 { margin-top: 10px; }
.perf h3, .certs h3 { margin-top: 10px; }
.cert-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.cert { display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border: 1px solid var(--line); border-radius: 9px; font-size: 12px; }
.cert img { height: 16px; width: auto; }
.cert-scheme { font-weight: 600; }
`;
