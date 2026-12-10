const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readdir } = require('node:fs/promises');
const { join } = require('node:path');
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
const { createConsultationsRouter } = require('../../src/http/consultations');
const { defineUser } = require('../../src/models/user');
const { definePatient } = require('../../src/models/patient');
const { defineAttendance } = require('../../src/models/attendance');
const { defineTriage } = require('../../src/models/triage');
const { defineConsultation } = require('../../src/models/consultation');
const { hashPassword } = require('../../src/services/passwords');
const { createSessions } = require('../../src/services/sessions');

const migration = '20261210010000-create-consultations.js';
const root = '/api/consultations';
const sqlError = code => error => error.original?.code === code;

test('fluxo médico em esquema exclusivo de rita_test', async t => {
    await withMigrationDatabase('test', async ({ sequelize: db, target }) => {
        assert.equal(target.database, 'rita_test');
        const schema = 'rita_medical_' + randomUUID().replaceAll('-', '');
        const context = db.getQueryInterface();
        await db.query('CREATE SCHEMA ' + schema);
        try {
            await db.query('GRANT USAGE ON SCHEMA ' + schema + ' TO rita_test_app');
            const directory = join(__dirname, '../../migrations');
            const files = (await readdir(directory)).filter(name => name.endsWith('.js')).sort();
            assert.equal(files.indexOf(migration), 8);
            for (const file of files.slice(0, 8)) await require(join(directory, file)).up({ context }, schema);
            await withApplicationDatabase('test', ({ sequelize }) =>
                verify(t, schema, db, sequelize, require(join(directory, migration))));
        } finally {
            await db.query('DROP SCHEMA ' + schema + ' CASCADE');
        }
    });
});

async function verify(t, schema, db, sequelize, ninth) {
    const User = defineUser(sequelize).schema(schema);
    const Patient = definePatient(sequelize).schema(schema);
    const Attendance = defineAttendance(sequelize, Patient);
    const Triage = defineTriage(sequelize, Attendance, User);
    const Consultation = defineConsultation(sequelize, Attendance, User);
    const config = readAuthConfig({}, 3000);
    let now = Date.now();
    const sessions = createSessions(sequelize, config, { schema, clock: () => now });
    const context = { config, getAuthContext: async () => ({ User, Patient, Attendance, Triage, Consultation, sessions }) };
    const api = request(createApp(createAuthRouter(context), null, createPatientsRouter(context),
        createAttendancesRouter(context), createTriagesRouter(context), createConsultationsRouter(context)));
    const password = 'Conta sintética ' + randomUUID();
    const password_hash = await hashPassword(password);
    const users = {};
    const credentials = {};
    async function login(username) {
        const res = await api.post('/api/auth/login').set('Origin', config.origin).send({ identifier: username, password }).expect(200);
        return { Cookie: res.headers['set-cookie'][0].split(';')[0], Origin: config.origin, 'X-CSRF-Token': res.body.csrfToken };
    }
    for (const username of ['recepcao', 'enfermagem', 'medico', 'medico2', 'admin']) {
        users[username] = await User.create({ username, email: username + '@example.invalid', full_name: 'Pessoa ' + username,
            role: username.replace('2', ''), is_active: true, password_hash,
            ...(username === 'medico' ? { professional_council: 'CRM', professional_state: 'SP', professional_registration: '1234' } : {}) });
        credentials[username] = await login(username);
    }
    const { recepcao, enfermagem, medico, medico2, admin } = credentials;
    const get = (path, headers = medico) => api.get(path).set(headers);
    const post = (path, data, headers) => api.post(path).set(headers).send(data);
    const patch = (path, data, headers = medico) => api.patch(path).set(headers).send(data);
    const select = (sql, bind = {}) => db.query(sql, { bind, type: QueryTypes.SELECT });
    const events = id => select(`SELECT * FROM ${schema}.consultation_events WHERE consultation_id = $id ORDER BY occurred_at`, { id });
    const start = (attendanceId, headers = medico) => post(root, { attendanceId }, headers);
    const details = (id, headers) => get(root + '/' + id, headers);
    const update = (id, data, headers) => patch(root + '/' + id, data, headers);
    const queue = (query = '', headers) => get(root + '/queue' + query, headers);

    async function arrive(fullName, socialName) {
        const { body: patient } = await post('/api/patients', { fullName, socialName, birthDate: '2000-02-29',
            documentAbsenceReason: 'nao_possui' }, recepcao).expect(201);
        const { body: attendance } = await post('/api/attendances', { patientId: patient.id }, recepcao).expect(201);
        return { patient, attendance };
    }
    async function triage(attendanceId, color = 'verde') {
        const { body: record } = await post('/api/triages', { attendanceId }, enfermagem).expect(201);
        const { body: draft } = await patch('/api/triages/' + record.id, { version: 0, chiefComplaint: 'Queixa sintética',
            narrative: 'Relato sintético', allergyStatus: 'desconhecida', relevantHistory: 'Antecedente sintético',
            observations: 'Observação sintética', riskClassification: color, destination: 'sala_espera',
            temperatureC: '36.5', heightM: '1.73', capillaryGlucose: 0 }, enfermagem).expect(200);
        return { id: record.id, draft };
    }
    async function complete(attendanceId, color) {
        const { id, draft } = await triage(attendanceId, color);
        return post('/api/triages/' + id + '/finalize', { version: draft.version }, enfermagem).expect(200).then(r => r.body);
    }

    const old = await arrive('Pessoa anterior %_', 'Nome Social Sintético');
    const oldTriage = await complete(old.attendance.id);
    const qi = db.getQueryInterface();
    await ninth.up({ context: qi }, schema);
    await t.test('reversão vazia preserva triagem existente, restaura transições e permite reaplicar', async () => {
        await ninth.down({ context: qi }, schema);
        assert.equal(await qi.tableExists({ schema, tableName: 'consultations' }), false);
        const [guard] = await select(`SELECT pg_get_functiondef('${schema}.rita_guard_attendance_transition()'::regprocedure) AS body`);
        assert.match(guard.body, /aguardando_consulta/);
        assert.doesNotMatch(guard.body, /em_consulta/);
        await ninth.up({ context: qi }, schema);
    });

    await t.test('fila mantém registros anteriores, pagina com desempate e exclui estados incompatíveis', async () => {
        const next = await arrive('Pessoa seguinte');
        await complete(next.attendance.id, 'amarelo');
        const waiting = await arrive('Ainda aguardando triagem');
        const inTriage = await arrive('Ainda em triagem');
        await triage(inTriage.attendance.id);
        const cancelled = await arrive('Atendimento cancelado');
        await post('/api/attendances/' + cancelled.attendance.id + '/cancel', { reason: 'desistencia' }, recepcao).expect(200);
        const [finalized] = await select(`INSERT INTO ${schema}.attendances (patient_id, registered_by, status)
            VALUES ($patient, $actor, 'finalizado') RETURNING id`, { patient: cancelled.patient.id, actor: users.recepcao.id });
        const unsupported = await arrive('Atendimento sem triagem concluída');
        await db.transaction(async transaction => {
            await db.query(`ALTER TABLE ${schema}.attendances DISABLE TRIGGER attendances_guard_transition`, { transaction });
            await db.query(`UPDATE ${schema}.attendances SET status = 'aguardando_consulta' WHERE id = $id`,
                { bind: { id: unsupported.attendance.id }, transaction });
            await db.query(`UPDATE ${schema}.attendances SET arrived_at = CURRENT_DATE - INTERVAL '2 days'
                WHERE id IN ($one, $two)`, { bind: { one: old.attendance.id, two: next.attendance.id }, transaction });
            await db.query(`ALTER TABLE ${schema}.attendances ENABLE TRIGGER attendances_guard_transition`, { transaction });
        });
        const expected = [old.attendance.id, next.attendance.id].sort();
        for (const page of [1, 2]) {
            const { body } = await queue('?limit=1&page=' + page).expect(200);
            assert.equal(body.total, 2);
            assert.equal(body.awaiting, 2);
            assert.equal(body.items[0].attendanceId, expected[page - 1]);
            assert.deepEqual(Object.keys(body.items[0]).sort(), [
                'attendanceId', 'status', 'arrivedAt', 'triageFinalizedAt', 'riskClassification', 'patientName',
                'recordNumber', 'professionalName', 'ownConsultationId',
            ].sort());
        }
        for (const q of ['%_', 'Nome Social', old.patient.recordNumber]) {
            const { body } = await queue('?q=' + encodeURIComponent(q)).expect(200);
            assert.equal(body.items[0].patientName, 'Nome Social Sintético');
            assert.equal(body.total, 1);
        }
        assert.equal((await queue('?status=em_consulta').expect(200)).body.total, 0);
        for (const id of [waiting.attendance.id, inTriage.attendance.id, cancelled.attendance.id, finalized.id, unsupported.attendance.id]) {
            await start(id).expect(409);
        }
        for (const qs of ['?limit=51', '?page=0', '?page=10001', '?cpf=1']) await queue(qs).expect(400);
        for (const qs of ['?q=a&q=b', '?q=%00', '?status=cancelado']) await queue(qs).expect(422);
    });

    await t.test('origem, CSRF, sessão e permissões específicas dos quatro perfis', async () => {
        for (const [headers, code] of [[recepcao, 403], [enfermagem, 403], [admin, 403], [{}, 401]]) {
            await queue('', headers).expect(code);
            await start(old.attendance.id, headers).expect(code);
            await details(randomUUID(), headers).expect(code);
            await update(randomUUID(), { version: 0 }, headers).expect(code);
        }
        await start(old.attendance.id).unset('X-CSRF-Token').expect(403);
        await start(old.attendance.id).set('Origin', 'https://example.invalid').expect(403);
        await get('/api/patients/' + old.patient.id).expect(403);
        await get('/api/triages/' + oldTriage.id + '/clinical').expect(403);
        await start(randomUUID()).expect(404);
        await start('invalido').expect(400);
        await post(root, { attendanceId: old.attendance.id, startedBy: users.medico2.id }, medico).expect(400);
        await api.post(root).set(medico).type('form').send({ attendanceId: old.attendance.id }).expect(415);
        await details('invalido').expect(400);
    });

    let id, owner, other;
    await t.test('concorrência, idempotência, autoria, recepção e projeção contextual em leitura', async () => {
        const overview = async () => (await get('/api/attendances/overview', recepcao).expect(200)).body.counts.inProgress;
        const inProgress = await overview();
        const attempts = await Promise.all([start(old.attendance.id), start(old.attendance.id, medico2)]);
        assert.deepEqual(attempts.map(item => item.status).sort(), [201, 409]);
        const index = attempts.findIndex(item => item.status === 201);
        owner = [medico, medico2][index];
        const username = ['medico', 'medico2'][index];
        other = [medico2, medico][index];
        id = attempts[index].body.id;
        assert.equal(attempts[index].body.attendanceId, old.attendance.id);
        assert.equal(attempts[index].headers.location, root + '/' + id);
        await start(old.attendance.id, owner).expect(200).expect({ id, attendanceId: old.attendance.id });
        await start(old.attendance.id, other).expect(409);
        const all = await events(id);
        assert.equal(all.length, 1);
        const [entry] = all;
        assert.equal(entry.attendance_id, old.attendance.id);
        assert.equal(entry.actor_id, users[username].id);
        assert.equal(entry.previous_status, 'aguardando_consulta');
        assert.equal(entry.next_status, 'em_consulta');

        const { body: record } = await details(id, owner).expect(200).expect('Cache-Control', 'no-store');
        assert.equal(record.professional.id, entry.actor_id);
        assert.equal(record.professional.name, users[username].full_name);
        assert.equal(record.professional.registration, username === 'medico' ? '1234' : null);
        assert.equal(record.attendance.status, 'em_consulta');
        assert.equal(record.version, 0);
        assert.ok(Date.parse(record.startedAt) >= Date.parse(oldTriage.finalizedAt));
        assert.equal(record.updatedAt, record.startedAt);
        assert.ok(entry.occurred_at >= new Date(record.startedAt));
        assert.deepEqual(Object.values(record.clinical).filter(value => value !== null), []);
        assert.deepEqual(record.triage.clinical, oldTriage.clinical);
        assert.equal(record.triage.professionalName, users.enfermagem.full_name);
        for (const field of ['startedAt', 'finalizedBy', 'finalizedAt', 'riskClassifiedBy', 'riskClassifiedAt']) {
            assert.equal(record.triage[field], oldTriage[field]);
        }
        assert.equal(record.triage.startedBy, users.enfermagem.id);
        assert.equal('email' in record.professional, false);
        assert.deepEqual(Object.keys(record.attendance.patient).sort(), ['birthDate', 'fullName', 'recordNumber', 'socialName']);
        await details(id, other).expect(404);
        await update(id, { version: 0, reason: 'Sem acesso' }, other).expect(404);
        for (const [headers, expected] of [[owner, id], [other, null]]) {
            const { body } = await queue('?status=em_consulta', headers).expect(200);
            assert.equal(body.items[0].ownConsultationId, expected);
            assert.equal(body.items[0].professionalName, record.professional.name);
        }
        await get('/api/attendances/' + old.attendance.id, recepcao).expect(200)
            .expect(r => {
                assert.equal(r.body.status, 'em_consulta');
                assert.equal('clinical' in r.body, false);
            });
        assert.equal(await overview(), inProgress);
        const { body: recent } = await get('/api/triages/history', enfermagem).expect(200);
        assert.ok(recent.items.find(item => item.id === oldTriage.id));
        const { body: nursing } = await get('/api/triages/' + oldTriage.id + '/clinical', enfermagem).expect(200);
        assert.equal(nursing.attendance.status, 'em_consulta');
        assert.deepEqual({ ...nursing, attendance: oldTriage.attendance }, oldTriage);
        await patch('/api/triages/' + oldTriage.id, { version: oldTriage.version, chiefComplaint: 'Triagem imutável' }, enfermagem)
            .expect(409);
    });

    await t.test('salvamento parcial, nulidade, retomada, versões e auditoria sem valores clínicos', async () => {
        for (const body of [{ version: '0' }, { version: -1 }, { version: 0, reason: true }, { version: 0, reason: '  ' },
            { version: 0, reason: 'a'.repeat(2001) }, { version: 0, reason: 'A\u0000B' }, { version: 0, followUpDate: '2025-02-29' },
            { version: 0, icd10Code: '0000' }, { version: 0, temperature: 37 }, { version: 0, startedBy: randomUUID() }]) {
            await update(id, body, owner).expect(Object.hasOwn(body, 'temperature') || Object.hasOwn(body, 'startedBy') ? 400 : 422);
        }
        const { body: first } = await update(id, { version: 0, reason: ' Anamnese sintética \r\n Linha 2 ',
            allergies: 'Ausência relatada', requestedExams: 'Solicitação sintética', followUpDate: '2028-02-29', icd10Code: 'z00.0' }, owner).expect(200);
        assert.equal(first.version, 1);
        assert.equal(first.clinical.reason, 'Anamnese sintética \n Linha 2');
        assert.equal(first.clinical.followUpDate, '2028-02-29');
        assert.equal(first.clinical.icd10Code, 'Z00.0');
        const { body: second } = await update(id, { version: 1, allergies: null, management: 'Conduta sintética' }, owner).expect(200);
        assert.equal(second.version, 2);
        assert.equal(second.clinical.reason, first.clinical.reason);
        assert.equal(second.clinical.allergies, null);
        assert.equal(second.clinical.requestedExams, first.clinical.requestedExams);
        await update(id, { version: 1, management: 'Versão conflitante' }, owner).expect(409)
            .expect(r => assert.equal(r.body.error.code, 'CONSULTATION_VERSION_CONFLICT'));
        await update(id, { version: 2, management: 'Conduta sintética' }, owner).expect(200).expect(second);
        const username = owner === medico ? 'medico' : 'medico2';
        await details(id, await login(username)).expect(200).expect(second);
        const all = await events(id);
        assert.equal(all.length, 3);
        assert.deepEqual(all[2].changed_fields, ['allergies', 'management']);
        assert.equal(all[2].previous_status, null);
        assert.equal(all[2].next_status, null);
        assert.doesNotMatch(JSON.stringify(all), /Anamnese|Conduta|Z00|Solicitação/);
    });

    await t.test('privilégios mínimos, vínculo obrigatório, reversão protegida e rollback de auditoria', async () => {
        const waiting = await arrive('Pessoa rollback');
        await complete(waiting.attendance.id);
        await assert.rejects(sequelize.query(`UPDATE ${schema}.attendances SET status = 'em_consulta' WHERE id = $id`,
            { bind: { id: waiting.attendance.id } }), sqlError('23514'));
        await assert.rejects(sequelize.query(`INSERT INTO ${schema}.consultations (attendance_id, started_by) VALUES ($id, $actor)`,
            { bind: { id: waiting.attendance.id, actor: users.medico.id } }), sqlError('23514'));
        for (const sql of [
            `DELETE FROM ${schema}.consultations`, `TRUNCATE ${schema}.consultations CASCADE`,
            `UPDATE ${schema}.consultations SET version = 0`, `UPDATE ${schema}.consultations SET started_by = NULL`,
            `SELECT created_at FROM ${schema}.consultations`, `SELECT * FROM ${schema}.consultation_events`,
            `UPDATE ${schema}.consultation_events SET changed_fields = '{}'`, `DELETE FROM ${schema}.consultation_events`,
        ]) await assert.rejects(sequelize.query(sql), sqlError('42501'));
        await assert.rejects(ninth.down({ context: qi }, schema), sqlError('23514'));
        await db.query(`ALTER TABLE ${schema}.consultation_events ADD CONSTRAINT reject_test CHECK (false) NOT VALID`);
        try {
            await start(waiting.attendance.id).expect(500);
            await update(id, { version: 2, management: 'Não deve persistir' }, owner).expect(500);
            const [row] = await select(`SELECT status, (SELECT count(*)::int FROM ${schema}.consultations WHERE attendance_id = a.id) AS records
                FROM ${schema}.attendances a WHERE id = $id`, { id: waiting.attendance.id });
            assert.deepEqual(row, { status: 'aguardando_consulta', records: 0 });
            const { body } = await details(id, owner).expect(200);
            assert.equal(body.version, 2);
            assert.equal(body.clinical.management, 'Conduta sintética');
        } finally {
            await db.query(`ALTER TABLE ${schema}.consultation_events DROP CONSTRAINT reject_test`);
        }
    });

    async function waitForLock(table) {
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
            const [row] = await sequelize.query(`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
                AND usename = current_user AND wait_event_type = 'Lock' AND query LIKE $pattern) AS waiting`,
                { bind: { pattern: '%FROM "' + schema + '"."' + table + '"%FOR UPDATE%' }, type: QueryTypes.SELECT });
            if (row.waiting) return;
            await delay(15);
        }
        assert.fail('Bloqueio não observado em ' + table);
    }

    await t.test('revogação antes da trava de sessão e expiração durante a espera pelo atendimento', async () => {
        const username = owner === medico ? 'medico' : 'medico2';
        const revoked = await login(username);
        const t1 = await db.transaction();
        let save;
        try {
            await db.query(`SELECT id FROM ${schema}.users WHERE id = $id FOR UPDATE`,
                { bind: { id: users[username].id }, transaction: t1 });
            save = update(id, { version: 2, management: 'Sessão revogada' }, revoked).then(response => response.status);
            await waitForLock('users');
            await sessions.revoke(revoked.Cookie.split('=')[1]);
        } finally {
            await t1.rollback();
        }
        assert.equal(await save, 401);
        const waiting = await arrive('Pessoa sessão expirada');
        await complete(waiting.attendance.id);
        const t2 = await db.transaction();
        let starting;
        try {
            await db.query(`SELECT id FROM ${schema}.attendances WHERE id = $id FOR UPDATE`,
                { bind: { id: waiting.attendance.id }, transaction: t2 });
            starting = start(waiting.attendance.id, await login('medico')).then(response => response.status);
            await waitForLock('attendances');
            now += 24 * 60 * 60 * 1000;
        } finally {
            await t2.rollback();
        }
        assert.equal(await starting, 401);
        const [attendance] = await select(`SELECT status FROM ${schema}.attendances WHERE id = $id`, { id: waiting.attendance.id });
        assert.equal(attendance.status, 'aguardando_consulta');
        assert.equal((await events(id)).length, 3);
    });
}
