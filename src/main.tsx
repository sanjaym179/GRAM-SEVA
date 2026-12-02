import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import './i18n';
import App from './App.tsx';
import './index.css';

declare global {
  interface Window {
    gm_authFailure?: () => void;
  }
}

if (typeof window !== 'undefined') {
  const dispatchQuotaExceeded = () => {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  };

  window.gm_authFailure = () => {
    dispatchQuotaExceeded();
  };

  const originalConsoleError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    try {
      const joined = args.map((arg) => (typeof arg === 'string' ? arg : String(arg))).join(' ');
      if (joined.includes('OverQuotaMapError') || joined.includes('QuotaExceededError')) {
        dispatchQuotaExceeded();
      }
    } catch {
      // Ignore error formatting failures
    }
    originalConsoleError(...args);
  };
}

registerSW({immediate: true});

createRoot(document.getElementById('root')!).render(<App />);

