import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { StagePage } from './StagePage';
import './stage.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StagePage />
  </StrictMode>,
);
