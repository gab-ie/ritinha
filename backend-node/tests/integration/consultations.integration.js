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
const finalizationMigration = '20261210020000-finalize-consultations.js';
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
            assert.equal(files.indexOf(finalizationMigration), 9);
            for (const file of files.slice(0, 8)) await require(join(directory, file)).up({ context }, schema);
            await withApplicationDatabase('test', ({ sequelize }) =>
                verify(t, schema, db, sequelize, require(join(directory, migration)), require(join(directory, finalizationMigration))));
        } finally {
            await db.query('DROP SCHEMA ' + schema + ' CASCADE');
        }
    });
});

async function verify(t, schema, db, sequelize, ninth, tenth) {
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
    const finish = (id, version, headers = medico) => post(root + '/' + id + '/finalize', { version }, headers);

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

    const legacy = await arrive('Pessoa com consulta da Entrega 6.1');
    await complete(legacy.attendance.id);
    const legacyId = await sequelize.transaction(async transaction => {
        const bind = { attendance: legacy.attendance.id, actor: users.medico2.id };
        const [created] = await sequelize.query(`INSERT INTO ${schema}.consultations (attendance_id, started_by)
            VALUES ($attendance, $actor) RETURNING id`, { bind, transaction, type: QueryTypes.SELECT });
        await sequelize.query(`UPDATE ${schema}.attendances SET status = 'em_consulta' WHERE id = $attendance`, { bind, transaction });
        await sequelize.query(`UPDATE ${schema}.consultations SET reason = 'Motivo legado', management = 'Conduta legada',
            requested_exams = 'Exame legado', icd10_code = 'Z00.0' WHERE id = $id`, { bind: { id: created.id }, transaction });
        return created.id;
    });
    await t.test('décima migration é reversível antes do uso e preserva consulta, CID e exames legados', async () => {
        await tenth.up({ context: qi }, schema);
        await tenth.down({ context: qi }, schema);
        await tenth.up({ context: qi }, schema);
        const { body } = await details(legacyId, medico2).expect(200);
        assert.equal(body.clinical.icd10Code, 'Z00.0');
        assert.equal(body.clinical.requestedExams, 'Exame legado');
        assert.equal(body.documents.examRequest.createdAt, null);
        assert.equal(body.finalizedAt, null);
        const { body: closed } = await finish(legacyId, body.version, medico2).expect(200);
        assert.equal(closed.clinical.icd10Code, body.clinical.icd10Code);
        assert.equal(closed.documents.examRequest.createdAt, null);
        await assert.rejects(tenth.down({ context: qi }, schema), sqlError('23514'));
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


    await t.test('valida períodos, documentos opcionais e datas brasileiras sem alterar valores prévios', async () => {
        const waiting = await arrive('Pessoa da finalização %_', 'Nome social conclusão');
        const original = await complete(waiting.attendance.id);
        const { body: created } = await start(waiting.attendance.id).expect(201);
        const recordId = created.id;
        await finish(recordId, 0).expect(422).expect(r => assert.equal(r.body.error.code, 'CONSULTATION_FINALIZATION_INCOMPLETE'));
        await update(recordId, { version: 0, certificateFrom: '2028-02-29' }).expect(422);
        await update(recordId, { version: 0, certificateFrom: '2028-02-29', certificateTo: '2028-02-28' }).expect(422);
        await update(recordId, { version: 0, certificateFrom: '2029-02-29', certificateTo: '2029-03-01' }).expect(422);
        await update(recordId, { version: 0, finalizedAt: '2028-02-29' }).expect(400);
        await post(root + '/' + recordId + '/finalize', { version: 0, reason: 'Campo indevido' }, medico).expect(400);
        const { body: draft } = await update(recordId, { version: 0, reason: ' Relato sintético com acentuação\nSegunda linha ',
            management: 'Conduta sintética', requestedExams: 'Exames sintéticos', certificateFrom: '2028-02-29',
            certificateTo: '2028-03-01', followUpDate: '2028-03-02' }).expect(200);
        assert.equal(draft.clinical.reason, 'Relato sintético com acentuação\nSegunda linha');
        assert.equal(draft.clinical.certificateFrom, '2028-02-29');
        assert.equal(draft.clinical.icd10Code, null);
        for (const document of Object.values(draft.documents)) {
            assert.equal(document.authorId, users.medico.id);
            assert.ok(Date.parse(document.createdAt) >= Date.parse(draft.startedAt));
        }
        const { body: saved } = await update(recordId, { version: 1, requestedExams: 'Exames sintéticos revisados' }).expect(200);
        assert.deepEqual(saved.documents, draft.documents);

        for (const headers of [recepcao, enfermagem, admin]) {
            await get(root + '/history', headers).expect(403);
            await get(root + '/overview', headers).expect(403);
            await finish(recordId, 2, headers).expect(403);
        }
        await finish(recordId, 2, medico2).expect(404);
        await finish(recordId, 2).unset('X-CSRF-Token').expect(403);
        const overview = async () => (await get('/api/attendances/overview', recepcao).expect(200)).body.counts;
        const before = await overview();
        const parallel = await login('medico');
        const responses = await Promise.all([finish(recordId, 2), finish(recordId, 2, parallel)]);
        assert.deepEqual(responses.map(response => response.status), [200, 200]);
        const closed = responses[0].body;
        assert.deepEqual(responses[1].body, closed);
        assert.equal(closed.finalizedBy, users.medico.id);
        assert.equal(closed.version, 3);
        assert.equal(closed.attendance.status, 'finalizado');
        assert.deepEqual(closed.documents, saved.documents);
        await finish(recordId, 0).expect(409);
        await update(recordId, { version: 3, reason: null }).expect(409);
        await details(recordId, medico2).expect(404);
        await details(recordId, parallel).expect(200).expect(closed);
        const [attendance] = await select(`SELECT finalized_at FROM ${schema}.attendances WHERE id = $id`, { id: waiting.attendance.id });
        assert.equal(attendance.finalized_at.toISOString(), closed.finalizedAt);
        const log = (await events(recordId)).filter(event => event.operation === 'consultation_finalized');
        assert.equal(log.length, 1);
        assert.equal(log[0].actor_id, users.medico.id);
        assert.deepEqual(log[0].changed_fields, ['finalized_by', 'finalized_at']);
        assert.equal(log[0].previous_status, 'em_consulta');
        assert.equal(log[0].next_status, 'finalizado');
        assert.ok(log[0].occurred_at >= new Date(closed.finalizedAt));
        await assert.rejects(sequelize.query(`UPDATE ${schema}.consultations SET certificate_to = NULL WHERE id = $id`,
            { bind: { id: recordId } }), sqlError('23514'));
        await assert.rejects(sequelize.query(`UPDATE ${schema}.attendances SET status = 'em_consulta' WHERE id = $id`,
            { bind: { id: waiting.attendance.id } }), sqlError('23514'));

        assert.equal((await queue('?q=Nome%20social%20conclus%C3%A3o').expect(200)).body.total, 0);
        const after = await overview();
        assert.equal(after.inProgress, before.inProgress - 1);
        assert.equal(after.finalized, before.finalized + 1);
        await get('/api/attendances/' + waiting.attendance.id, recepcao).expect(200).expect(r => assert.equal(r.body.status, 'finalizado'));
        const { body: nurseHistory } = await get('/api/triages/history?q=Nome%20social%20conclus%C3%A3o', enfermagem).expect(200);
        assert.equal(nurseHistory.items[0].id, original.id);
        const { body: triageRecord } = await get('/api/triages/' + original.id + '/clinical', enfermagem).expect(200);
        assert.deepEqual(triageRecord.clinical, original.clinical);
        assert.equal(triageRecord.finalizedBy, original.finalizedBy);
        await post('/api/attendances', { patientId: waiting.patient.id }, recepcao).expect(201);

        const { body: dashboard } = await get(root + '/overview').expect(200);
        assert.equal(dashboard.recentCompletions[0].id, recordId);
        assert.ok(dashboard.completedToday >= 1);
        const { body: others } = await get(root + '/overview', medico2).expect(200);
        assert.equal(others.completedToday, dashboard.completedToday);
        assert.ok(!others.recentCompletions.some(item => item.id === recordId));

        const day = dashboard.operationalDate;
        const [bounds] = await select(`SELECT (($day::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo') AS next,
            ($day::date::timestamp AT TIME ZONE 'America/Sao_Paulo') AS start`, { day });
        const { medicalOverview } = require('../../src/services/consultation-reads');
        const viewAt = time => medicalOverview(sequelize, schema, users.medico.id, 'false', undefined, time);
        assert.equal((await viewAt(bounds.start)).completedToday, dashboard.completedToday);
        assert.equal((await viewAt(bounds.next)).completedToday, 0);

        for (const q of ['Nome social', '%_', waiting.patient.recordNumber]) {
            const { body } = await get(root + '/history?' + new URLSearchParams({ q, from: day, to: day, limit: '1' })).expect(200);
            assert.equal(body.items[0].id, recordId);
            assert.equal(body.items[0].status, 'finalizado');
            assert.ok(!('clinical' in body.items[0]) && !('documents' in body.items[0]));
        }
        const { body: paged } = await get(root + '/history?q=Nome%20social%20conclus&page=2&limit=1').expect(200);
        assert.deepEqual(paged.items, []);
        const { body: denied } = await get(root + '/history?q=Nome%20social%20conclus', medico2).expect(200);
        assert.equal(denied.total, 0);
        const { body: excluded } = await get(root + '/history?to=2000-01-01').expect(200);
        assert.equal(excluded.total, 0);
        for (const params of ['?from=2029-02-29', '?from=2028-03-01&to=2028-02-29']) await get(root + '/history' + params).expect(422);
        await get(root + '/history?limit=51').expect(400);
    });

    await t.test('finalização disputa versão com salvamento e reverte integralmente quando a auditoria falha', async () => {
        const waiting = await arrive('Pessoa encerramento e gravação concorrentes');
        await complete(waiting.attendance.id);
        const { body: created } = await start(waiting.attendance.id).expect(201);
        const recordId = created.id;
        await update(recordId, { version: 0, reason: 'Motivo sintético', management: 'Conduta sintética',
            certificateFrom: '2028-02-29', certificateTo: '2028-03-01' }).expect(200);
        await update(recordId, { version: 1, certificateFrom: null, certificateTo: null }).expect(200)
            .expect(r => assert.equal(r.body.documents.demonstrationCertificate, null));
        for (const [sql, state] of [
            [`UPDATE ${schema}.attendances SET status = 'finalizado' WHERE id = $id`, '23514'],
            [`UPDATE ${schema}.attendances SET finalized_at = statement_timestamp() WHERE id = $id`, '42501'],
        ]) await assert.rejects(sequelize.query(sql, { bind: { id: waiting.attendance.id } }), sqlError(state));
        await assert.rejects(sequelize.query(`UPDATE ${schema}.consultations SET finalized_by = $actor WHERE id = $id`,
            { bind: { actor: users.medico.id, id: recordId } }), sqlError('23514'));
        await assert.rejects(sequelize.query(`UPDATE ${schema}.consultations SET finalized_by = $actor, reason = 'Alteração direta' WHERE id = $id`,
            { bind: { actor: users.medico.id, id: recordId } }), error =>
            sqlError('23514')(error) && error.original.message.includes('Salve os dados'));
        await db.query(`ALTER TABLE ${schema}.consultation_events ADD CONSTRAINT reject_close
            CHECK (operation <> 'consultation_finalized') NOT VALID`);
        try {
            await finish(recordId, 2).expect(500);
            const { body } = await details(recordId).expect(200);
            assert.equal(body.finalizedAt, null);
            assert.equal(body.attendance.status, 'em_consulta');
            assert.equal(body.version, 2);
        } finally {
            await db.query(`ALTER TABLE ${schema}.consultation_events DROP CONSTRAINT reject_close`);
        }

        const revoked = await login('medico');
        await sessions.revoke(revoked.Cookie.split('=')[1]);
        await finish(recordId, 2, revoked).expect(401);
        const parallel = await login('medico');
        const [write, finalize] = await Promise.all([
            update(recordId, { version: 2, management: 'Conduta revisada em paralelo' }, parallel), finish(recordId, 2)
        ]);
        assert.deepEqual([write.status, finalize.status].sort(), [200, 409]);
        if (write.status === 200) await finish(recordId, 3).expect(200);
        const { body } = await details(recordId).expect(200);
        assert.equal(body.clinical.management, write.status === 200 ? 'Conduta revisada em paralelo' : 'Conduta sintética');
        assert.ok(body.finalizedAt);
        const { body: firstPage } = await get(root + '/history?limit=1').expect(200);
        const { body: secondPage } = await get(root + '/history?limit=1&page=2').expect(200);
        assert.equal(firstPage.items[0].id, recordId);
        assert.notEqual(secondPage.items[0].id, recordId);
        assert.ok(firstPage.items[0].finalizedAt >= secondPage.items[0].finalizedAt);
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

    await t.test('finalização revalida o perfil depois de aguardar a conta do responsável', async () => {
        const account = await User.create({ username: 'medicoaux', email: 'medicoaux@example.invalid',
            full_name: 'Pessoa médica sintética auxiliar', role: 'medico', is_active: true, password_hash });
        const headers = await login('medicoaux');
        const waiting = await arrive('Pessoa alteração de perfil');
        await complete(waiting.attendance.id);
        const { body: created } = await start(waiting.attendance.id, headers).expect(201);
        await update(created.id, { version: 0, reason: 'Motivo sintético', management: 'Conduta sintética' }, headers).expect(200);
        const lock = await db.transaction();
        let outcome;
        try {
            await db.query(`SELECT id FROM ${schema}.users WHERE id = $id FOR UPDATE`, { bind: { id: account.id }, transaction: lock });
            outcome = finish(created.id, 1, headers).then(response => response.status);
            await waitForLock('users');
            await db.query(`UPDATE ${schema}.users SET role = 'recepcao' WHERE id = $id`, { bind: { id: account.id }, transaction: lock });
            await lock.commit();
        } finally {
            if (!lock.finished) await lock.rollback();
        }
        assert.equal(await outcome, 403);
        const [row] = await select(`SELECT finalized_at, version FROM ${schema}.consultations WHERE id = $id`, { id: created.id });
        assert.deepEqual(row, { finalized_at: null, version: 1 });
    });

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
