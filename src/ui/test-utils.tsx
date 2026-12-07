import { render } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { AppServices } from '@/core/contracts';
import { ServicesProvider } from './services';
import { AppRoutes } from './App';

// jsdom has no ResizeObserver; react-chessboard needs one to measure itself.
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

/** Exposes the current path + query so tests can assert on URL changes. */
function LocationProbe() {
  const { pathname, search } = useLocation();
  return (
    <div hidden data-testid="location">
      {pathname + search}
    </div>
  );
}

export function renderApp(services: AppServices, path = '/') {
  return render(
    <ServicesProvider services={services}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
        <LocationProbe />
      </MemoryRouter>
    </ServicesProvider>,
  );
}
