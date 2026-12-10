const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { QueryTypes } = require('sequelize');
const request = require('supertest');
const { createApp } = require('../../src/app');
const { readAuthConfig } = require('../../src/config/auth');
const { withMigrationDatabase } = require('../../src/database/migrations');
const { withApplicationDatabase } = require('../../src/database/sequelize');
const { createAuthRouter } = require('../../src/http/auth');
const { createPatientsRouter } = require('../../src/http/patients');
const { createAttendancesRouter } = require('../../src/http/attendances');
const { createTriagesRouter } = require('../../src/http/triages');
const { defineUser } = require('../../src/models/user');
const { definePatient } = require('../../src/models/patient');
const { defineAttendance } = require('../../src/models/attendance');
const { defineTriage } = require('../../src/models/triage');
const { hashPassword } = require('../../src/services/passwords');
const { createSessions } = require('../../src/services/sessions');

const previous = ['20261206000000-create-users', '20261206010000-create-auth-sessions',
    '20261208000000-add-user-management', '20261208010000-add-user-access-management',
    '20261208020000-create-patients', '20261208030000-create-attendances'];
const migration = require('../../migrations/20261209000000-create-triages');
const sqlError = code => error => error.original?.code === code;

test('início de triagem em esquema exclusivo de rita_test', async t => {
    await withMigrationDatabase('test', async ({ sequelize: db, target }) => {
        assert.equal(target.database, 'rita_test');
        const schema = 'rita_triage_' + randomUUID().replaceAll('-', '');
        const context = db.getQueryInterface();
        await db.query('CREATE SCHEMA ' + schema);
        try {
            await db.query('GRANT USAGE ON SCHEMA ' + schema + ' TO rita_test_app');
            for (const name of previous) await require('../../migrations/' + name).up({ context }, schema);
            await migration.up({ context }, schema);
            await t.test('reversão vazia restaura a proteção administrativa e permite reaplicar', async () => {
                await migration.down({ context }, schema);
                assert.equal(await context.tableExists({ schema, tableName: 'triages' }), false);
                const [guard] = await db.query(`SELECT pg_get_functiondef('${schema}.rita_guard_attendance_transition()'::regprocedure) AS body,
                    pg_get_constraintdef(oid) AS events FROM pg_constraint WHERE conrelid = '${schema}.attendance_events'::regclass
                    AND conname = 'attendance_events_transition_check'`, { type: QueryTypes.SELECT });
                assert.doesNotMatch(guard.body, /em_triagem/);
                assert.doesNotMatch(guard.events, /triage_started/);
                await migration.up({ context }, schema);
            });
            await withApplicationDatabase('test', ({ sequelize: app }) => verify(t, schema, db, app));
        } finally {
            // O esquema foi criado exclusivamente por esta execução, com nome aleatório.
            await db.query('DROP SCHEMA ' + schema + ' CASCADE');
        }
    });
});

async function verify(t, schema, db, app) {
    const User = defineUser(app).schema(schema);
    const Patient = definePatient(app).schema(schema);
    const Attendance = defineAttendance(app, Patient);
    const Triage = defineTriage(app, Attendance, User);
    const config = readAuthConfig({}, 3000);
    let now = Date.now();
    const sessions = createSessions(app, config, { schema, clock: () => now });
    const context = { config, getAuthContext: async () => ({ User, Patient, Attendance, Triage, sessions }) };
    const api = request(createApp(createAuthRouter(context), null, createPatientsRouter(context),
        createAttendancesRouter(context), createTriagesRouter(context)));
    const password = 'Sintética ' + randomUUID();
    const hash = await hashPassword(password);
    const users = {}, logins = {};
    const login = async username => {
        const res = await api.post('/api/auth/login').set('Origin', config.origin).send({ identifier: username, password }).expect(200);
        return { Cookie: res.headers['set-cookie'][0].split(';')[0], Origin: config.origin, 'X-CSRF-Token': res.body.csrfToken };
    };
    for (const username of ['recepcao', 'enfermagem', 'enfermagem2', 'medico', 'admin']) {
        users[username] = await User.create({ full_name: 'Profissional ' + username, role: username.replace('2', ''),
            email: username + '@example.invalid', username, is_active: true, password_hash: hash });
        logins[username] = await login(username);
    }
    const root = '/api/triages';
    const nurse = logins.enfermagem, other = logins.enfermagem2, reception = logins.recepcao;
    const get = (path, headers = nurse) => api.get(path).set(headers);
    const post = (path, body, headers) => api.post(path).set(headers).send(body);
    const start = (id, headers = nurse) => post(root, { attendanceId: id }, headers);
    const cancel = id => post('/api/attendances/' + id + '/cancel', { reason: 'desistencia' }, reception);
    const queue = (params = '', headers = nurse) => get(root + '/queue' + params, headers);
    const patient = (name, extra = {}) => post('/api/patients', {
        fullName: name, birthDate: '2000-02-29', documentAbsenceReason: 'nao_possui', ...extra
    }, reception).expect(201).then(r => r.body);
    const arrive = patientId => post('/api/attendances', { patientId }, reception).expect(201).then(r => r.body);
    const waiting = async name => (await arrive((await patient(name)).id)).id;
    const select = (sql, bind = {}) => db.query(sql, { bind, type: QueryTypes.SELECT });
    const audit = id => select(`SELECT actor_id, operation, previous_status, next_status, occurred_at FROM ${schema}.attendance_events
        WHERE attendance_id = $id ORDER BY occurred_at`, { id });
    const records = id => select(`SELECT * FROM ${schema}.triages WHERE attendance_id = $id`, { id });
    async function waitLock(table) {
        const until = Date.now() + 5000;
        while (Date.now() < until) {
            const [row] = await app.query(`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
                AND usename = current_user AND wait_event_type = 'Lock' AND query LIKE $pattern) AS waiting`,
            { bind: { pattern: '%FROM "' + schema + '"."' + table + '"%FOR UPDATE%' }, type: QueryTypes.SELECT });
            if (row.waiting) return;
            await delay(15);
        }
        assert.fail('Bloqueio não observado em ' + table);
    }

    await t.test('origem, CSRF, sessão e matriz dos quatro perfis protegem fila, ficha e início', async () => {
        const id = randomUUID();
        for (const [headers, expected] of [[{}, 401], [reception, 403], [logins.medico, 403], [logins.admin, 403]]) {
            await queue('', headers).expect(expected);
            await get(root + '/' + id, headers).expect(expected);
            await start(id, headers).expect(expected);
        }
        await get('/api/patients/' + id).expect(403);
        await start(id).unset('X-CSRF-Token').expect(403).expect(r => assert.equal(r.body.error.code, 'CSRF_REJECTED'));
        await start(id).set('Origin', 'https://example.invalid').expect(403).expect(r => assert.equal(r.body.error.code, 'ORIGIN_REJECTED'));
        await api.post(root).set(nurse).type('form').send({ attendanceId: id }).expect(415);
        await queue().expect(200).expect({ page: 1, limit: 20, total: 0, awaiting: 0, inTriage: 0, items: [] });
        await start(id).expect(404).expect(r => assert.equal(r.body.error.code, 'ATTENDANCE_NOT_FOUND'));
        await get(root + '/' + id).expect(404).expect(r => assert.equal(r.body.error.code, 'TRIAGE_NOT_FOUND'));
    });

    await t.test('validação estrita recusa campos do servidor, IDs, filtros e paginação inválidos', async () => {
        for (const key of ['id', 'startedBy', 'startedAt', 'status', 'createdAt', 'updatedAt', 'patientId', 'risk']) {
            await post(root, { attendanceId: randomUUID(), [key]: 'sintético' }, nurse).expect(400)
                .expect(r => assert.equal(r.body.error.code, 'TRIAGE_FIELDS_NOT_ALLOWED'));
        }
        await post(root, {}, nurse).expect(400);
        await start('inválido').expect(400);
        await get(root + '/inválido').expect(400);
        await get(root + '/' + randomUUID() + '?extra=1').expect(400);
        await post(root + '?extra=1', { attendanceId: randomUUID() }, nurse).expect(400);
        for (const query of ['?limit=51', '?page=0', '?page=10001', '?cpf=1']) await queue(query).expect(400);
        for (const query of ['?q=a&q=b', '?q=%00', '?q=' + 'a'.repeat(121)]) await queue(query).expect(422);
    });

    await t.test('fila inclui dias anteriores, usa desempate por UUID, pesquisa literal e identificação mínima', async () => {
        const ids = [];
        for (const [name, status] of [['Anterior A', 'aguardando_triagem'], ['Anterior B', 'aguardando_triagem'], ['Encerrado', 'finalizado']]) {
            const owner = await patient(name);
            const [row] = await select(`INSERT INTO ${schema}.attendances (patient_id, registered_by, status, arrived_at)
                VALUES ($patient, $actor, $status, CURRENT_DATE - INTERVAL '2 days') RETURNING id`,
            { patient: owner.id, actor: users.recepcao.id, status });
            if (status === 'aguardando_triagem') ids.push(row.id);
        }
        ids.sort();
        const p = await patient('Pessoa sintética chegada', { socialName: 'Nome social da fila', cns: '700000000000005' });
        const a = await arrive(p.id);
        const first = (await queue('?limit=1').expect(200)).body;
        assert.equal(first.total, 3);
        assert.equal(first.items[0].attendanceId, ids[0]);
        assert.equal((await queue('?limit=1&page=2')).body.items[0].attendanceId, ids[1]);
        for (const q of ['sintética chegada', 'SOCIAL DA FILA', p.recordNumber]) {
            const res = await queue('?q=' + encodeURIComponent(q)).expect(200);
            assert.equal(res.headers['cache-control'], 'no-store');
            assert.equal(res.body.total, 1);
            const [item] = res.body.items;
            assert.equal(Date.parse(item.arrivedAt), Date.parse(a.arrivedAt));
            assert.deepEqual(item, { attendanceId: a.id, status: 'aguardando_triagem', arrivedAt: item.arrivedAt,
                recordNumber: p.recordNumber, patientName: p.socialName, professionalName: null, ownTriageId: null });
        }
        assert.equal((await queue('?q=%25_')).body.total, 0);
        await cancel(a.id).expect(200);
        assert.equal((await queue('?q=' + p.recordNumber)).body.total, 0);
        await start(a.id).expect(409).expect(r => assert.equal(r.body.error.code, 'ATTENDANCE_INVALID_TRANSITION'));
    });

    await t.test('início persiste ficha, autoria e horários; fila, consulta e indicadores refletem o mesmo atendimento', async () => {
        const p = await patient('Pessoa sintética integração');
        const a = await arrive(p.id);
        const overview = () => get('/api/attendances/overview', reception).expect(200).then(r => r.body.counts);
        const before = await overview();
        const res = await start(a.id).expect(201);
        const record = res.body;
        assert.equal(res.headers.location, root + '/' + record.id);
        assert.deepEqual(record, { id: record.id, startedAt: record.startedAt, professionalName: users.enfermagem.full_name,
            attendance: { id: a.id, status: 'em_triagem', arrivedAt: a.arrivedAt,
                patient: { fullName: p.fullName, socialName: null, birthDate: p.birthDate, recordNumber: p.recordNumber } } });
        const [stored] = await records(a.id);
        assert.notEqual(record.id, a.id);
        assert.equal(record.id, stored.id);
        assert.equal(stored.started_by, users.enfermagem.id);
        assert.equal(stored.started_at.toISOString(), record.startedAt);
        assert.deepEqual([stored.created_at, stored.updated_at], [stored.started_at, stored.started_at]);
        const events = await audit(a.id);
        assert.equal(events.length, 2);
        assert.deepEqual(events[1], { actor_id: stored.started_by, operation: 'triage_started',
            previous_status: 'aguardando_triagem', next_status: 'em_triagem', occurred_at: events[1].occurred_at });
        assert.ok(events[1].occurred_at >= stored.started_at);
        const view = headers => queue('?q=' + p.recordNumber, headers).expect(200).then(r => r.body.items[0]);
        assert.equal((await view(nurse)).ownTriageId, record.id);
        assert.equal((await view(other)).ownTriageId, null);
        assert.equal((await view(other)).professionalName, users.enfermagem.full_name);
        await get(root + '/' + record.id, other).expect(403).expect(r => assert.equal(r.body.error.code, 'TRIAGE_ACCESS_DENIED'));
        await get(root + '/' + record.id, reception).expect(403);
        await get(root + '/' + record.id, await login('enfermagem')).expect(200).expect(record);
        const administrative = (await get('/api/attendances/' + a.id, reception).expect(200)).body;
        assert.equal(administrative.status, 'em_triagem');
        assert.ok(!Object.hasOwn(administrative, 'triage'));
        await cancel(a.id).expect(409);
        assert.deepEqual(await overview(), { ...before, awaitingTriage: before.awaitingTriage - 1, inProgress: before.inProgress + 1 });
    });

    await t.test('inícios simultâneos por enfermeiros distintos e pelo mesmo enfermeiro preservam uma única autoria', async () => {
        for (const competitor of [other, nurse]) {
            const id = await waiting('Pessoa sintética concorrência');
            const result = await Promise.all([start(id), start(id, competitor)]);
            assert.deepEqual(result.map(r => r.status).sort(), competitor === nurse ? [200, 201] : [201, 409]);
            const created = result.find(r => r.status === 201).body;
            if (competitor === nurse) assert.deepEqual(result.find(r => r.status === 200).body, created);
            else assert.equal(result.find(r => r.status === 409).body.error.code, 'TRIAGE_ALREADY_ASSIGNED');
            assert.equal((await records(id)).length, 1);
            assert.equal((await audit(id)).length, 2);
        }
    });

    await t.test('início e cancelamento concorrentes respeitam a primeira operação a obter o bloqueio', async () => {
        for (const first of [start, cancel]) {
            const id = await waiting('Pessoa sintética disputa');
            let left, right;
            try {
                await db.transaction(async transaction => {
                    await db.query(`SELECT id FROM ${schema}.attendances WHERE id = $id FOR UPDATE`, { bind: { id }, transaction });
                    left = first(id).then(r => r.status);
                    await waitLock('attendances');
                    right = (first === start ? cancel(id) : start(id)).then(r => r.status);
                });
                assert.deepEqual(await Promise.all([left, right]), [first === start ? 201 : 200, 409]);
                assert.equal((await records(id)).length, first === start ? 1 : 0);
                assert.equal((await audit(id)).at(-1).operation, first === start ? 'triage_started' : 'attendance_cancelled');
            } finally { await Promise.all([left, right]); }
        }
    });

    await t.test('sessão revogada, mudança de perfil e expiração durante a espera impedem qualquer gravação', async () => {
        const id = await waiting('Pessoa sintética revalidação');
        for (const change of ['session', 'role', 'expiry']) {
            const headers = await login('enfermagem2');
            const table = change === 'expiry' ? 'attendances' : 'users';
            let pending;
            try {
                await db.transaction(async transaction => {
                    await db.query(`SELECT id FROM ${schema}.${table} WHERE id = $id FOR UPDATE`,
                        { bind: { id: table === 'users' ? users.enfermagem2.id : id }, transaction });
                    pending = start(id, headers).then(r => r.status);
                    await waitLock(table);
                    const options = { bind: { id: users.enfermagem2.id }, transaction };
                    if (change === 'session') await db.query(`DELETE FROM ${schema}.auth_sessions WHERE user_id = $id`, options);
                    if (change === 'role') await db.query(`UPDATE ${schema}.users SET role = 'medico' WHERE id = $id`, options);
                    if (change === 'expiry') now += config.idleMs + 1;
                });
                assert.equal(await pending, change === 'role' ? 403 : 401);
            } finally {
                await pending;
                if (change === 'role') await db.query(`UPDATE ${schema}.users SET role = 'enfermagem' WHERE id = $id`,
                    { bind: { id: users.enfermagem2.id } });
                if (change === 'expiry') now -= config.idleMs + 1;
            }
        }
        assert.equal((await records(id)).length, 0);
        assert.equal((await audit(id)).length, 1);
    });

    await t.test('falha da auditoria reverte estado e ficha; operação pode ser repetida após recuperação', async sub => {
        const id = await waiting('Pessoa sintética rollback');
        sub.mock.method(console, 'error', () => {});
        await db.query(`ALTER TABLE ${schema}.attendance_events ADD CONSTRAINT synthetic_failure
            CHECK (operation <> 'triage_started') NOT VALID`);
        try {
            await start(id).expect(500);
            assert.equal((await records(id)).length, 0);
            assert.equal((await audit(id)).length, 1);
            assert.equal((await get('/api/attendances/' + id, reception)).body.status, 'aguardando_triagem');
        } finally { await db.query(`ALTER TABLE ${schema}.attendance_events DROP CONSTRAINT synthetic_failure`); }
        await start(id).expect(201);
    });

    await t.test('FKs, unicidade, vínculo estado/ficha, privilégios mínimos e down protegem os registros', async () => {
        const id = await waiting('Pessoa sintética integridade');
        const actor = users.enfermagem.id;
        const table = schema + '.triages';
        const insert = (attendance, nurseId) => app.query('INSERT INTO ' + table + ' (attendance_id, started_by) VALUES ($id, $actor)',
            { bind: { id: attendance, actor: nurseId } });
        await assert.rejects(insert(randomUUID(), actor), sqlError('23503'));
        await assert.rejects(insert(id, randomUUID()), sqlError('23503'));
        await assert.rejects(insert(null, actor), sqlError('23502'));
        await assert.rejects(insert(id, null), sqlError('23502'));
        await assert.rejects(insert(id, actor), sqlError('23514'));
        await assert.rejects(app.query(`UPDATE ${schema}.attendances SET status = 'em_triagem' WHERE id = $id`,
            { bind: { id } }), sqlError('23514'));
        const saved = (await start(id).expect(201)).body;
        await assert.rejects(insert(id, actor), sqlError('23505'));
        const events = schema + '.attendance_events';
        for (const sql of ['DELETE FROM ' + table, 'TRUNCATE ' + table, 'UPDATE ' + table + ' SET started_at = now()',
            'UPDATE ' + table + ' SET started_by = gen_random_uuid()', 'INSERT INTO ' + table + ' (id) VALUES (gen_random_uuid())',
            'INSERT INTO ' + table + ' (started_at) VALUES (now())', 'SELECT created_at FROM ' + table,
            'SELECT * FROM ' + events, 'UPDATE ' + events + " SET operation = 'triage_started'", 'DELETE FROM ' + events,
            'TRUNCATE ' + events]) await assert.rejects(app.query(sql), sqlError('42501'));
        await assert.rejects(db.query(`DELETE FROM ${schema}.attendances WHERE id = $id`, { bind: { id } }),
            e => ['23001', '23503'].includes(e.original?.code));
        await assert.rejects(migration.down({ context: db.getQueryInterface() }, schema), sqlError('23514'));
        await get(root + '/' + saved.id).expect(200).expect(saved);
        assert.equal((await audit(id)).length, 2);
    });
}
