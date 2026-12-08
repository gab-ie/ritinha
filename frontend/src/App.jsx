import { useEffect, useRef } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { Layout } from './components/Layout';
import { Button, Card, PageHead } from './components/UI';
import { routes } from './config/routes';
import { sectors } from './config/navigation';
import { AuthProvider } from './auth/AuthProvider';
import { AuthStatus } from './auth/AuthStatus';
import { useAuth } from './auth/context';

function NotFound() {
  const page = useRef(null);
  useEffect(() => { page.current?.focus(); }, []);

  return <main className="page-content not-found" tabIndex={-1} ref={page}>
    <Card>
      <PageHead title="Página não encontrada" description="Confira o endereço ou volte à página inicial." kicker="Sistema Rita · 404" />
      <Button to="/" variant="outline" icon="arrow-left">Voltar à página inicial</Button>
    </Card>
  </main>;
}

function AppRoute({ definition }) {
  const { state } = useAuth();
  const { path, profile, render, activePath, topbarTitle } = definition;
  if (state.status === 'unauthenticated') return profile ? <Navigate to="/" replace /> : render();
  if (state.status !== 'authenticated') return <AuthStatus />;
  if (!profile) return <Navigate to={sectors[state.user.role].start} replace />;
  if (state.user.role !== profile) return <AuthStatus denied />;

  return <Layout
    key={profile}
    sector={profile}
    items={routes.filter(route => route.profile === profile && route.menu)}
    activePath={activePath ?? path}
    topbarTitle={topbarTitle}
  >
    {render()}
  </Layout>;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          {routes.map(definition => <Route key={definition.path} path={definition.path}
            element={<AppRoute definition={definition} />} />)}
          <Route path="*" element={<NotFound />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
