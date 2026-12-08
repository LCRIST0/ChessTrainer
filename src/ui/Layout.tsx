import { useEffect, useRef } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { getLogger } from '@/log';

const log = getLogger('ui');

/** Logs each path once; the ref also absorbs StrictMode's double effect run. */
function useRouteLogging() {
  const { pathname } = useLocation();
  const last = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (last.current === pathname) return;
    last.current = pathname;
    log.debug('ui.route', `Opened ${pathname}`, { path: pathname });
  }, [pathname]);
}

export function Layout() {
  useRouteLogging();
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="app-header">
        <span className="brand">ChessTrainer</span>
        <nav aria-label="Main">
          <NavLink to="/dashboard">Dashboard</NavLink>
          <span aria-hidden="true" className="nav-sep">
            ·
          </span>
          <NavLink to="/games">Games</NavLink>
          <span aria-hidden="true" className="nav-sep">
            ·
          </span>
          <NavLink to="/" end>
            Connect
          </NavLink>
          <span aria-hidden="true" className="nav-sep">
            ·
          </span>
          <NavLink to="/log">Log</NavLink>
        </nav>
      </header>
      <main id="main" className="app-main">
        <Outlet />
      </main>
    </>
  );
}
