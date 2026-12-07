import { NavLink, Outlet } from 'react-router-dom';

export function Layout() {
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="app-header">
        <span className="brand">ChessTrainer</span>
        <nav aria-label="Main">
          <NavLink to="/" end>
            Connect
          </NavLink>
          <span aria-hidden="true" className="nav-sep">
            ·
          </span>
          <NavLink to="/games">Games</NavLink>
        </nav>
      </header>
      <main id="main" className="app-main">
        <Outlet />
      </main>
    </>
  );
}
