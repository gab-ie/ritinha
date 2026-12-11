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
  let nextSessionKey = 0;
  let readRevision = 0;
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

  function clearSession() {
    session?.lifetime.abort();
    session = undefined;
    lastActivity = undefined;
  }

  function signedOut(message) {
    clearSession();
    publish({ status: 'unauthenticated', message });
  }

  function expire() {
    cancel();
    signedOut(expiredMessage);
  }

  function pause(status, details = {}) {
    if (!session) return publish({ status, ...details });
    const timing = sessionClock(session, clock());
    if (timing.expired) expire();
    else publish({ status, ...details, user: session.user, sessionKey: session.key, readRevision,
      timing: { ...timing, nextCheck: timing.remaining } });
  }

  function showSession({ renewing = false, message } = {}) {
    if (!visible) return pause('checking');
    const timing = sessionClock(session, clock());
    if (timing.expired) expire();
    else publish({ status: 'authenticated', user: session.user, sessionKey: session.key, readRevision, timing, renewing, message });
  }

  async function run(work, onSuccess, onFailure, cancelOnHide = false) {
    const current = { abort: new AbortController(), started: clock(), cancelOnHide };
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

  function accept(result, started, refreshing = false) {
    if (session && sessionClock(session, clock()).expired) return expire();
    const next = readSession(result, started);
    const sameSession = session?.userId === next.userId && session.user.role === next.user.role
      && session.csrfToken === next.csrfToken;
    if (!sameSession) clearSession();
    session = { ...next, key: session?.key ?? ++nextSessionKey, lifetime: session?.lifetime ?? new AbortController() };
    if (refreshing) readRevision++;
    lastActivity ??= started.monotonic;
    showSession();
  }

  function check() {
    if (operation || leaving) return;
    if (session && sessionClock(session, clock()).expired) return expire();
    pause('checking');
    return run(api.session, (result, started) => accept(result, started, true), (error) => {
      if (error.status === 401) return signedOut(session ? expiredMessage : undefined);
      if (error.status === 403) clearSession();
      pause('unavailable', { retry: 'session', message: failureMessage(error, 'session') });
    }, true);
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
      pause('unavailable', { retry: 'session', message });
    }, true);
  }

  function logout() {
    if (snapshot.status === 'signing-out') return;
    const previous = session?.csrfToken;
    cancel();
    clearSession();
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

  function waitForConfirmation(signal) {
    signal.throwIfAborted();
    if (sessionClock(session, clock()).expired) expire();
    signal.throwIfAborted();
    if (snapshot.status === 'authenticated') return;
    return new Promise((resolve, reject) => {
      function stop() {
        listeners.delete(confirmed);
        signal.removeEventListener('abort', cancelled);
      }
      function confirmed() {
        if (snapshot.status !== 'authenticated') return;
        stop();
        resolve();
      }
      function cancelled() {
        stop();
        reject(signal.reason);
      }
      listeners.add(confirmed);
      signal.addEventListener('abort', cancelled, { once: true });
    });
  }

  async function requestAuthenticated(request, path, { method = 'GET', body, signal } = {}) {
    if (session && sessionClock(session, clock()).expired) expire();
    if (snapshot.status !== 'authenticated') {
      if (session) throw Object.assign(new Error('Aguarde a confirmação da sessão.'), { status: 503 });
      throw Object.assign(new Error(expiredMessage), { status: 401 });
    }
    const { csrfToken, lifetime } = session;
    const requestSignal = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal;
    requestSignal.throwIfAborted();
    let result;
    try {
      result = await request(path, { method, body, signal: requestSignal, csrfToken: method === 'GET' ? undefined : csrfToken });
    } catch (error) {
      requestSignal.throwIfAborted();
      if (error.status === 401) {
        expire();
        throw error;
      }
      if (error.status === 403 && error.code === 'PERMISSION_DENIED') {
        cancel();
        clearSession();
        check();
        throw error;
      }
      await waitForConfirmation(requestSignal);
      requestSignal.throwIfAborted();
      throw error;
    }
    await waitForConfirmation(requestSignal);
    requestSignal.throwIfAborted();
    return result;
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
    requestConsultations: (path, options) => requestAuthenticated(api.consultations, path, options),
    requestSuppliers: (path, options) => requestAuthenticated(api.suppliers, path, options),
    requestStockItems: (path, options) => requestAuthenticated(api.stockItems, path, options),
    requestStock: (path, options) => requestAuthenticated(api.stock, path, options),
    tick() {
      if (session && sessionClock(session, clock()).expired) expire();
      else if (snapshot.status === 'authenticated') showSession({ renewing: snapshot.renewing, message: snapshot.message });
      else if (snapshot.retryInSeconds) updateLoginRestriction();
    },
    suspend() {
      if (!visible) return;
      visible = false;
      if (operation?.cancelOnHide) cancel();
      if (snapshot.status === 'authenticated') pause('checking');
    },
    resume() {
      visible = true;
      if (snapshot.status === 'checking' || snapshot.status === 'authenticated' || snapshot.retry === 'session') return check();
      if (snapshot.retryInSeconds) updateLoginRestriction();
    },
    cancel,
  };
}
