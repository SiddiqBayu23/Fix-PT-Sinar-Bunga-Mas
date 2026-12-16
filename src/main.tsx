import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { initTelemetry } from './utils/telemetry';
import { registerServiceWorker } from './utils/pwa';

createRoot(document.getElementById('root')!).render(<App />);

// Telemetry fail-silent: tidak boleh memblokir render maupun melempar error.
initTelemetry();

// PWA hanya aktif di build produksi; kegagalan registrasi diabaikan.
registerServiceWorker();
