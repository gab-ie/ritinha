class ApiError extends Error {
  constructor(status, retryAfter) {
    super('A requisição de autenticação falhou.');
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

async function request(path, { method = 'GET', body, csrfToken, signal } = {}) {
  const headers = { Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
  const response = await fetch(`/api/auth/${path}`, {
    method,
    headers,
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  if (!response.ok) {
    const retryAfter = Number(response.headers.get('Retry-After'));
    throw new ApiError(response.status, Number.isSafeInteger(retryAfter) && retryAfter > 0 ? retryAfter : null);
  }
  if (response.status !== 204) return response.json();
}

export const authApi = {
  session: (signal) => request('session', { signal }),
  login: (body, signal) => request('login', { method: 'POST', body, signal }),
  activity: (csrfToken, signal) => request('session/activity', { method: 'POST', csrfToken, signal }),
  logout: (csrfToken, signal) => request('logout', { method: 'POST', csrfToken, signal }),
};
