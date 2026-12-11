import { useEffect, useRef } from 'react';
import { Button, Card } from '../components/UI';
import { sectors } from '../config/navigation';
import { useAuth } from './context';

export function AuthStatus({ denied = false }) {
  const { state, check, logout } = useAuth();
  const heading = useRef(null);
  const isError = denied || state.status === 'unavailable';

  useEffect(() => {
    if (isError || state.sessionKey !== undefined) heading.current?.focus();
  }, [isError, state.sessionKey]);

  const title = denied ? 'Acesso não autorizado'
    : state.status === 'unavailable' ? 'Sessão indisponível'
    : state.status === 'signing-out' ? 'Encerrando sessão' : 'Verificando sessão';

  return <main className="login-page">
    <Card className="auth-status">
      <h1 ref={heading} tabIndex={-1}>{title}</h1>
      {denied ? <>
        <p>Seu perfil não tem acesso a este setor.</p>
        <div className="session-notice-actions">
          <Button to={sectors[state.user.role].start}>Ir para meu setor</Button>
          <Button variant="outline" onClick={logout} data-session-control>Sair</Button>
        </div>
      </> : state.status === 'unavailable' ? <>
        <p role="alert">{state.message}</p>
        <div className="session-notice-actions">
          <Button onClick={state.retry === 'logout' ? logout : check}>
            {state.retry === 'logout' ? 'Tentar sair novamente' : 'Verificar sessão'}
          </Button>
          {state.sessionKey !== undefined && <Button variant="outline" onClick={logout}>Sair</Button>}
        </div>
      </> : <p role="status">Aguarde a confirmação da API.</p>}
      {state.status === 'checking' && state.sessionKey !== undefined &&
        <Button variant="outline" onClick={logout}>Sair</Button>}
    </Card>
  </main>;
}
