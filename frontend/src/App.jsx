import { useEffect, useRef } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router';
import { Layout } from './components/Layout';
import { Button, Card, PageHead } from './components/UI';
import { routes } from './config/routes';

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

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        {routes.map(({ path, profile, render, activePath, topbarTitle }) => (
          <Route key={path} path={path} element={profile ? (
            <Layout
              sector={profile}
              items={routes.filter(route => route.profile === profile && route.menu)}
              activePath={activePath ?? path}
              topbarTitle={topbarTitle}
            >
              {render()}
            </Layout>
          ) : render()} />
        ))}
        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  );
}
