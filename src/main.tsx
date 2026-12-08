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

  const dispatchAuthFailure = (reason: string) => {
    window.dispatchEvent(new CustomEvent('gmp-auth-error', { detail: { reason } }));
  };

  window.gm_authFailure = () => {
    dispatchAuthFailure('gm_authFailure');
  };

  const originalConsoleError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    try {
      const joined = args.map((arg) => (typeof arg === 'string' ? arg : String(arg))).join(' ');
      if (joined.includes('OverQuotaMapError') || joined.includes('QuotaExceededError')) {
        dispatchQuotaExceeded();
      } else if (
        joined.includes('RefererNotAllowedMapError') ||
        joined.includes('InvalidKeyMapError') ||
        joined.includes('ApiNotActivatedMapError') ||
        joined.includes('BillingNotEnabledMapError') ||
        joined.includes('ApiProjectMapError')
      ) {
        const match = joined.match(
          /(RefererNotAllowedMapError|InvalidKeyMapError|ApiNotActivatedMapError|BillingNotEnabledMapError|ApiProjectMapError)/
        );
        dispatchAuthFailure(match ? match[1] : 'AUTH_FAILURE');
      }
    } catch {
      // Ignore error formatting failures
    }
    originalConsoleError(...args);
  };
}

registerSW({immediate: true});

createRoot(document.getElementById('root')!).render(<App />);

