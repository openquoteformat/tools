// The component for other React applications:  import { OqfViewer } from '@openquoteformat/viewer-html'
// React and ReactDOM come from the host application. The style sheet is injected once, on import.
import css from './style.css';
import { OqfViewer } from './ui/App.jsx';

if (typeof document !== 'undefined' && !document.getElementById('oqf-viewer-style')) {
  const style = document.createElement('style');
  style.id = 'oqf-viewer-style';
  style.textContent = css;
  document.head.append(style);
}

export { OqfViewer };
export { openPackage } from './engine.js';
export { productPictogram } from './pictogram.js';
export default OqfViewer;
