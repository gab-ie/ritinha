import { Button, Glyph } from '../components/UI';
import { useAuth } from './context';

export function SessionNotice({ inert }) {
  const { state, renew, logout } = useAuth();
  if (!state.timing.warning && !state.message) return null;

  const seconds = state.timing.seconds;
  const countdown = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  return <section className="session-notice" data-session-control inert={inert} aria-label="Aviso de sessão">
    <Glyph name="clock" size={20} />
    <div className="session-notice-copy">
      {state.timing.warning && <>
        <strong role="status">Sua sessão está perto do fim.</strong>
        <p>Tempo restante <span className="session-countdown" role="timer">{countdown}</span></p>
        {!state.timing.canRenew && <p>O limite absoluto impede nova renovação. Para continuar após o encerramento, entre novamente.</p>}
      </>}
      {state.message && <p role="alert">{state.message}</p>}
    </div>
    {state.timing.warning && <div className="session-notice-actions">
      {state.timing.canRenew && <Button onClick={() => renew()} disabled={state.renewing}>
        {state.renewing ? 'Renovando…' : 'Continuar sessão'}
      </Button>}
      <Button variant="outline" onClick={logout}>Sair</Button>
    </div>}
  </section>;
}
