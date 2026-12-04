import { createRoot } from 'react-dom/client';
import css from './style.css';
import App from './ui/App.jsx';

void css; // the style sheet is inlined in the page by the build
createRoot(document.getElementById('root')).render(<App />);
