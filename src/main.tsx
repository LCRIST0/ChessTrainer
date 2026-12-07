import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { AppServices } from './core/contracts';
import { App } from './ui/App';
import { createBrowserServices } from './app/createBrowserServices';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');
const container = root;

// `?demo` runs the UI on fixture data with no network or engine, for design reviews.
// The fixtures load only in demo mode so they stay out of the main bundle.
async function loadServices(): Promise<AppServices> {
  if (new URLSearchParams(window.location.search).has('demo')) {
    const { createMockServices } = await import('./ui/mocks/mockServices');
    return createMockServices();
  }
  return createBrowserServices();
}

void loadServices().then((services) => {
  createRoot(container).render(
    <StrictMode>
      <App services={services} />
    </StrictMode>,
  );
});
