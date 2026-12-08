import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import type { AppServices } from '@/core/contracts';
import { ServicesProvider } from './services';
import { Layout } from './Layout';
import { ConnectScreen } from './screens/ConnectScreen';
import { GamesScreen } from './screens/GamesScreen';
import { ReviewScreen } from './screens/ReviewScreen';
import { LogScreen } from './screens/LogScreen';
import { DashboardScreen } from './screens/DashboardScreen';
import { OpeningsScreen } from './screens/OpeningsScreen';
import { RepertoireScreen } from './screens/RepertoireScreen';
import { TrainScreen } from './screens/TrainScreen';
import './styles.css';

/** Route table without a router, so tests can wrap it in a MemoryRouter. */
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<ConnectScreen />} />
        <Route path="dashboard" element={<DashboardScreen />} />
        <Route path="train" element={<TrainScreen />} />
        <Route path="openings" element={<OpeningsScreen />} />
        <Route path="openings/:id" element={<RepertoireScreen />} />
        <Route path="games" element={<GamesScreen />} />
        <Route path="games/:id" element={<ReviewScreen />} />
        <Route path="log" element={<LogScreen />} />
        <Route
          path="*"
          element={
            <section className="panel empty">
              <h1>Page not found</h1>
              <p>
                <Link to="/">Go to Connect</Link>
              </p>
            </section>
          }
        />
      </Route>
    </Routes>
  );
}

export function App({ services }: { services: AppServices }) {
  return (
    <ServicesProvider services={services}>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </ServicesProvider>
  );
}
