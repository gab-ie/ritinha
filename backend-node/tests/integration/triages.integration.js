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
const { nursingOverview } = require('../../src/services/triage-reads');

const previous = ['20261206000000-create-users', '20261206010000-create-auth-sessions',
    '20261208000000-add-user-management', '20261208010000-add-user-access-management',
    '20261208020000-create-patients', '20261208030000-create-attendances'];
const migration = require('../../migrations/20261209000000-create-triages');
const clinicalMigration = require('../../migrations/20261210000000-add-triage-records');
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

    const detail = (id, headers = nurse) => get(root + '/' + id + '/clinical', headers);
    const patch = (id, body, headers = nurse) => api.patch(root + '/' + id).set(headers).send(body);
    const finalize = (id, body, headers = nurse) => post(root + '/' + id + '/finalize', body, headers);
    const clinicalEvents = id => select(`SELECT attendance_id, actor_id, operation, changed_fields, previous_status, next_status, occurred_at
        FROM ${schema}.triage_events WHERE triage_id = $id ORDER BY occurred_at`, { id });
    const startFixture = async () => (await start(await waiting('Pessoa sintética ficha clínica')).expect(201)).body;
    const minimal = { chiefComplaint: 'Queixa sintética', riskClassification: 'verde', destination: 'sala_espera' };
    const ready = async record => (await patch(record.id, { version: 0, ...minimal }).expect(200)).body;
    const history = (params = '', headers = nurse) => get(root + '/history' + params, headers);
    const overview = (headers = nurse) => get(root + '/overview', headers);
    const existing = await startFixture();

    await t.test('a oitava migration preserva as fichas iniciadas e permite reversão antes de registros clínicos', async () => {
        const context = db.getQueryInterface();
        await clinicalMigration.up({ context }, schema);
        const res = await detail(existing.id).expect(200);
        assert.deepEqual(res.body.attendance, existing.attendance);
        assert.equal(res.body.startedAt, existing.startedAt);
        assert.equal(res.body.version, 0);
        assert.equal(res.body.finalizedAt, null);
        assert.ok(Object.values(res.body.clinical).every(value => value === null));
        const types = await select(`SELECT column_name, data_type, numeric_precision, numeric_scale, is_nullable
            FROM information_schema.columns WHERE table_schema = $schema AND table_name = 'triages'
            AND column_name IN ('weight_kg', 'capillary_glucose', 'version') ORDER BY column_name`, { schema });
        assert.deepEqual(types, [
            { column_name: 'capillary_glucose', data_type: 'smallint', numeric_precision: 16, numeric_scale: 0, is_nullable: 'YES' },
            { column_name: 'version', data_type: 'integer', numeric_precision: 32, numeric_scale: 0, is_nullable: 'NO' },
            { column_name: 'weight_kg', data_type: 'numeric', numeric_precision: 6, numeric_scale: 2, is_nullable: 'YES' }
        ]);
        await clinicalMigration.down({ context }, schema);
        await get(root + '/' + existing.id).expect(200).expect(existing);
        await clinicalMigration.up({ context }, schema);
        await detail(existing.id).expect(200).expect(res.body);
    });

    await t.test('preserva campos omitidos, permite limpar opcionais e registra somente mudanças efetivas', async () => {
        const id = existing.id;
        const draft = { version: 0, chiefComplaint: '  Queixa sintética  ', weightKg: '62.5', heartRate: 68,
            temperatureC: '37.1', narrative: 'Primeira linha\r\nSegunda linha' };
        const res = await patch(id, draft).expect(200);
        const fields = res.body.clinical;
        assert.equal(res.body.version, 1);
        assert.equal(res.body.attendance.status, 'em_triagem');
        assert.equal(fields.chiefComplaint, 'Queixa sintética');
        assert.equal(fields.weightKg, '62.50');
        assert.equal(fields.temperatureC, '37.1');
        assert.equal(fields.heartRate, 68);
        assert.equal(fields.narrative, 'Primeira linha\nSegunda linha');
        await detail(id, await login('enfermagem')).expect(200).expect(res.body);
        await patch(id, { ...draft, version: 1 }).expect(200).expect(res.body);
        assert.equal((await clinicalEvents(id)).length, 1);
        const cleaned = await patch(id, { version: 1, narrative: null, allergyStatus: 'desconhecida' }).expect(200);
        assert.equal(cleaned.body.clinical.narrative, null);
        assert.equal(cleaned.body.clinical.allergyStatus, 'desconhecida');
        assert.equal(cleaned.body.clinical.chiefComplaint, fields.chiefComplaint);
        assert.equal(cleaned.body.clinical.weightKg, fields.weightKg);
        assert.equal(cleaned.body.version, 2);
        const events = await clinicalEvents(id);
        assert.deepEqual(events[1], { attendance_id: existing.attendance.id, actor_id: users.enfermagem.id, operation: 'triage_updated',
            changed_fields: ['narrative', 'allergy_status'], previous_status: null, next_status: null, occurred_at: events[1].occurred_at });
    });

    await t.test('valida formatos, relações, ausências, autoria da classificação e campos controlados', async () => {
        const { id } = await startFixture();
        for (const input of [{ version: '0' }, { version: 0, weightKg: 62.5 }, { version: 0, heightM: '1,8' },
            { version: 0, temperatureC: '37.12' }, { version: 0, oxygenSaturationPct: '101' },
            { version: 0, heartRate: 4.1 }, { version: 0, systolicBp: -1 }, { version: 0, riskClassification: '\0' },
            { version: 0, relevantHistory: 'x'.repeat(2001) }, { version: 0, allergyStatus: 'sim' },
            { version: 0, allergyDetails: 'Sem estado de presença' }, { version: 0, riskProtocol: 'Indicação sintética' },
            { version: 0, chiefComplaint: '  ' }]) await patch(id, input).expect(422);
        for (const key of ['id', 'startedBy', 'finalizedAt', 'finalizedBy', 'riskClassifiedAt', 'riskClassifiedBy', 'status']) {
            await patch(id, { version: 0, [key]: randomUUID() }).expect(400);
        }
        await finalize(id, { version: 0, chiefComplaint: 'Fechamento fora do rascunho' }).expect(400);
        await finalize(id, { version: 0 }).expect(422).expect(r => assert.equal(r.body.error.code, 'TRIAGE_FINALIZATION_INCOMPLETE'));
        await patch(id, { version: 0, allergyStatus: 'ausencia_relatada' }).expect(200);
        const manual = await patch(id, { version: 1, allergyStatus: 'presenca_relatada', allergyDetails: 'Relato sintético',
            riskClassification: minimal.riskClassification, riskProtocol: 'Identificação declarada no teste' }).expect(200);
        assert.equal(manual.body.clinical.riskClassification, minimal.riskClassification);
        assert.equal(manual.body.clinical.allergyDetails, 'Relato sintético');
        assert.equal(manual.body.riskClassifiedBy, users.enfermagem.id);
        assert.ok(Date.parse(manual.body.riskClassifiedAt) >= Date.parse(manual.body.startedAt));
        await patch(id, { version: 2, riskClassification: null }).expect(422);
        const cleared = await patch(id, { version: 2, riskClassification: null, riskProtocol: null,
            allergyStatus: null, allergyDetails: null }).expect(200);
        assert.equal(cleared.body.clinical.allergyStatus, null);
        assert.equal(cleared.body.riskClassifiedBy, null);
        assert.equal(cleared.body.riskClassifiedAt, null);
    });

    await t.test('a API aceita somente os cinco códigos canônicos e mantém ausência independente do destino', async () => {
        const { id } = await startFixture();
        const categories = ['vermelho', 'laranja', 'amarelo', 'verde', 'azul'];
        for (const [version, category] of categories.entries()) {
            const { body } = await patch(id, { version, riskClassification: category }).expect(200);
            assert.equal(body.clinical.riskClassification, category);
            assert.equal(body.clinical.destination, null);
            assert.equal(body.riskClassifiedBy, users.enfermagem.id);
            await detail(id).expect(200).expect(body);
        }
        for (const value of ['Azul', 'azul ', ' verde', 'Não urgente', 'cinza', '', 2, {}]) {
            await patch(id, { version: 5, riskClassification: value }).expect(422);
        }
        const { body } = await patch(id, { version: 5, riskClassification: null, destination: 'emergencia' }).expect(200);
        assert.equal(body.clinical.riskClassification, null);
        assert.equal(body.clinical.destination, 'emergencia');
        assert.equal(body.riskClassifiedBy, null);
    });

    await t.test('um texto legado permanece no rascunho e na ficha concluída até eventual alteração autorizada da ficha aberta', async () => {
        const open = await startFixture();
        const closed = await startFixture();
        const legacy = 'Registro textual anterior — sem código de categoria';
        const seedLegacy = async id => db.query(`UPDATE ${schema}.triages SET chief_complaint = 'Registro sintético',
            risk_classification = $legacy, destination = 'sala_espera' WHERE id = $id`, { bind: { id, legacy } });
        await seedLegacy(open.id);
        await seedLegacy(closed.id);
        await db.transaction(async transaction => {
            await db.query(`UPDATE ${schema}.triages SET finalized_by = started_by WHERE id = $id`,
                { bind: { id: closed.id }, transaction });
            await db.query(`UPDATE ${schema}.attendances SET status = 'aguardando_consulta' WHERE id = $id`,
                { bind: { id: closed.attendance.id }, transaction });
        });

        const { body: completed } = await detail(closed.id).expect(200);
        assert.equal(completed.clinical.riskClassification, legacy);
        assert.equal(completed.attendance.status, 'aguardando_consulta');
        await patch(closed.id, { version: completed.version, riskClassification: 'azul' }).expect(409);
        await detail(closed.id).expect(200).expect(completed);

        const { body: draft } = await patch(open.id, { version: 1, observations: 'Observação sintética' }).expect(200);
        assert.equal(draft.clinical.riskClassification, legacy);
        await finalize(open.id, { version: draft.version }).expect(422)
            .expect(r => assert.equal(r.body.error.code, 'TRIAGE_LEGACY_RISK_CLASSIFICATION'));
        await detail(open.id).expect(200).expect(draft);
        const { body: revised } = await patch(open.id, { version: draft.version, riskClassification: 'verde' }).expect(200);
        assert.equal(revised.clinical.riskClassification, 'verde');
        await finalize(open.id, { version: revised.version }).expect(200);
    });

    await t.test('decimais conservam a precisão declarada sem arredondar e zero tem significado distinto de nulo', async () => {
        const { id } = await startFixture();
        const { body } = await patch(id, { version: 0, weightKg: '62.01', heightM: '1.753', temperatureC: '36.5',
            oxygenSaturationPct: '100.0', capillaryGlucose: 0, diastolicBp: 80 }).expect(200);
        assert.equal(body.clinical.weightKg, '62.01');
        assert.equal(body.clinical.heightM, '1.753');
        assert.equal(body.clinical.temperatureC, '36.5');
        assert.equal(body.clinical.oxygenSaturationPct, '100.0');
        assert.equal(body.clinical.capillaryGlucose, 0);
        assert.equal(body.clinical.systolicBp, null);
        for (const values of [{ heightM: '1.7531' }, { weightKg: '62.019' }, { weightKg: '62,01' },
            { oxygenSaturationPct: '100.1' }, { systolicBp: '120' }]) await patch(id, { version: 1, ...values }).expect(422);
        await detail(id).expect(200).expect(body);
    });

    await t.test('restringe leitura, edição e finalização ao autor autorizado e exige origem, CSRF e sessão', async () => {
        const { id } = await startFixture();
        const otherNurse = await login('enfermagem2');
        for (const [headers, code] of [[{}, 401], [reception, 403], [logins.medico, 403], [logins.admin, 403], [otherNurse, 403]]) {
            await detail(id, headers).expect(code);
            await patch(id, { version: 0, ...minimal }, headers).expect(code);
            await finalize(id, { version: 0 }, headers).expect(code);
        }
        await patch(id, { version: 0 }).unset('X-CSRF-Token').expect(403);
        await finalize(id, { version: 0 }).set('Origin', 'https://example.invalid').expect(403);
        await detail(randomUUID()).expect(404);
        await patch(randomUUID(), { version: 0 }).expect(404);
        assert.deepEqual(await clinicalEvents(id), []);
    });

    await t.test('a limitação de emergência preserva a classificação vermelha e o destino declarado', async () => {
        const record = await startFixture();
        const { body: draft } = await patch(record.id, { version: 0, ...minimal, riskClassification: 'vermelho' }).expect(200);
        await finalize(record.id, { version: draft.version }).expect(422)
            .expect(r => assert.equal(r.body.error.code, 'TRIAGE_DESTINATION_UNSUPPORTED'));
        await detail(record.id).expect(200).expect(draft);
        assert.equal(draft.clinical.destination, 'sala_espera');
        assert.equal(draft.clinical.riskClassification, 'vermelho');
        assert.equal(draft.attendance.status, 'em_triagem');
        assert.deepEqual((await clinicalEvents(record.id)).map(event => event.operation), ['triage_updated']);
    });

    await t.test('conclui para consulta, preserva o histórico imutável e mantém a projeção administrativa mínima', async () => {
        const record = await startFixture();
        const { id, attendance } = record;
        const before = (await get('/api/attendances/overview', reception).expect(200)).body.counts;
        const { body: draft } = await patch(id, { version: 0, ...minimal, destination: 'emergencia' }).expect(200);
        await finalize(id, { version: draft.version }).expect(422)
            .expect(r => assert.equal(r.body.error.code, 'TRIAGE_DESTINATION_UNSUPPORTED'));
        const { body: persisted } = await patch(id, { version: draft.version, destination: 'sala_espera' }).expect(200);
        const queueBefore = (await queue('?q=' + attendance.patient.recordNumber).expect(200)).body;
        assert.equal(queueBefore.total, 1);
        assert.ok(!JSON.stringify(queueBefore).includes(minimal.riskClassification));
        const { body: result } = await finalize(id, { version: persisted.version }).expect(200);
        assert.equal(result.version, persisted.version + 1);
        assert.equal(result.finalizedBy, users.enfermagem.id);
        assert.equal(result.attendance.id, attendance.id);
        assert.equal(result.attendance.status, 'aguardando_consulta');
        assert.deepEqual(result.clinical, persisted.clinical);
        assert.ok(Date.parse(result.finalizedAt) >= Date.parse(result.riskClassifiedAt));
        await detail(id).expect(200).expect(result);
        await detail(id, await login('enfermagem2')).expect(403);
        await finalize(id, { version: result.version }).expect(409);
        await patch(id, { version: result.version, chiefComplaint: 'Alteração indevida' }).expect(409);
        await cancel(attendance.id).expect(409);
        const event = (await clinicalEvents(id)).at(-1);
        assert.deepEqual(event, { attendance_id: attendance.id, actor_id: result.finalizedBy, operation: 'triage_finalized',
            changed_fields: ['finalized_by', 'finalized_at'], previous_status: 'em_triagem', next_status: 'aguardando_consulta',
            occurred_at: event.occurred_at });
        const list = (await queue('?q=' + attendance.patient.recordNumber).expect(200)).body;
        assert.equal(list.total, 0);
        assert.equal(list.inTriage, queueBefore.inTriage - 1);
        assert.equal(list.awaiting, queueBefore.awaiting);
        const after = (await get('/api/attendances/overview', reception).expect(200)).body;
        assert.deepEqual(after.counts, before);
        assert.equal(after.movement.find(item => item.id === attendance.id).status, 'aguardando_consulta');
        const adminView = (await get('/api/attendances/' + attendance.id, reception).expect(200)).body;
        assert.equal(adminView.status, 'aguardando_consulta');
        assert.ok(!JSON.stringify(adminView).includes(minimal.riskClassification));
        await assert.rejects(app.query(`UPDATE ${schema}.triages SET observations = 'mudança' WHERE id = $id`, { bind: { id } }), sqlError('23514'));
        await assert.rejects(app.query(`UPDATE ${schema}.attendances SET status = 'em_triagem' WHERE id = $id`,
            { bind: { id: attendance.id } }), sqlError('23514'));
    });

    await t.test('conflitos entre sessões e entre edição e finalização nunca sobrescrevem a versão mais nova', async () => {
        const record = await startFixture();
        const second = await login('enfermagem');
        for (const action of [patch, finalize]) {
            const { version } = action === patch ? await ready(record) : (await detail(record.id)).body;
            const last = action === patch ? { version, narrative: 'Sessão 2' } : { version };
            const responses = await Promise.all([patch(record.id, { version, observations: 'Sessão 1 na versão ' + version }),
                action(record.id, last, second)]);
            assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
            const saved = responses.find(r => r.status === 200).body;
            assert.equal(saved.version, version + 1);
            await detail(record.id).expect(200).expect(saved);
        }
        assert.equal((await clinicalEvents(record.id)).length, 3);
    });

    await t.test('sessão revogada ou expirada durante operações clínicas impede editar e finalizar', async () => {
        const record = await ready(await startFixture());
        for (const action of [patch, finalize]) {
            const headers = await login('enfermagem');
            let pending;
            try {
                await db.transaction(async transaction => {
                    const table = action === patch ? 'users' : 'attendances';
                    await db.query(`SELECT id FROM ${schema}.${table} WHERE id = $id FOR UPDATE`,
                        { bind: { id: action === patch ? users.enfermagem.id : record.attendance.id }, transaction });
                    pending = action(record.id, action === patch ? { version: record.version, narrative: 'Recusado' } : { version: record.version },
                        headers).then(res => res.status);
                    await waitLock(table);
                    if (action === patch) await db.query(`DELETE FROM ${schema}.auth_sessions WHERE csrf_token = $csrf`,
                        { bind: { csrf: headers['X-CSRF-Token'] }, transaction });
                    else now += config.idleMs + 1;
                });
                assert.equal(await pending, 401);
            } finally {
                await pending;
                if (action === finalize) now -= config.idleMs + 1;
            }
        }
        await detail(record.id, await login('enfermagem')).expect(200).expect(record);
        assert.equal((await clinicalEvents(record.id)).length, 1);
    });

    await t.test('falha de auditoria impede edição e conclusão e preserva o estado administrativo', async sub => {
        const record = await ready((await start(await waiting('Pessoa sintética atomicidade'), await login('enfermagem')).expect(201)).body);
        sub.mock.method(console, 'error', () => {});
        await db.query(`ALTER TABLE ${schema}.triage_events ADD CONSTRAINT reject_clinical_event CHECK (false) NOT VALID`);
        try {
            await patch(record.id, { version: record.version, narrative: 'Alteração sintética' }).expect(500);
            await finalize(record.id, { version: record.version }).expect(500);
            await detail(record.id).expect(200).expect(record);
            const receptionView = (await get('/api/attendances/' + record.attendance.id, reception).expect(200)).body;
            assert.equal(receptionView.status, 'em_triagem');
            assert.equal((await clinicalEvents(record.id)).length, 1);
        } finally { await db.query(`ALTER TABLE ${schema}.triage_events DROP CONSTRAINT reject_clinical_event`); }
    });

    await t.test('constraints, autoria e privilégios protegem tabelas e a reversão recusa dados clínicos gravados', async () => {
        const record = await startFixture();
        const id = record.id;
        const table = schema + '.triages', events = schema + '.triage_events';
        const update = sql => app.query(`UPDATE ${table} SET ${sql} WHERE id = $id`, { bind: { id } });
        for (const assignment of ["destination = 'inventado'", 'oxygen_saturation_pct = 101', "allergy_details = 'sem estado'"]) {
            await assert.rejects(update(assignment), sqlError('23514'));
        }
        await assert.rejects(update('systolic_bp = 32768'), sqlError('22003'));
        await assert.rejects(update("chief_complaint = repeat('a',501)"), sqlError('22001'));
        for (const assignment of ['version = 0', 'finalized_at = now()', 'risk_classified_at = now()', 'started_by = gen_random_uuid()']) {
            await assert.rejects(update(assignment), sqlError('42501'));
        }
        for (const sql of [`DELETE FROM ${table}`, `SELECT * FROM ${events}`, `DELETE FROM ${events}`,
            `UPDATE ${events} SET operation = 'triage_updated'`, `TRUNCATE ${events}`,
            `INSERT INTO ${events} (occurred_at) VALUES (now())`]) await assert.rejects(app.query(sql), sqlError('42501'));
        await assert.rejects(app.query(`UPDATE ${schema}.attendances SET status = 'aguardando_consulta' WHERE id = $id`,
            { bind: { id: record.attendance.id } }), sqlError('23514'));
        await assert.rejects(clinicalMigration.down({ context: db.getQueryInterface() }, schema), sqlError('23514'));
        await detail(id).expect(200);
    });

    await t.test('histórico e visão geral exigem autorização e rejeitam filtros inválidos', async () => {
        for (const [headers, status] of [[{}, 401], [reception, 403], [logins.medico, 403], [logins.admin, 403]]) {
            await history('', headers).expect(status);
            await overview(headers).expect(status);
        }
        await get(root + '/overview?actor=outro').expect(400);
        await history('?professionalId=outro').expect(400);
        await history('?limit=51').expect(400);
        for (const params of ['?from=2026-02-29', '?to=10/02/2026', '?from=2026-02-11&to=2026-02-10',
            '?to=2026-02-10&to=2026-02-11', '?from=0000-02-10']) {
            await history(params).expect(422).expect(r => assert.equal(r.body.error.code, 'INVALID_TRIAGE_PERIOD'));
        }
    });

    await t.test('conclusão atualiza fila e visão geral, e histórico permanece após avanço administrativo', async () => {
        const { id: patientId, recordNumber } = await patient('Pessoa Sintética Histórico', { socialName: 'Nome social histórico' });
        const { id: attendanceId } = await arrive(patientId);
        const { body: started } = await start(attendanceId).expect(201);
        const query = '?q=' + recordNumber;
        await history(query).expect(200).expect({ page: 1, limit: 20, total: 0, items: [] });
        const { body: before } = await overview().expect(200);
        const { version } = await ready(started);
        const { body: done } = await finalize(started.id, { version }).expect(200);
        const { body: after } = await overview().expect(200);
        assert.equal(after.inTriage, before.inTriage - 1);
        assert.equal(after.awaiting, before.awaiting);
        assert.equal(after.completedToday, before.completedToday + 1);
        assert.deepEqual(after.recentCompletions[0], { id: done.id, finalizedAt: done.finalizedAt, patientName: 'Nome social histórico' });
        const otherNurse = await login('enfermagem2');
        const { body: otherOverview } = await overview(otherNurse).expect(200);
        assert.equal(otherOverview.completedToday, after.completedToday);
        assert.ok(!otherOverview.recentCompletions.some(item => item.id === done.id));
        await history(query, otherNurse).expect(200).expect({ page: 1, limit: 20, total: 0, items: [] });
        await queue(query).expect(200).expect(r => assert.equal(r.body.total, 0));

        const item = { id: done.id, patientName: 'Nome social histórico', recordNumber, status: 'concluida',
            professionalName: 'Profissional enfermagem', startedAt: done.startedAt, finalizedAt: done.finalizedAt };
        for (const q of [recordNumber, 'Pessoa Sintética Histórico', 'nome social histórico']) {
            await history('?q=' + encodeURIComponent(q)).expect(200).expect(r => assert.deepEqual(r.body.items, [item]));
        }
        for (const status of ['em_consulta', 'finalizado']) {
            // Simula a transição futura somente no esquema descartável.
            await db.transaction(async transaction => {
                await db.query(`ALTER TABLE ${schema}.attendances DISABLE TRIGGER attendances_guard_transition`, { transaction });
                await db.query(`UPDATE ${schema}.attendances SET status = $status WHERE id = $attendanceId`,
                    { bind: { status, attendanceId }, transaction });
                await db.query(`ALTER TABLE ${schema}.attendances ENABLE TRIGGER attendances_guard_transition`, { transaction });
            });
            await history(query).expect(200).expect(r => assert.deepEqual(r.body.items, [item]));
            await detail(done.id).expect(200).expect(r => {
                assert.equal(r.body.attendance.status, status);
                assert.deepEqual(r.body.clinical, done.clinical);
            });
        }
        await patch(done.id, { version: done.version, narrative: 'Alteração indevida' }).expect(409);
    });

    await t.test('datas civis em São Paulo limitam conclusões por finalized_at e paginam com desempate estável', async () => {
        const ids = [];
        for (const [index, time] of ['2026-02-10T02:59:59.999Z', '2026-02-10T03:00:00Z', '2026-02-10T03:00:00Z',
            '2026-02-11T03:00:00Z'].entries()) {
            const draft = await ready((await start(await waiting('Limite operacional sintético ' + index)).expect(201)).body);
            const { body: done } = await finalize(draft.id, { version: draft.version }).expect(200);
            await db.transaction(async transaction => {
                await db.query(`ALTER TABLE ${schema}.triages DISABLE TRIGGER triages_guard_update`, { transaction });
                await db.query(`UPDATE ${schema}.triages SET started_at = '2026-02-09T00:00:00Z',
                    created_at = '2026-02-09T00:00:00Z', risk_classified_at = $time, finalized_at = $time,
                    updated_at = '2026-02-12T00:00:00Z' WHERE id = $id`, { bind: { time, id: done.id }, transaction });
                await db.query(`SET CONSTRAINTS ALL IMMEDIATE`, { transaction });
                await db.query(`ALTER TABLE ${schema}.triages ENABLE TRIGGER triages_guard_update`, { transaction });
            });
            ids.push(done.id);
        }
        const params = '?q=Limite+operacional&from=2026-02-10&to=2026-02-10&limit=1';
        for (const [index, id] of ids.slice(1, 3).sort().reverse().entries()) {
            await history(params + '&page=' + (index + 1)).expect(200).expect(r => {
                assert.equal(r.body.total, 2);
                assert.deepEqual(r.body.items.map(item => item.id), [id]);
            });
        }
        for (const [time, day, completed] of [['2026-02-10T02:59:59.999Z', '2026-02-09', 1],
            ['2026-02-10T03:00:00Z', '2026-02-10', 2], ['2026-02-11T03:00:00Z', '2026-02-11', 1]]) {
            const summary = await nursingOverview(Triage, users.enfermagem.id, undefined, time);
            assert.equal(summary.operationalDate, day);
            assert.equal(summary.completedToday, completed);
        }
    });
}
