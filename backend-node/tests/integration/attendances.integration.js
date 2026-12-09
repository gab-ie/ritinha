const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const request = require('supertest');
const { QueryTypes } = require('sequelize');
const { withMigrationDatabase } = require('../../src/database/migrations');
const { withApplicationDatabase } = require('../../src/database/sequelize');
const { readAuthConfig } = require('../../src/config/auth');
const { createApp } = require('../../src/app');
const { createAuthRouter } = require('../../src/http/auth');
const { createPatientsRouter } = require('../../src/http/patients');
const { createAttendancesRouter } = require('../../src/http/attendances');
const { definePatient } = require('../../src/models/patient');
const { defineUser } = require('../../src/models/user');
const { defineAttendance } = require('../../src/models/attendance');
const { createSessions } = require('../../src/services/sessions');
const { hashPassword } = require('../../src/services/passwords');
const { getReceptionOverview } = require('../../src/services/reception-overview');

const name = '20261208030000-create-attendances.js';
const migration = require('../../migrations/' + name);
const initial = [
    '20261206000000-create-users', '20261206010000-create-auth-sessions',
    '20261208000000-add-user-management', '20261208010000-add-user-access-management', '20261208020000-create-patients'
].map(file => require('../../migrations/' + file));
const sqlError = code => error => error.original?.code === code;

async function verify(t, schema, db, app) {
    const User = defineUser(app).schema(schema);
    const Patient = definePatient(app).schema(schema);
    const Attendance = defineAttendance(app, Patient);
    const config = readAuthConfig({}, 3000);
    const sessions = createSessions(app, config, { schema });
    const context = { config, getAuthContext: async () => ({ User, Patient, Attendance, sessions }) };
    const api = request(createApp(createAuthRouter(context), null, createPatientsRouter(context), createAttendancesRouter(context)));
    const password = 'Senha sintética ' + randomUUID();
    const hash = await hashPassword(password);
    const users = {};
    for (const username of ['recepcao', 'recepcao2', 'enfermagem', 'medico', 'admin']) {
        users[username] = await User.create({ full_name: 'Operador sintético', role: username.replace('2', ''),
            email: username + '@example.invalid', username, is_active: true, password_hash: hash });
    }
    const login = username => api.post('/api/auth/login').set('Origin', config.origin)
        .send({ identifier: username, password }).expect(200);
    const first = await login('recepcao');
    const second = await login('recepcao2');
    const cookie = auth => auth.headers['set-cookie'][0].split(';')[0];
    function send(method, path, auth = first, body) {
        const req = api[method](path);
        if (auth) req.set('Cookie', cookie(auth));
        if (body !== undefined) {
            req.set('Origin', config.origin).send(body);
            if (auth) req.set('X-CSRF-Token', auth.body.csrfToken);
        }
        return req;
    }
    const root = '/api/attendances';
    const arrive = (patientId, auth) => send('post', root, auth, { patientId });
    const cancel = (id, reason = 'desistencia', auth) => send('post', root + '/' + id + '/cancel', auth, { reason });
    const patient = (fullName, extra = {}) => send('post', '/api/patients', first, {
        fullName, birthDate: '2000-02-29', documentAbsenceReason: 'nao_possui', ...extra
    }).expect(201).then(res => res.body);
    const events = schema + '.attendance_events';
    const attendances = schema + '.attendances';
    const audit = id => db.query('SELECT actor_id, operation, previous_status, next_status, occurred_at FROM ' + events
        + ' WHERE attendance_id = $id ORDER BY occurred_at', { bind: { id }, type: QueryTypes.SELECT });
    async function waitForLock(table) {
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
            const [state] = await app.query(`SELECT EXISTS (SELECT 1 FROM pg_stat_activity
                WHERE datname = current_database() AND usename = current_user AND wait_event_type = 'Lock'
                AND query LIKE $pattern) AS waiting`, {
                bind: { pattern: '%FROM "' + schema + '"."' + table + '"%FOR UPDATE%' }, type: QueryTypes.SELECT
            });
            if (state.waiting) return;
            await delay(20);
        }
        assert.fail('A requisição não alcançou o bloqueio em ' + table + '.');
    }
    let registered;

    await t.test('visão geral vazia tem totais reais e exige sessão e permissão da Recepção', async () => {
        const path = root + '/overview';
        await send('get', path, null).expect(401);
        for (const role of ['enfermagem', 'medico', 'admin']) {
            await send('get', path, await login(role)).expect(403);
        }
        const revoked = await login('recepcao');
        await send('post', '/api/auth/logout', revoked, {}).expect(204);
        await send('get', path, revoked).expect(401);
        await send('get', path + '?date=2024-02-29').expect(400);
        const res = await send('get', path).expect(200);
        assert.equal(res.headers['cache-control'], 'no-store');
        assert.match(res.body.operationalDate, /^\d{4}-\d{2}-\d{2}$/);
        assert.deepEqual(res.body.counts, {
            arrivalsToday: 0, awaitingTriage: 0, inProgress: 0, finalized: 0, cancellationsToday: 0
        });
        assert.deepEqual(res.body.movement, []);
        assert.deepEqual(res.body.recentUpdates, []);
    });

    await t.test('cadastro independente, chegada com valores do banco e projeção administrativa mínima', async () => {
        registered = await patient('Pessoa Sintética Principal', { socialName: 'Nome Social Sintético',
            cns: '700000000000005', parentName: 'Filiação Sintética' });
        const empty = await send('get', root).expect(200);
        assert.deepEqual(empty.body, { items: [], page: 1, limit: 20, total: 0 });
        await arrive(randomUUID()).expect(404).expect(res => assert.equal(res.body.error.code, 'PATIENT_NOT_FOUND'));
        const res = await arrive(registered.id).expect(201);
        const saved = res.body;
        assert.match(saved.id, /^[0-9a-f-]{36}$/);
        assert.notEqual(saved.id, registered.id);
        assert.equal(res.headers.location, root + '/' + saved.id);
        assert.equal(res.headers['cache-control'], 'no-store');
        assert.equal(saved.status, 'aguardando_triagem');
        assert.equal(saved.registeredBy, users.recepcao.id);
        assert.equal(saved.patientId, registered.id);
        assert.equal(saved.cancelledAt, null);
        assert.ok(Number.isFinite(Date.parse(saved.arrivedAt)));
        assert.equal(saved.arrivedAt, saved.createdAt);
        assert.equal(saved.arrivedAt, saved.updatedAt);
        assert.deepEqual(saved.patient, { id: registered.id, fullName: registered.fullName, socialName: registered.socialName,
            recordNumber: registered.recordNumber, birthDate: registered.birthDate });
        const found = await send('get', root + '/' + saved.id).expect(200);
        assert.deepEqual(found.body, saved);
        const [event] = await audit(saved.id);
        assert.equal(event.operation, 'arrival_registered');
        assert.equal(event.previous_status, null);
        assert.equal(event.next_status, 'aguardando_triagem');
        assert.equal(event.actor_id, users.recepcao.id);
        assert.ok(event.occurred_at >= new Date(saved.arrivedAt));
    });

    await t.test('somente recepção; exige sessão, origem, CSRF e JSON e rejeita campos do servidor', async () => {
        const id = randomUUID();
        await send('get', root, null).expect(401);
        await send('post', root, null, { patientId: id }).expect(401);
        for (const role of ['enfermagem', 'medico', 'admin']) {
            const auth = await login(role);
            await send('get', root, auth).expect(403);
            await send('get', root + '/' + id, auth).expect(403);
            await arrive(id, auth).expect(403);
            await cancel(id, 'desistencia', auth).expect(403);
        }
        await arrive(id).unset('X-CSRF-Token').expect(403);
        await arrive(id).set('Origin', 'https://example.invalid').expect(403);
        await cancel(id).unset('X-CSRF-Token').expect(403);
        await send('post', root, first).set('Origin', config.origin).set('X-CSRF-Token', first.body.csrfToken)
            .type('form').send({ patientId: id }).expect(415);
        for (const field of ['id', 'status', 'registeredBy', 'arrivedAt', 'updatedAt']) {
            await send('post', root, first, { patientId: id, [field]: 'sintético' }).expect(400);
        }
        await send('post', root + '/' + id + '/cancel', first, { reason: 'desistencia', cancelledBy: id }).expect(400);
        await arrive('id-inválido').expect(400);
        await send('get', root + '/invalid').expect(400);
        await send('get', root + '/' + id).expect(404).expect(res => assert.equal(res.body.error.code, 'ATTENDANCE_NOT_FOUND'));
        await cancel(id).expect(404);
    });

    await t.test('pesquisa por nome, nome social e prontuário; filtros e ordem estável sem documentos', async () => {
        const another = await patient('Pessoa Sintética Adicional');
        const recent = (await arrive(another.id).expect(201)).body;
        const firstPage = (await send('get', root + '?status=aguardando_triagem&limit=1').expect(200)).body;
        assert.equal(firstPage.total, 2);
        assert.equal(firstPage.items[0].id, recent.id);
        const lastPage = (await send('get', root + '?status=aguardando_triagem&page=2&limit=1').expect(200)).body;
        assert.equal(lastPage.items[0].patient.id, registered.id);
        for (const q of ['sintética principal', 'social sintético', registered.recordNumber]) {
            const found = (await send('get', root + '?q=' + encodeURIComponent(q)).expect(200)).body;
            assert.equal(found.total, 1);
            assert.equal(found.items[0].patient.id, registered.id);
        }
        assert.equal((await send('get', root + '?patientId=' + another.id).expect(200)).body.total, 1);
        assert.equal((await send('get', root + '?q=%25_').expect(200)).body.total, 0);
        await send('get', root + '?limit=51').expect(400);
        await send('get', root + '?status=invalido').expect(422);
        await send('get', root + '?cpf=0').expect(400);
    });

    await t.test('duas chegadas concorrentes de recepcionistas distintos geram um atendimento e um evento', async () => {
        const target = await patient('Pessoa Sintética Concorrência');
        const results = await Promise.all([arrive(target.id), arrive(target.id, second)]);
        assert.deepEqual(results.map(res => res.status).sort(), [201, 409]);
        const success = results.find(res => res.status === 201).body;
        assert.equal(results.find(res => res.status === 409).body.error.code, 'ATTENDANCE_ALREADY_ACTIVE');
        assert.equal((await audit(success.id)).length, 1);
        await arrive(target.id).expect(409);
    });

    await t.test('cancelamentos concorrentes preservam o primeiro motivo, autor, horário e evento; nova chegada é possível', async () => {
        const target = await patient('Pessoa Sintética Cancelamento');
        const created = (await arrive(target.id).expect(201)).body;
        await send('post', root + '/' + created.id + '/cancel', first, {}).expect(422);
        for (const reason of ['', ' ', 'Texto livre', 'desistencia ', { code: 'desistencia' }]) await cancel(created.id, reason).expect(422);
        const [left, right] = await Promise.all([
            cancel(created.id).expect(200), cancel(created.id, 'registro_indevido', second).expect(200)
        ]);
        assert.deepEqual(left.body, right.body);
        assert.equal(left.body.status, 'cancelado');
        assert.equal(left.body.updatedAt, left.body.cancelledAt);
        assert.ok(Date.parse(left.body.cancelledAt) >= Date.parse(created.arrivedAt));
        assert.equal(left.body.cancelledBy, left.body.cancellationReason === 'desistencia' ? users.recepcao.id : users.recepcao2.id);
        const changes = await audit(created.id);
        assert.equal(changes.length, 2);
        assert.deepEqual(changes.map(event => [event.operation, event.previous_status, event.next_status]), [
            ['arrival_registered', null, 'aguardando_triagem'], ['attendance_cancelled', 'aguardando_triagem', 'cancelado']
        ]);
        assert.equal(changes[1].actor_id, left.body.cancelledBy);
        assert.notEqual((await arrive(target.id).expect(201)).body.id, created.id);
    });

    await t.test('estados clínicos e finalizado recusam cancelamento; finalizado libera outra chegada', async () => {
        for (const status of ['em_triagem', 'aguardando_consulta', 'em_consulta', 'finalizado']) {
            const target = await patient('Pessoa Sintética ' + status.replaceAll('_', ' '));
            const [row] = await db.query('INSERT INTO ' + attendances
                + ' (patient_id, registered_by, status) VALUES ($patient, $actor, $status) RETURNING id', {
                bind: { patient: target.id, actor: users.recepcao.id, status }, type: QueryTypes.SELECT
            });
            await cancel(row.id).expect(409).expect(res => assert.equal(res.body.error.code, 'ATTENDANCE_INVALID_TRANSITION'));
            assert.deepEqual(await audit(row.id), []);
            await arrive(target.id).expect(status === 'finalizado' ? 201 : 409);
        }
    });

    await t.test('falha de auditoria reverte chegada e cancelamento', async (sub) => {
        const target = await patient('Pessoa Sintética Falha Auditoria');
        const original = (await arrive(registered.id).expect(409)).body;
        assert.equal(original.error.code, 'ATTENDANCE_ALREADY_ACTIVE');
        const [active] = (await send('get', root + '?patientId=' + registered.id).expect(200)).body.items;
        sub.mock.method(console, 'error', () => {});
        await db.query('ALTER TABLE ' + events + ' ADD CONSTRAINT reject_test_event CHECK (false) NOT VALID');
        try {
            await arrive(target.id).expect(500);
            await cancel(active.id).expect(500);
            assert.equal((await send('get', root + '?patientId=' + target.id).expect(200)).body.total, 0);
            assert.equal((await send('get', root + '/' + active.id).expect(200)).body.status, 'aguardando_triagem');
            assert.equal((await audit(active.id)).length, 1);
        } finally {
            await db.query('ALTER TABLE ' + events + ' DROP CONSTRAINT reject_test_event');
        }
    });

    await t.test('a escrita revalida perfil e sessão após esperar o bloqueio da conta', async () => {
        const target = await patient('Pessoa Sintética Revalidação');
        for (const change of ['role', 'session']) {
            const auth = await login('recepcao2');
            let pending;
            try {
                await db.transaction(async transaction => {
                    await db.query('SELECT id FROM ' + schema + '.users WHERE id = $id FOR UPDATE',
                        { bind: { id: users.recepcao2.id }, transaction });
                    pending = arrive(target.id, auth).then(res => res.status);
                    await waitForLock('users');
                    if (change === 'role') {
                        await db.query("UPDATE " + schema + ".users SET role = 'enfermagem' WHERE id = $id",
                            { bind: { id: users.recepcao2.id }, transaction });
                    } else {
                        await db.query('DELETE FROM ' + schema + '.auth_sessions WHERE user_id = $id',
                            { bind: { id: users.recepcao2.id }, transaction });
                    }
                });
                assert.equal(await pending, change === 'role' ? 403 : 401);
            } finally {
                await pending;
                await db.query("UPDATE " + schema + ".users SET role = 'recepcao' WHERE id = $id", { bind: { id: users.recepcao2.id } });
            }
        }
        assert.equal((await send('get', root + '?patientId=' + target.id).expect(200)).body.total, 0);
    });

    await t.test('uma revogação que já bloqueou a sessão impede a chegada e seu evento', async () => {
        const target = await patient('Pessoa Sintética Revogação');
        const auth = await login('recepcao2');
        let pending;
        try {
            await db.transaction(async transaction => {
                await db.query('DELETE FROM ' + schema + '.auth_sessions WHERE user_id = $id',
                    { bind: { id: users.recepcao2.id }, transaction });
                pending = arrive(target.id, auth).then(res => res.status);
                await waitForLock('auth_sessions');
            });
            assert.equal(await pending, 401);
            assert.equal((await send('get', root + '?patientId=' + target.id).expect(200)).body.total, 0);
        } finally {
            await pending;
        }
    });

    await t.test('FKs, CHECK e privilégios impedem alterações indevidas e preservam o histórico', async () => {
        const actor = users.recepcao.id;
        const unregistered = await patient('Pessoa Sintética Integridade');
        const add = (patientId, user) => app.query('INSERT INTO ' + attendances
            + ' (patient_id, registered_by) VALUES ($patient, $actor)', { bind: { patient: patientId, actor: user } });
        await assert.rejects(() => add(randomUUID(), actor), sqlError('23503'));
        await assert.rejects(() => add(unregistered.id, randomUUID()), sqlError('23503'));
        await assert.rejects(() => add(null, actor), sqlError('23502'));
        await assert.rejects(app.query("UPDATE " + attendances + " SET status = 'em_triagem' WHERE status = 'aguardando_triagem'"), sqlError('23514'));
        await assert.rejects(app.query("UPDATE " + attendances + " SET status = 'cancelado' WHERE status = 'aguardando_triagem'"), sqlError('23514'));
        await assert.rejects(db.query("INSERT INTO " + attendances
            + " (patient_id, registered_by, status) VALUES ($patient, $actor, 'estado_invalido')",
        { bind: { patient: registered.id, actor } }), sqlError('23514'));
        await assert.rejects(app.query('INSERT INTO ' + events + ' (attendance_id, actor_id, operation, next_status) '
            + "SELECT id, registered_by, 'arrival_registered', 'finalizado' FROM " + attendances + ' LIMIT 1'), sqlError('23514'));
        const [linked] = await db.query('INSERT INTO ' + schema + '.patients (full_name, birth_date, document_absence_reason) '
            + "VALUES ('Pessoa Sintética Vínculo', '2000-02-29', 'nao_possui') RETURNING id", { type: QueryTypes.SELECT });
        await add(linked.id, actor);
        await assert.rejects(db.query('DELETE FROM ' + schema + '.patients WHERE id = $id', { bind: { id: linked.id } }),
            error => error.original?.constraint === 'attendances_patient_id_fkey'
                && ['23001', '23503'].includes(error.original.code));
        for (const sql of [
            'DELETE FROM ' + attendances, 'TRUNCATE ' + attendances, 'UPDATE ' + attendances + ' SET arrived_at = now()',
            'UPDATE ' + attendances + ' SET registered_by = gen_random_uuid()', 'UPDATE ' + attendances + ' SET patient_id = gen_random_uuid()',
            'INSERT INTO ' + attendances + " (status) VALUES ('em_triagem')", 'ALTER TABLE ' + attendances + ' ADD COLUMN extra text',
            'SELECT * FROM ' + events, 'DELETE FROM ' + events, 'TRUNCATE ' + events, 'UPDATE ' + events + ' SET previous_status = NULL',
            'INSERT INTO ' + events + ' (occurred_at) VALUES (now())'
        ]) await assert.rejects(app.query(sql), sqlError('42501'));
    });

    await t.test('visão geral e histórico refletem chegada, cancelamento idempotente e nova chegada', async () => {
        const target = await patient('Pessoa Sintética Histórico', { parentName: 'Filiação Sintética' });
        const another = await patient('Pessoa Sintética Outro Histórico');
        const overview = async () => (await send('get', root + '/overview').expect(200)).body;
        const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', dateStyle: 'short' });
        const baseline = await overview();
        const old = (await arrive(target.id).expect(201)).body;
        let view = await overview();
        assert.equal(view.counts.awaitingTriage, baseline.counts.awaitingTriage + 1);
        assert.equal(view.movement.some(item => item.id === old.id && item.status === 'aguardando_triagem'),
            day.format(new Date(old.arrivedAt)) === view.operationalDate);
        const arrivalUpdate = view.recentUpdates.find(item => item.attendanceId === old.id);
        assert.deepEqual(Object.keys(arrivalUpdate).sort(), ['attendanceId', 'occurredAt', 'operation', 'patientName']);
        assert.equal(arrivalUpdate.operation, 'arrival_registered');

        await cancel(old.id, 'registro_indevido').expect(200);
        await cancel(old.id, 'desistencia').expect(200);
        view = await overview();
        assert.equal(view.counts.awaitingTriage, baseline.counts.awaitingTriage);
        assert.equal(view.movement.some(item => item.id === old.id && item.status === 'cancelado'),
            day.format(new Date(old.arrivedAt)) === view.operationalDate);
        const updates = view.recentUpdates.filter(item => item.attendanceId === old.id);
        assert.deepEqual(updates.map(item => item.operation), ['attendance_cancelled', 'arrival_registered']);
        if (view.operationalDate === baseline.operationalDate) {
            assert.equal(view.counts.arrivalsToday, baseline.counts.arrivalsToday + 1);
            assert.equal(view.counts.cancellationsToday, baseline.counts.cancellationsToday + 1);
        }

        const latest = (await arrive(target.id).expect(201)).body;
        await arrive(another.id).expect(201);
        const history = root + '?patientId=' + target.id + '&limit=1';
        const firstPage = (await send('get', history).expect(200)).body;
        const secondPage = (await send('get', history + '&page=2').expect(200)).body;
        assert.equal(firstPage.total, 2);
        assert.equal(firstPage.items[0].id, latest.id);
        assert.equal(secondPage.items[0].id, old.id);
        assert.equal(secondPage.items[0].cancellationReason, 'registro_indevido');
        assert.ok(secondPage.items[0].cancelledAt);
        assert.deepEqual(Object.keys(secondPage.items[0].patient).sort(), ['birthDate', 'fullName', 'id', 'recordNumber', 'socialName']);
    });

    await t.test('dia de São Paulo, fila de dias anteriores, contagens por estado e limites são independentes', async () => {
        const reference = new Date('2024-02-29T15:00:00Z');
        const before = await getReceptionOverview(Attendance, reference);
        const actor = users.recepcao.id;
        async function fixture(label, status, arrival, cancellation = null) {
            const owner = await patient('Pessoa Sintética ' + label, { parentName: 'Informação excluída da projeção' });
            const [row] = await db.query('INSERT INTO ' + attendances
                + ' (patient_id, registered_by, status, arrived_at, cancelled_at, cancelled_by, cancellation_reason, updated_at) '
                + 'VALUES ($owner, $actor, $status, $arrival, $cancellation, $cancelledBy, $reason, $reference) RETURNING id', {
                bind: { owner: owner.id, actor, status, arrival, cancellation, cancelledBy: cancellation ? actor : null,
                    reason: cancellation ? 'desistencia' : null, reference }, type: QueryTypes.SELECT
            });
            return row.id;
        }
        const old = await fixture('Fila Anterior', 'aguardando_triagem', '2024-02-29T02:59:59.999Z');
        const start = await fixture('Início do Dia', 'aguardando_triagem', '2024-02-29T03:00:00.000Z');
        const end = await fixture('Fim do Dia', 'finalizado', '2024-03-01T02:59:59.999Z');
        const tomorrow = await fixture('Dia Seguinte', 'finalizado', '2024-03-01T03:00:00.000Z');
        const cancelled = await fixture('Cancelamento de Atendimento Anterior', 'cancelado', '2024-02-28T15:00:00Z', '2024-02-29T03:00:00.000Z');
        await fixture('Cancelamento Anterior', 'cancelado', '2024-02-28T14:00:00Z', '2024-02-29T02:59:59.999Z');
        await fixture('Cancelamento Dia Seguinte', 'cancelado', '2024-02-29T13:00:00Z', '2024-03-01T03:00:00.000Z');
        await fixture('Triagem Anterior', 'em_triagem', '2024-02-28T14:00:00Z');
        await fixture('Consulta em Andamento', 'em_consulta', '2024-02-29T12:00:00Z');
        await fixture('Aguardando Consulta', 'aguardando_consulta', '2024-02-29T12:00:00Z');
        const view = await getReceptionOverview(Attendance, reference);
        assert.equal(view.operationalDate, '2024-02-29');
        assert.deepEqual(view.counts, {
            arrivalsToday: before.counts.arrivalsToday + 5,
            awaitingTriage: before.counts.awaitingTriage + 2,
            inProgress: before.counts.inProgress + 3,
            finalized: before.counts.finalized + 2,
            cancellationsToday: before.counts.cancellationsToday + 1
        });
        assert.deepEqual([view.movement[0].id, view.movement.at(-1).id], [end, start]);
        assert.ok(!view.movement.some(row => [old, cancelled, tomorrow].includes(row.id)));
        assert.ok(view.recentUpdates.some(row => row.attendanceId === cancelled && row.operation === 'attendance_cancelled'));
        assert.ok(view.recentUpdates.every(row => Date.parse(row.occurredAt) <= reference.getTime()));
        assert.deepEqual(Object.keys(view.movement[0]).sort(), ['arrivedAt', 'id', 'patient', 'status']);
        assert.deepEqual(Object.keys(view.movement[0].patient).sort(), ['fullName', 'recordNumber', 'socialName']);
        assert.ok(!Object.hasOwn(view.counts, 'finalizedToday'));
        const sameTime = [];
        for (let i = 0; i < 8; i++) sameTime.push(await fixture('Mesma Hora ' + i, 'finalizado', '2024-02-29T14:00:00Z'));
        sameTime.sort().reverse();
        const limited = await getReceptionOverview(Attendance, reference);
        assert.equal(limited.counts.arrivalsToday, view.counts.arrivalsToday + 8);
        assert.equal(limited.movement.length, 10);
        assert.equal(limited.recentUpdates.length, 8);
        assert.deepEqual(limited.movement.slice(1, 9).map(row => row.id), sameTime);
        assert.deepEqual(limited.recentUpdates.map(row => row.attendanceId), sameTime);

        const previous = await getReceptionOverview(Attendance, new Date('2024-02-29T02:59:59.999Z'));
        assert.equal(previous.operationalDate, '2024-02-28');
        assert.ok(previous.movement.some(row => row.id === old));
        assert.ok(!previous.movement.some(row => row.id === start));
    });
}

test('Umzug aplica e reverte somente os objetos de atendimento no esquema isolado de rita_test', async (t) => {
    await withMigrationDatabase('test', async ({ sequelize: db, target, run }) => {
        assert.equal(target.database, 'rita_test');
        const context = db.getQueryInterface();
        const schema = 'rita_arrival_' + randomUUID().replaceAll('-', '');
        const tableName = schema + '_history';
        const options = { tableName, migrations: [{ name, up: args => migration.up(args, schema), down: args => migration.down(args, schema) }] };
        const before = await run('status');
        await db.query('CREATE SCHEMA ' + schema);
        const applied = [];
        let ready = false;
        try {
            await db.query('GRANT USAGE ON SCHEMA ' + schema + ' TO ' + context.quoteIdentifier(target.applicationUser));
            for (const step of initial) {
                await step.up({ context }, schema);
                applied.push(step);
            }
            assert.deepEqual(await run('up', options), [name]);
            ready = true;
            await withApplicationDatabase('test', ({ sequelize: app, target: application }) => {
                assert.equal(application.database, 'rita_test');
                return verify(t, schema, db, app);
            });
            assert.deepEqual(await run('status', options), { executed: [name], pending: [] });
        } finally {
            if (ready) {
                assert.deepEqual(await run('down', { ...options, name }), [name]);
                for (const table of ['attendances', 'attendance_events']) {
                    assert.equal(await context.tableExists({ schema, tableName: table }), false);
                }
                assert.equal(await context.tableExists({ schema, tableName: 'patients' }), true);
            }
            for (const step of applied.reverse()) await step.down({ context }, schema);
            await db.query('DROP TABLE IF EXISTS public.' + tableName + ' RESTRICT');
            await db.query('DROP SCHEMA ' + schema + ' RESTRICT');
        }
        assert.deepEqual(await run('status'), before);
    });
});
