import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { createMockServices } from './ui/mocks/mockServices';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

// Mock services until the lead wires the real import/storage/engine modules.
const services = createMockServices();

createRoot(root).render(
  <StrictMode>
    <App services={services} />
  </StrictMode>,
);
