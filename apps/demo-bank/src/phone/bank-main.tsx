import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BankPage } from './BankPage';
import '../styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BankPage />
  </StrictMode>,
);
