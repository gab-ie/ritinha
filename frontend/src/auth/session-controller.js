import { readClock, readSession, sessionClock } from './session-clock.js';

const minimumActivityInterval = 60_000;
const logoutFailure = 'Não foi possível confirmar a saída no servidor. Tente novamente.';
const expiredMessage = 'Sua sessão expirou ou foi encerrada. Entre novamente.';

function failureMessage(error, action) {
  if (error.status === 401) return action === 'login' ? 'Usuário ou senha inválidos.' : expiredMessage;
  if (error.status === 403) return 'A API recusou esta operação. Confira a origem configurada ou valide a sessão.';
  if (error.status === 429) {
    return error.retryAfter
      ? `Muitas tentativas. Aguarde ${error.retryAfter} segundos e tente novamente.`
      : 'Muitas tentativas. Aguarde antes de tentar novamente.';
  }
  if (error.status === 400) return 'Confira o usuário ou e-mail e a senha informados.';
  return 'A API está indisponível. Tente novamente.';
}

export function createSessionController(api, { clock = readClock, logoutIntent } = {}) {
  let leaving = logoutIntent?.read() === true;
  let snapshot = leaving ? { status: 'unavailable', message: logoutFailure, retry: 'logout' } : { status: 'checking' };
  let session;
  let operation;
  let visible = true;
  let lastActivity;
  let loginRetryUntil = 0;
  const listeners = new Set();

  function publish(value) {
    snapshot = value;
    for (const notify of listeners) notify();
  }

  function cancel() {
    const previous = operation;
    operation = undefined;
    previous?.abort.abort();
  }

  function signedOut(message) {
    session = undefined;
    lastActivity = undefined;
    publish({ status: 'unauthenticated', message });
  }

  function expire() {
    cancel();
    signedOut(expiredMessage);
  }

  function showSession({ renewing = false, message } = {}) {
    const timing = sessionClock(session, clock());
    if (timing.expired) expire();
    else if (!visible) publish({ status: 'checking' });
    else publish({ status: 'authenticated', user: session.user, timing, renewing, message });
  }

  async function run(work, onSuccess, onFailure) {
    const current = { abort: new AbortController(), started: clock() };
    operation = current;
    try {
      const result = await work(current.abort.signal);
      if (operation === current) onSuccess(result, current.started);
    } catch (error) {
      if (operation === current) onFailure(error);
    } finally {
      if (operation === current) operation = undefined;
    }
  }

  function accept(result, started) {
    if (session && sessionClock(session, clock()).expired) return expire();
    session = readSession(result, started);
    lastActivity ??= started.monotonic;
    showSession();
  }

  function check() {
    if (operation || leaving) return;
    if (session && sessionClock(session, clock()).expired) return expire();
    publish({ status: 'checking' });
    return run(api.session, accept, (error) => {
      if (error.status === 401) return signedOut(session ? expiredMessage : undefined);
      session = undefined;
      publish({ status: 'unavailable', retry: 'session', message: failureMessage(error, 'session') });
    });
  }

  function updateLoginRestriction() {
    const remaining = loginRetryUntil - clock().monotonic;
    if (remaining > 0) publish({ status: 'unauthenticated', retryInSeconds: Math.ceil(remaining / 1000) });
    else {
      loginRetryUntil = 0;
      signedOut();
    }
  }

  function login(credentials) {
    if (operation || leaving || snapshot.status !== 'unauthenticated' || clock().monotonic < loginRetryUntil) return;
    publish({ status: 'unauthenticated', pending: true });
    return run((signal) => api.login(credentials, signal), accept, (error) => {
      if (error.status === 429 && error.retryAfter) {
        loginRetryUntil = clock().monotonic + error.retryAfter * 1000;
        return updateLoginRestriction();
      }
      const message = failureMessage(error, 'login');
      if ([400, 401, 403, 429].includes(error.status)) signedOut(message);
      else publish({ status: 'unavailable', retry: 'session', message });
    });
  }

  function renew(explicit = true) {
    if (operation || !visible || snapshot.status !== 'authenticated') return;
    const now = clock();
    const timing = sessionClock(session, now);
    if (timing.expired) return expire();
    if (!timing.canRenew || (!explicit && (timing.warning || now.monotonic - lastActivity < minimumActivityInterval))) return;
    lastActivity = now.monotonic;
    const { csrfToken } = session;
    showSession({ renewing: true });
    return run((signal) => api.activity(csrfToken, signal), accept, (error) => {
      if (error.status === 401) return expire();
      const message = failureMessage(error, 'activity');
      if (error.status === 429) return showSession({ message });
      session = undefined;
      publish({ status: 'unavailable', retry: 'session', message });
    });
  }

  function logout() {
    if (snapshot.status === 'signing-out') return;
    const previous = session?.csrfToken;
    cancel();
    session = undefined;
    leaving = true;
    logoutIntent?.write(true);
    publish({ status: 'signing-out' });
    const finished = () => {
      leaving = false;
      logoutIntent?.write(false);
      signedOut();
    };
    return run(async (signal) => {
      const token = previous ?? readSession(await api.session(signal), clock()).csrfToken;
      await api.logout(token, signal);
    }, finished, (error) => {
      if (error.status === 401) return finished();
      const message = error.status === 403 ? `${logoutFailure} A API recusou a operação.` : logoutFailure;
      publish({ status: 'unavailable', retry: 'logout', message });
    });
  }

  async function requestAuthenticated(request, path, { method = 'GET', body, signal } = {}) {
    if (snapshot.status !== 'authenticated' || sessionClock(session, clock()).expired) {
      if (snapshot.status === 'authenticated') expire();
      throw Object.assign(new Error(expiredMessage), { status: 401 });
    }
    const { csrfToken } = session;
    try {
      return await request(path, { method, body, signal, csrfToken: method === 'GET' ? undefined : csrfToken });
    } catch (error) {
      if (error.status === 401 && session?.csrfToken === csrfToken) expire();
      throw error;
    }
  }

  return {
    subscribe(notify) {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    getSnapshot: () => snapshot,
    check,
    login,
    logout,
    renew,
    requestUsers: (path, options) => requestAuthenticated(api.users, path, options),
    requestPatients: (path, options) => requestAuthenticated(api.patients, path, options),
    requestAttendances: (path, options) => requestAuthenticated(api.attendances, path, options),
    requestTriages: (path, options) => requestAuthenticated(api.triages, path, options),
    tick() {
      if (snapshot.status === 'authenticated') showSession({ renewing: snapshot.renewing, message: snapshot.message });
      else if (snapshot.retryInSeconds) updateLoginRestriction();
    },
    suspend() {
      visible = false;
      if (snapshot.status === 'authenticated') publish({ status: 'checking' });
    },
    resume() {
      visible = true;
      if (snapshot.status === 'checking' || snapshot.status === 'authenticated') return check();
      if (snapshot.retryInSeconds) updateLoginRestriction();
    },
    cancel,
  };
}
