import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { InstallGate } from './InstallGate';
import { PhoneApp } from './PhoneApp';
import '../styles.css';
import './phone.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <InstallGate>
      <PhoneApp />
    </InstallGate>
  </StrictMode>,
);

// Installable as an app (Android needs a service worker to offer "Install").
if ('serviceWorker' in navigator) void navigator.serviceWorker.register('./sw.js').catch(() => undefined);
