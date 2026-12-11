import { useEffect, useRef, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router';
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
  const { pathname } = useLocation();
  const [openedPath, setOpenedPath] = useState(null);
  const locked = state.status !== 'authenticated';
  const allowed = Boolean(profile && state.user?.role === profile);
  if (!locked && allowed && openedPath !== pathname) setOpenedPath(pathname);

  if (state.status === 'unauthenticated') return profile ? <Navigate to="/" replace /> : render();
  if (!profile) return locked ? <AuthStatus /> : <Navigate to={sectors[state.user.role].start} replace />;
  if (!allowed || (locked && openedPath !== pathname)) return <AuthStatus denied={!locked} />;

  return <>
    {locked && <AuthStatus />}
    <div key={state.sessionKey} hidden={locked} inert={locked}>
      <Layout sector={profile} items={routes.filter(route => route.profile === profile && route.menu)}
        activePath={activePath ?? path} topbarTitle={topbarTitle}>
        {render()}
      </Layout>
    </div>
  </>;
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
