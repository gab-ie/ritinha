class ApiError extends Error {
  constructor(status, retryAfter, code, message) {
    super(message ?? 'A requisição à API falhou.');
    this.status = status;
    this.retryAfter = retryAfter;
    this.code = code;
  }
}

async function request(path, { method = 'GET', body, csrfToken, signal } = {}) {
  const headers = { Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
  const timeout = AbortSignal.timeout(15_000);
  const response = await fetch(path, {
    method,
    headers,
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    body: body ? JSON.stringify(body) : undefined,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) {
    const retryAfter = Number(response.headers.get('Retry-After'));
    const failure = !path.startsWith('/api/auth/') ? await response.json().catch(() => null) : null;
    throw new ApiError(response.status, Number.isSafeInteger(retryAfter) && retryAfter > 0 ? retryAfter : null,
      failure?.error?.code, failure?.error?.message);
  }
  if (response.status !== 204) return response.json();
}

export const authApi = {
  session: (signal) => request('/api/auth/session', { signal }),
  login: (body, signal) => request('/api/auth/login', { method: 'POST', body, signal }),
  activity: (csrfToken, signal) => request('/api/auth/session/activity', { method: 'POST', csrfToken, signal }),
  logout: (csrfToken, signal) => request('/api/auth/logout', { method: 'POST', csrfToken, signal }),
  users: (path, options) => request(`/api/users${path}`, options),
  patients: (path, options) => request(`/api/patients${path}`, options),
  attendances: (path, options) => request(`/api/attendances${path}`, options),
  triages: (path, options) => request(`/api/triages${path}`, options),
  consultations: (path, options) => request(`/api/consultations${path}`, options),
  suppliers: (path, options) => request(`/api/suppliers${path}`, options),
  stockItems: (path, options) => request(`/api/stock-items${path}`, options),
  stock: (path, options) => request(`/api/stock${path}`, options),
};
