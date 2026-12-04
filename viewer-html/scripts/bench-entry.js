// Bundled into a page by scripts/bench.mjs: window.oqfMeasure(base64Zip) -> the measurements, in the browser.
import { measure } from './measure.mjs';
window.oqfMeasure = async (b64) => {
  const bin = atob(b64); const zip = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) zip[i] = bin.charCodeAt(i);
  return measure(zip, { gzipBytes: async (files) => { const all = new Blob([...files].filter(([p]) => p.endsWith('.json')).map(([, b]) => b)); return (await new Response(all.stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()).byteLength; } });
};
