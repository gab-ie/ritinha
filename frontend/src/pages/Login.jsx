import { Activity, LockKeyhole, UserRound } from 'lucide-react';
import { useRef } from 'react';
import { useAuth } from '../auth/context';
import { Button } from '../components/UI';

export default function Login() {
  const { state, login } = useAuth();
  const identifier = useRef(null);
  const password = useRef(null);
  const restricted = Boolean(state.retryInSeconds);

  function submit(event) {
    event.preventDefault();
    if (state.pending || restricted) return;
    const credentials = { identifier: identifier.current.value, password: password.current.value };
    password.current.value = '';
    login(credentials);
  }

  return <main className="login-page"><div className="login-card"><header className="login-brand">
    <span className="login-mark"><Activity size={32} aria-hidden="true" /></span><h1>Sistema Rita</h1>
    <p>Tecnologia a serviço do cuidado.</p>
  </header><form onSubmit={submit} className="login-form" aria-busy={Boolean(state.pending)}>
    <label className="login-label">Usuário ou E-mail
      <span className="login-input"><UserRound size={19} aria-hidden="true" />
        <input ref={identifier} type="text" placeholder="Digite seu e-mail ou usuário" autoComplete="username"
          autoCapitalize="none" spellCheck={false} required readOnly={state.pending} />
      </span>
    </label>
    <label className="login-label">Senha
      <span className="login-input"><LockKeyhole size={19} aria-hidden="true" />
        <input ref={password} type="password" placeholder="Digite sua senha" autoComplete="current-password"
          required readOnly={state.pending} />
      </span>
    </label>
    {state.message && <p className="login-message" role="alert">{state.message}</p>}
    {restricted && <p className="login-message">
      <span role="status">Muitas tentativas. Aguarde para tentar novamente.</span>{' '}
      <span role="timer">{state.retryInSeconds} s</span>
    </p>}
    <Button type="submit" className="login-button" disabled={state.pending || restricted}>
      {state.pending ? 'Entrando…' : 'Entrar'}
    </Button>
  </form>
    <p className="login-foot">Portal dos profissionais da policlínica.</p>
  </div></main>;
}
