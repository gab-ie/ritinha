import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { authApi } from '../src/auth/api.js';
import { createSessionController } from '../src/auth/session-controller.js';

function fixture() {
  let now = 0;
  let pendingLogout = false;
  const iso = (ms) => new Date(ms).toISOString();
  const response = (expires = 180_000, absolute = 600_000, warning = 120_000) => ({
    user: { id: '6808aa50-6843-44e4-8b93-d0805a81c1e4', full_name: 'Pessoa sintética', role: 'recepcao', is_active: true },
    session: { expiresAt: iso(expires), absoluteExpiresAt: iso(absolute), warningAt: iso(warning), serverTime: iso(now) },
    csrfToken: 'a'.repeat(43),
  });
  const api = { session: async () => response(), login: async () => response(), activity: async () => response(), logout: async () => {} };
  const options = {
    clock: () => ({ wall: now, monotonic: now }),
    logoutIntent: { read: () => pendingLogout, write: (value) => { pendingLogout = value; } },
  };
  const controller = createSessionController(api, options);
  return { api, controller, options, response, advance: (ms) => { now += ms; } };
}

const failure = (status, retryAfter) => Object.assign(new Error('falha sintética'), { status, retryAfter });
const snapshot = (controller) => controller.getSnapshot();

test('somente uma sessão válida com perfil conhecido abre conteúdo', async () => {
  const { api, controller, response } = fixture();
  assert.equal(snapshot(controller).status, 'checking');
  api.session = async () => ({ ...response(), user: { role: 'constructor' } });
  await controller.check();
  assert.equal(snapshot(controller).status, 'unavailable');
  api.session = async () => response();
  await controller.check();
  assert.equal(snapshot(controller).status, 'authenticated');
  assert.deepEqual(snapshot(controller).user, { name: 'Pessoa sintética', role: 'recepcao' });
  assert.equal(Object.hasOwn(snapshot(controller), 'csrfToken'), false);
});

test('login distingue 401, 403, 429 e indisponibilidade e bloqueia duplicação', async () => {
  const { api, controller, response } = fixture();
  api.session = async () => { throw failure(401); };
  await controller.check();
  for (const [status, message] of [[401, /inválidos/], [403, /recusou/], [429, /Muitas tentativas/], [503, /indisponível/]]) {
    api.login = async () => { throw failure(status); };
    await controller.login({});
    assert.match(snapshot(controller).message, message);
    assert.equal(snapshot(controller).status, status === 503 ? 'unavailable' : 'unauthenticated');
  }
  await controller.check();
  const result = Promise.withResolvers();
  let requests = 0;
  api.login = () => { requests++; return result.promise; };
  const login = controller.login({});
  controller.login({});
  result.resolve(response());
  await login;
  assert.equal(requests, 1);
});

test('429 bloqueia novos envios até o prazo do Retry-After, sem reiniciar a contagem', async (t) => {
  const { api, controller, response, advance } = fixture();
  api.session = async () => { throw failure(401); };
  api.login = authApi.login;
  const fetch = t.mock.method(globalThis, 'fetch', async () => fetch.mock.callCount() === 0
    ? new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
    : Response.json(response()));
  await controller.check();
  await controller.login({});
  assert.equal(snapshot(controller).retryInSeconds, 60);
  await controller.login({});
  assert.equal(fetch.mock.callCount(), 1);

  advance(30_000);
  controller.tick();
  assert.equal(snapshot(controller).retryInSeconds, 30);
  advance(29_999);
  controller.resume();
  assert.equal(snapshot(controller).retryInSeconds, 1);
  await controller.login({});
  assert.equal(fetch.mock.callCount(), 1);

  advance(1);
  controller.tick();
  assert.equal(snapshot(controller).retryInSeconds, undefined);
  await controller.login({});
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(snapshot(controller).status, 'authenticated');
});

test('consulta de visibilidade e timer não renovam e a atividade respeita aviso, frequência e confirmação', async () => {
  const { api, controller, response, advance } = fixture();
  let renewals = 0;
  let reads = 0;
  api.session = async () => { reads++; return response(); };
  api.activity = async () => { renewals++; return response(); };
  await controller.check();
  controller.suspend();
  assert.equal(snapshot(controller).status, 'checking');
  await controller.resume();
  assert.equal(reads, 2);
  advance(59_000);
  await controller.renew(false);
  assert.equal(renewals, 0);
  advance(1000);
  await controller.renew(false);
  await controller.renew(false);
  assert.equal(renewals, 1);
  advance(60_000);
  controller.tick();
  assert.equal(snapshot(controller).timing.warning, true);
  await controller.renew(false);
  assert.equal(renewals, 1);

  const result = Promise.withResolvers();
  api.activity = () => { renewals++; return result.promise; };
  const renewing = controller.renew();
  assert.equal(snapshot(controller).renewing, true);
  assert.equal(snapshot(controller).timing.warning, true);
  result.resolve(response(300_000, 600_000, 240_000));
  await renewing;
  assert.equal(renewals, 2);
  assert.equal(snapshot(controller).timing.warning, false);
});

test('prazo absoluto impede renovar e bloqueia a volta de aba suspensa expirada', async () => {
  const { api, controller, response, advance } = fixture();
  api.session = async () => response(180_000, 180_000, 120_000);
  await controller.check();
  const time = snapshot(controller).timing;
  assert.equal(time.canRenew, false);
  api.activity = () => assert.fail('O cliente não deve renovar no limite absoluto.');
  await controller.renew();
  controller.suspend();
  advance(180_000);
  api.session = () => assert.fail('A sessão local expirada não deve ser restaurada na volta da aba.');
  await controller.resume();
  assert.equal(snapshot(controller).status, 'unauthenticated');
});

test('resposta tardia de renovação não pode reabrir sessão após expiração ou logout', async () => {
  for (const reason of ['expiry', 'logout']) {
    const { api, controller, response, advance } = fixture();
    await controller.check();
    const result = Promise.withResolvers();
    api.activity = () => result.promise;
    const renewing = controller.renew();
    if (reason === 'logout') await controller.logout();
    else {
      advance(180_000);
      controller.tick();
    }
    result.resolve(response(300_000, 600_000, 240_000));
    await renewing;
    assert.equal(snapshot(controller).status, 'unauthenticated');
  }
});

test('logout sem confirmação oculta a sessão e permite nova tentativa após recarregar', async () => {
  const { api, controller, options } = fixture();
  await controller.check();
  api.logout = async () => { throw failure(503); };
  await controller.logout();
  assert.equal(snapshot(controller).status, 'unavailable');
  assert.equal(snapshot(controller).retry, 'logout');
  const reloaded = createSessionController(api, options);
  assert.equal(snapshot(reloaded).retry, 'logout');
  let tokenSent;
  api.logout = async (token) => { tokenSent = token; };
  await reloaded.logout();
  assert.equal(tokenSent, 'a'.repeat(43));
  assert.equal(snapshot(reloaded).status, 'unauthenticated');
  assert.equal(options.logoutIntent.read(), false);
});

test('gestão de usuários usa o cookie de mesma origem e envia o CSRF somente nas escritas', async (t) => {
  const { api, controller } = fixture();
  api.users = authApi.users;
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ items: [] }));
  await assert.rejects(() => controller.requestUsers(''), { status: 401 });
  assert.equal(fetch.mock.callCount(), 0);
  await controller.check();
  await controller.requestUsers('?role=medico&status=pending');
  await controller.requestUsers('/id', { method: 'PATCH', body: { fullName: 'Nome sintético' } });
  const [get, patch] = fetch.mock.calls.map((call) => call.arguments);
  assert.equal(get[0], '/api/users?role=medico&status=pending');
  assert.equal(get[1].credentials, 'same-origin');
  assert.equal(get[1].headers['X-CSRF-Token'], undefined);
  assert.equal(patch[0], '/api/users/id');
  assert.equal(patch[1].headers['X-CSRF-Token'], 'a'.repeat(43));
  assert.deepEqual(JSON.parse(patch[1].body), { fullName: 'Nome sintético' });
});

test('gestão de usuários preserva a sessão ao receber 403 e encerra o acesso ao receber 401', async () => {
  const { api, controller } = fixture();
  await controller.check();
  api.users = async () => { throw failure(403); };
  await assert.rejects(() => controller.requestUsers(''), { status: 403 });
  assert.equal(snapshot(controller).status, 'authenticated');
  api.users = async () => { throw failure(401); };
  await assert.rejects(() => controller.requestUsers(''), { status: 401 });
  assert.equal(snapshot(controller).status, 'unauthenticated');
});

test('operações sensíveis enviam payloads distintos e um conflito conserva a sessão administrativa', async (t) => {
  const { api, controller } = fixture();
  api.users = authApi.users;
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: { code: 'USER_STATE_CONFLICT' } }, { status: 409 }));
  await controller.check();
  for (const [route, body] of [['role', { role: 'medico' }], ['status', { action: 'reopen_activation' }]]) {
    await assert.rejects(() => controller.requestUsers('/id/' + route, { method: 'PATCH', body }),
      { status: 409, code: 'USER_STATE_CONFLICT' });
    const [path, options] = fetch.mock.calls.at(-1).arguments;
    assert.equal(path, '/api/users/id/' + route);
    assert.equal(options.method, 'PATCH');
    assert.equal(options.headers['X-CSRF-Token'], 'a'.repeat(43));
    assert.deepEqual(JSON.parse(options.body), body);
  }
  assert.equal(snapshot(controller).status, 'authenticated');
});

test('pacientes usam o cliente autenticado com CSRF na gravação e 401 encerra a sessão', async (t) => {
  const { api, controller } = fixture();
  api.patients = authApi.patients;
  const fetch = t.mock.method(globalThis, 'fetch', async (path) => {
    if (path.endsWith('/revogado')) return Response.json({ error: { code: 'SESSION_REQUIRED' } }, { status: 401 });
    if (path.endsWith('/conflito')) return Response.json({ error: { code: 'CPF_IN_USE' } }, { status: 409 });
    return Response.json({ items: [] });
  });
  await assert.rejects(controller.requestPatients(''), { status: 401 });
  assert.equal(fetch.mock.callCount(), 0);
  await controller.check();
  await controller.requestPatients('?q=Pessoa+Sintetica');
  const body = { fullName: 'Pessoa sintética', birthDate: '2000-01-01', documentAbsenceReason: 'nao_possui' };
  await controller.requestPatients('', { method: 'POST', body });
  const [read, write] = fetch.mock.calls.map(call => call.arguments);
  assert.equal(read[0], '/api/patients?q=Pessoa+Sintetica');
  assert.equal(read[1].headers['X-CSRF-Token'], undefined);
  assert.equal(read[1].cache, 'no-store');
  assert.equal(write[0], '/api/patients');
  assert.equal(write[1].headers['X-CSRF-Token'], 'a'.repeat(43));
  assert.deepEqual(JSON.parse(write[1].body), body);
  await assert.rejects(controller.requestPatients('/conflito', { method: 'PATCH', body }), { status: 409, code: 'CPF_IN_USE' });
  assert.equal(snapshot(controller).status, 'authenticated');
  await assert.rejects(controller.requestPatients('/revogado'), { status: 401 });
  assert.equal(snapshot(controller).status, 'unauthenticated');
});

test('chegada, consultas e cancelamento seguem o contrato autenticado de atendimentos', async (t) => {
  const { api, controller } = fixture();
  api.attendances = authApi.attendances;
  const fetch = t.mock.method(globalThis, 'fetch', async (path) => {
    if (path.endsWith('/revogado')) return Response.json({ error: { code: 'SESSION_REQUIRED' } }, { status: 401 });
    if (path.endsWith('/conflito/cancel')) {
      return Response.json({ error: { code: 'ATTENDANCE_INVALID_TRANSITION' } }, { status: 409 });
    }
    return Response.json({ id: 'atendimento-sintetico' });
  });
  await assert.rejects(controller.requestAttendances(''), { status: 401 });
  assert.equal(fetch.mock.callCount(), 0);
  await controller.check();
  await controller.requestAttendances('?status=aguardando_triagem&page=2');
  await controller.requestAttendances('/atendimento-sintetico');
  const arrival = { patientId: 'paciente-sintetico' };
  await controller.requestAttendances('', { method: 'POST', body: arrival });
  const cancel = { reason: 'registro_indevido' };
  await controller.requestAttendances('/atendimento-sintetico/cancel', { method: 'POST', body: cancel });
  const [list, detail, create, revoke] = fetch.mock.calls.map(call => call.arguments);
  assert.equal(list[0], '/api/attendances?status=aguardando_triagem&page=2');
  assert.equal(detail[0], '/api/attendances/atendimento-sintetico');
  for (const [, options] of [list, detail]) {
    assert.equal(options.headers['X-CSRF-Token'], undefined);
    assert.equal(options.cache, 'no-store');
  }
  for (const [[path, options], suffix, body] of [
    [create, '', arrival], [revoke, '/atendimento-sintetico/cancel', cancel],
  ]) {
    assert.equal(path, '/api/attendances' + suffix);
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.headers['X-CSRF-Token'], 'a'.repeat(43));
    assert.deepEqual(JSON.parse(options.body), body);
  }
  await assert.rejects(controller.requestAttendances('/conflito/cancel', { method: 'POST', body: cancel }),
    { status: 409, code: 'ATTENDANCE_INVALID_TRANSITION' });
  assert.equal(snapshot(controller).status, 'authenticated');
  await assert.rejects(controller.requestAttendances('/revogado'), { status: 401 });
  assert.equal(snapshot(controller).status, 'unauthenticated');
});

test('visão geral e histórico vazio são consultados sem renovar a sessão; indisponibilidade continua sendo erro', async (t) => {
  const { api, controller } = fixture();
  api.attendances = authApi.attendances;
  const activity = t.mock.method(api, 'activity', async () => assert.fail('Consultas não renovam a sessão.'));
  const empty = { operationalDate: '2026-12-09', counts: { arrivalsToday: 0, awaitingTriage: 0, inProgress: 0,
    finalized: 0, cancellationsToday: 0 }, movement: [], recentUpdates: [] };
  let unavailable = false;
  const fetch = t.mock.method(globalThis, 'fetch', async (path) => {
    if (unavailable) return Response.json({ error: { code: 'SESSION_UNAVAILABLE' } }, { status: 503 });
    return Response.json(path.endsWith('/overview') ? empty : { items: [], total: 0, page: 2, limit: 10 });
  });
  await controller.check();
  assert.deepEqual(await controller.requestAttendances('/overview'), empty);
  const path = '?' + new URLSearchParams({ patientId: 'paciente-sintetico', page: 2, limit: 10 });
  assert.deepEqual(await controller.requestAttendances(path), { items: [], total: 0, page: 2, limit: 10 });
  unavailable = true;
  await assert.rejects(controller.requestAttendances('/overview'), { status: 503, code: 'SESSION_UNAVAILABLE' });
  assert.equal(snapshot(controller).status, 'authenticated');
  assert.equal(activity.mock.callCount(), 0);
  for (const [url, options] of fetch.mock.calls.map(call => call.arguments)) {
    assert.ok(url === '/api/attendances/overview' || url === '/api/attendances?patientId=paciente-sintetico&page=2&limit=10');
    assert.equal(options.method, 'GET');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.headers['X-CSRF-Token'], undefined);
  }
});

test('fila e ficha usam leituras canceláveis sem renovar sessão e início envia somente o atendimento com CSRF', async (t) => {
  const { api, controller } = fixture();
  api.triages = authApi.triages;
  const activity = t.mock.method(api, 'activity', async () => assert.fail('Consultas não renovam a sessão.'));
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.signal.aborted) throw options.signal.reason;
    if (url.endsWith('/revogada')) return Response.json({ error: { code: 'SESSION_REQUIRED' } }, { status: 401 });
    return Response.json({ id: 'triagem-sintetica' });
  });
  await controller.check();
  const query = '/queue?' + new URLSearchParams({ q: 'Pessoa sintética', page: 2 });
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(controller.requestTriages(query, { signal: abort.signal }), { name: 'AbortError' });
  await controller.requestTriages(query);
  await controller.requestTriages('/triagem-sintetica');
  const body = { attendanceId: 'atendimento-sintetico' };
  assert.deepEqual(await controller.requestTriages('', { method: 'POST', body }), { id: 'triagem-sintetica' });
  const [read, detail, write] = fetch.mock.calls.map(call => call.arguments);
  assert.equal(fetch.mock.callCount(), 3);
  assert.equal(read[0], '/api/triages' + query);
  assert.equal(detail[0], '/api/triages/triagem-sintetica');
  for (const [, options] of [read, detail]) {
    assert.equal(options.cache, 'no-store');
    assert.equal(options.headers['X-CSRF-Token'], undefined);
  }
  assert.equal(write[0], '/api/triages');
  assert.equal(write[1].headers['X-CSRF-Token'], 'a'.repeat(43));
  assert.deepEqual(JSON.parse(write[1].body), body);
  assert.equal(activity.mock.callCount(), 0);
  await assert.rejects(controller.requestTriages('/revogada'), { status: 401, code: 'SESSION_REQUIRED' });
  assert.equal(snapshot(controller).status, 'unauthenticated');
});

test('revalidação lenta e indisponibilidade mantêm a mesma árvore bloqueada até a confirmação', async () => {
  const { api, controller, response } = fixture();
  await controller.check();
  const { sessionKey, readRevision } = snapshot(controller);
  const late = Promise.withResolvers();
  const payload = Promise.withResolvers();
  let completed = false;
  api.patients = () => payload.promise;
  const pending = controller.requestPatients('/paciente').then(value => {
    completed = true;
    return value;
  });
  api.session = () => late.promise;
  api.activity = () => assert.fail('A leitura de sessão não deve renovar.');
  controller.suspend();
  const checking = controller.resume();
  assert.equal(snapshot(controller).sessionKey, sessionKey);
  assert.equal(snapshot(controller).status, 'checking');
  await assert.rejects(controller.requestPatients('', { method: 'POST' }), { status: 503 });
  payload.resolve({ id: 'paciente-sintetico' });
  late.reject(failure(503));
  await checking;
  assert.equal(snapshot(controller).status, 'unavailable');
  assert.equal(snapshot(controller).sessionKey, sessionKey);
  assert.equal(snapshot(controller).readRevision, readRevision);
  assert.equal(completed, false);

  api.session = async () => response();
  await controller.check();
  assert.equal(snapshot(controller).status, 'authenticated');
  assert.equal(snapshot(controller).sessionKey, sessionKey);
  assert.equal(snapshot(controller).readRevision, readRevision + 1);
  assert.deepEqual(await pending, { id: 'paciente-sintetico' });
});

test('indisponibilidade preserva o prazo original e expiração descarta dados mesmo sem voltar à aba', async () => {
  const { api, controller, advance } = fixture();
  await controller.check();
  api.session = async () => { throw failure(503); };
  advance(10_000);
  await controller.check();
  assert.equal(snapshot(controller).status, 'unavailable');
  assert.equal(snapshot(controller).timing.nextCheck, 170_000);
  controller.suspend();
  advance(170_000);
  controller.tick();
  assert.equal(snapshot(controller).sessionKey, undefined);
  assert.equal(snapshot(controller).status, 'unauthenticated');
});

test('logout, expiração e revogação durante a checagem descartam respostas protegidas tardias', async () => {
  for (const reason of ['logout', 'expiry', 'revocation']) {
    const { api, controller, response, advance } = fixture();
    await controller.check();
    const apiResponse = Promise.withResolvers();
    const sessionResponse = Promise.withResolvers();
    api.users = () => apiResponse.promise;
    const pending = assert.rejects(controller.requestUsers('/protegido'), { name: 'AbortError' });
    let checkSignal;
    api.session = signal => { checkSignal = signal; return sessionResponse.promise; };
    controller.suspend();
    const checking = controller.resume();
    if (reason === 'logout') {
      await controller.logout();
      assert.equal(checkSignal.aborted, true);
    } else if (reason === 'expiry') {
      advance(180_000);
      controller.tick();
      assert.equal(checkSignal.aborted, true);
    }
    if (reason === 'revocation') sessionResponse.reject(failure(401));
    else sessionResponse.resolve(response(300_000));
    await checking;
    apiResponse.resolve({ fullName: 'Rascunho da sessão anterior' });
    await pending;
    assert.equal(snapshot(controller).status, 'unauthenticated');
    assert.equal(snapshot(controller).sessionKey, undefined);
  }
});

test('mudanças de perfil, identidade ou sessão geram uma nova árvore e invalidam respostas antigas', async () => {
  for (const change of ['role', 'identity', 'session']) {
    const { api, controller, response } = fixture();
    await controller.check();
    const { sessionKey } = snapshot(controller);
    const late = Promise.withResolvers();
    api.patients = () => late.promise;
    const pending = assert.rejects(controller.requestPatients('/registro'), { name: 'AbortError' });
    const next = response();
    if (change === 'role') next.user.role = 'enfermagem';
    if (change === 'identity') next.user.id = '44db9d1d-e9ef-4b01-91d4-03dee5a83100';
    if (change === 'session') next.csrfToken = 'b'.repeat(43);
    controller.suspend();
    api.session = async () => next;
    await controller.resume();
    late.resolve({ fullName: 'Dados da sessão anterior' });
    await pending;
    assert.equal(snapshot(controller).status, 'authenticated');
    assert.notEqual(snapshot(controller).sessionKey, sessionKey);
  }
});

test('voltar da aba exige nova checagem mesmo com uma renovação antiga em trânsito', async () => {
  const { api, controller, response, advance } = fixture();
  await controller.check();
  const renewal = Promise.withResolvers();
  let renewSignal;
  api.activity = (_, signal) => { renewSignal = signal; return renewal.promise; };
  const renewing = controller.renew();
  controller.suspend();
  assert.ok(renewSignal.aborted);
  advance(120_000);
  await controller.resume();
  assert.equal(snapshot(controller).status, 'authenticated');
  assert.ok(snapshot(controller).timing.warning);
  renewal.resolve(response(300_000, 600_000, 240_000));
  await renewing;
  assert.ok(snapshot(controller).timing.warning);
});

test('recusa da permissão do perfil descarta a área protegida e revalida antes de remontá-la', async () => {
  const { api, controller, response } = fixture();
  await controller.check();
  const { sessionKey } = snapshot(controller);
  const access = Promise.withResolvers();
  api.session = () => access.promise;
  api.users = async () => { throw Object.assign(failure(403), { code: 'PERMISSION_DENIED' }); };
  await assert.rejects(controller.requestUsers('/registro'), { status: 403 });
  assert.equal(snapshot(controller).status, 'checking');
  assert.equal(snapshot(controller).sessionKey, undefined);
  access.resolve(response());
  await setImmediate();
  assert.equal(snapshot(controller).status, 'authenticated');
  assert.notEqual(snapshot(controller).sessionKey, sessionKey);
});
