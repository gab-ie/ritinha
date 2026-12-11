const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const request = require('supertest');
const { QueryTypes } = require('sequelize');
const { withMigrationDatabase, describeMigrationError } = require('../../src/database/migrations');
const { withApplicationDatabase } = require('../../src/database/sequelize');
const { readAuthConfig } = require('../../src/config/auth');
const { createApp } = require('../../src/app');
const { createAuthRouter } = require('../../src/http/auth');
const { createPatientsRouter } = require('../../src/http/patients');
const { definePatient } = require('../../src/models/patient');
const { defineUser } = require('../../src/models/user');
const { createSessions } = require('../../src/services/sessions');
const { hashPassword } = require('../../src/services/passwords');

const migrationName = '20261208020000-create-patients.js';
const migration = require('../../migrations/' + migrationName);
const initial = [
    '20261206000000-create-users', '20261206010000-create-auth-sessions',
    '20261208000000-add-user-management', '20261208010000-add-user-access-management'
].map(name => require('../../migrations/' + name));

// Vetores sintéticos locais, usados apenas para verificar o formato e os dígitos.
const cpf = '01234567890';
const cns = '700000000000005';
const dnv = '30-90000001-7';
const draft = (extra) => ({
    fullName: 'Pessoa Sintética', birthDate: '2004-02-29', documentAbsenceReason: 'nao_apresentado', ...extra
});

async function verifyApi(t, schema, db, app) {
    assert.equal(app.getDatabaseName(), 'rita_test');
    const User = defineUser(app).schema(schema);
    const Patient = definePatient(app).schema(schema);
    const config = readAuthConfig({}, 3000);
    const sessions = createSessions(app, config, { schema });
    const context = { config, getAuthContext: async () => ({ User, Patient, sessions }) };
    const api = request(createApp(createAuthRouter(context), null, createPatientsRouter(context)));
    const password = 'Senha sintética ' + randomUUID();
    const hash = await hashPassword(password);
    const accounts = {};
    for (const username of ['recepcao', 'recepcao2', 'enfermagem', 'medico', 'admin']) {
        accounts[username] = await User.create({ full_name: 'Operador sintético', role: username.replace('2', ''),
            email: username + '@example.invalid', username, is_active: true, password_hash: hash });
    }
    const login = username => api.post('/api/auth/login').set('Origin', config.origin)
        .send({ identifier: username, password }).expect(200);
    const first = await login('recepcao');
    const second = await login('recepcao2');
    function send(method, path, auth = first, payload) {
        const req = api[method]('/api/patients' + path);
        if (auth) req.set('Cookie', auth.headers['set-cookie'][0].split(';')[0]);
        if (payload) {
            req.set('Origin', config.origin).send(payload);
            if (auth) req.set('X-CSRF-Token', auth.body.csrfToken);
        }
        return req;
    }
    const create = data => send('post', '', first, data);
    const events = schema + '.patient_registration_events';
    const readEvents = () => db.query('SELECT actor_id, patient_id, occurred_at, operation, changed_fields FROM ' + events,
        { type: QueryTypes.SELECT });
    let patient;

    await t.test('somente a recepção consulta e grava o cadastro completo, com sessão e CSRF', async () => {
        await send('get', '', null).expect(401);
        for (const role of ['enfermagem', 'medico', 'admin']) {
            const auth = await login(role);
            await send('get', '', auth).expect(403);
            await send('get', '/' + randomUUID(), auth).expect(403);
            await send('post', '', auth, draft()).expect(403);
            await send('patch', '/' + randomUUID(), auth, { fullName: 'Nome sintético' }).expect(403);
        }
        await create(draft()).unset('X-CSRF-Token').expect(403);
        await create(draft()).set('Origin', 'https://example.invalid').expect(403);
        await send('get', '/invalid').expect(400);
        await send('get', '/' + randomUUID()).expect(404);
        assert.deepEqual(await readEvents(), []);
    });

    await t.test('rejeita datas, documentos, justificativas e campos controlados inválidos', async () => {
        for (const birthDate of ['2001-02-29', '2004-04-31', '2999-01-01', '0000-01-01', '29/02/2004']) {
            await create(draft({ birthDate })).expect(422);
        }
        for (const invalid of [{ cpf: '000.000.000-00' }, { cpf: '01234567891' }, { cpf: 1234567890 },
            { cns: '700000000000006' }, { dnv: '3090000018' }, { dnv: '30-90000001-8' },
            { fullName: ' ' }, { documentAbsenceReason: null }, { documentAbsenceReason: 'texto livre' },
            { cpf }, { state: 'XX' }, { postalCode: '123' }, { sex: 'inválido' }]) {
            await create(draft(invalid)).expect(422);
        }
        for (const key of ['id', 'recordNumber', 'actorId', 'createdAt', 'status', 'attendanceId']) {
            await create(draft({ [key]: 'sintético' })).expect(400);
        }
    });

    await t.test('normaliza CPF, CNS e DNV, preserva zeros e persiste o cadastro com prontuário próprio', async () => {
        const res = await create(draft({ cpf: ' 012.345.678-90 ', cns: '700 0000 0000 0005', dnv,
            documentAbsenceReason: null, socialName: 'Pessoa Social', parentName: 'Filiação Sintética',
            phone: '(11) 2000-0000', email: 'contato@example.invalid', postalCode: '01234-567', city: 'Cidade', state: 'SP' })).expect(201);
        patient = res.body;
        assert.equal(res.headers.location, '/api/patients/' + patient.id);
        assert.equal(res.headers['cache-control'], 'no-store');
        assert.equal(patient.cpf, cpf);
        assert.equal(patient.cns, cns);
        assert.equal(patient.dnv, '30900000017');
        assert.equal(patient.phone, '1120000000');
        assert.equal(patient.postalCode, '01234567');
        assert.match(patient.recordNumber, /^[1-9]\d*$/);
        assert.match(patient.id, /^[0-9a-f-]{36}$/);
        await send('get', '/' + patient.id).expect(200, patient);
        await send('delete', '/' + patient.id).expect(404);
        await create(draft({ cpf, documentAbsenceReason: null })).expect(409).expect(({ body }) => assert.equal(body.error.code, 'CPF_IN_USE'));
        await create(draft({ cns })).expect(409).expect(({ body }) => assert.equal(body.error.code, 'CNS_IN_USE'));
    });

    await t.test('cadastro local e atualização mantêm a identificação coerente e auditam somente campos', async () => {
        const created = await create(draft({ fullName: 'Sem documento', sex: null })).expect(201);
        assert.equal(created.body.cpf, null);
        assert.equal(created.body.cns, null);
        assert.equal(created.body.documentAbsenceReason, 'nao_apresentado');
        const patch = data => send('patch', '/' + patient.id, first, data);
        await patch({ recordNumber: '45' }).expect(400);
        await patch({ cpf: null }).expect(422);
        const res = await patch({ cpf: null, documentAbsenceReason: 'impossibilitado_informar', phone: null }).expect(200);
        assert.equal(res.body.recordNumber, patient.recordNumber);
        assert.equal(res.body.cpf, null);
        assert.equal(res.body.documentAbsenceReason, 'impossibilitado_informar');
        await patch({ cpf, documentAbsenceReason: null }).expect(200);
        await patch({ fullName: patient.fullName }).expect(200);
        const audit = (await readEvents()).filter(event => event.patient_id === patient.id);
        assert.equal(audit.length, 3);
        assert.ok(audit.every(event => event.actor_id === accounts.recepcao.id && event.occurred_at instanceof Date));
        assert.deepEqual(audit.filter(event => event.operation === 'patient_updated').map(event => event.changed_fields), [
            ['phone', 'cpf', 'documentAbsenceReason'], ['cpf', 'documentAbsenceReason']
        ]);
        assert.ok(!JSON.stringify(audit).includes(cpf));
    });

    await t.test('normalização preserva nomes legítimos, distingue campos ausentes e trata telefone, e-mail e UF', async () => {
        const response = await create(draft({
            fullName: '  Érica d’Ávila-Sá  ', socialName: '\u00a0 ', parentName: '  Maria de Sá ',
            phone: ' (11) 90000-0000 ', email: '  Contato.Teste+rita@Example.INVALID  ', state: ' sp ',
            street: '  Rua São João  ', addressNumber: '  0-A ', district: ' ', sex: ' ',
            postalCode: ' 01234-567 '
        })).expect(201);
        const stored = response.body;
        assert.equal(stored.fullName, 'Érica d’Ávila-Sá');
        assert.equal(stored.parentName, 'Maria de Sá');
        assert.equal(stored.street, 'Rua São João');
        assert.equal(stored.addressNumber, '0-A');
        assert.equal(stored.phone, '11900000000');
        assert.equal(stored.email, 'Contato.Teste+rita@example.invalid');
        assert.equal(stored.state, 'SP');
        for (const field of ['socialName', 'district', 'sex']) assert.equal(stored[field], null);
        const patch = data => send('patch', '/' + stored.id, first, data);
        const edited = (await patch({ phone: null, parentName: '   ', state: '' }).expect(200)).body;
        assert.equal(edited.phone, null);
        assert.equal(edited.parentName, null);
        assert.equal(edited.state, null);
        assert.equal(edited.email, stored.email);
        assert.equal(edited.postalCode, stored.postalCode);
        assert.equal(edited.documentAbsenceReason, stored.documentAbsenceReason);
        await patch({ documentAbsenceReason: '' }).expect(422);
        await patch({ fullName: null }).expect(422);
        await patch({ birthDate: null }).expect(422);
        const maxLength = 'Á'.repeat(159) + '𐐷';
        await patch({ fullName: maxLength }).expect(200).expect(({ body }) => assert.equal(body.fullName, maxLength));
        await patch({ fullName: maxLength + 'a' }).expect(422);
    });

    await t.test('não transforma entradas inválidas em documentos ou contatos válidos', async () => {
        for (const input of [
            { fullName: '\tNome sintético' }, { fullName: ' \u00a0 ' }, { fullName: 'Nome\nSobrenome' },
            { street: 'Rua\u2028Teste' }, { district: [] }, { city: 'A'.repeat(101) },
            { phone: '+55 (11) 90000-0000' }, { phone: '1190000000' },
            { phone: '0000-0000' }, { phone: '11))90000--0000(' }, { phone: 11900000000 },
            { email: 'nome..sobrenome@example.invalid' }, { email: 'nome@-dominio.invalid' }, { email: 'nome@x..invalid' },
            { postalCode: '01_234567' }, { cpf: '012.345.678-90a' }, { cns: '\t700000000000005' },
            { dnv: '30-90000001-7\n' }, { state: ['SP'] }
        ]) await create(draft(input)).expect(422);
        assert.equal((await send('get', '').query({ q: '012..345.678-90' }).expect(200)).body.total, 0);
    });

    await t.test('busca literal, por identificador exato e nascimento com paginação e projeção mínima', async () => {
        const near = await create(draft({ birthDate: '2000-01-01' })).expect(201);
        const list = query => send('get', '').query(query).expect(200);
        for (const q of ['Pessoa Social', '012.345.678-90', '700 0000 0000 0005', patient.recordNumber]) {
            const res = await list({ q });
            assert.equal(res.body.total, 1);
            const row = res.body.items[0];
            assert.equal(row.id, patient.id);
            assert.deepEqual(Object.keys(row).sort(), ['id', 'recordNumber', 'fullName', 'socialName', 'birthDate', 'cpfLastFour', 'cnsLastFour'].sort());
            assert.equal(row.cpfLastFour, '7890');
            assert.equal(row.cnsLastFour, '0005');
            assert.ok(!res.text.includes(cpf) && !res.text.includes(cns) && !res.text.includes('contato@example.invalid'));
        }
        const one = await list({ q: 'Pessoa Sintética', limit: 1 });
        const two = await list({ q: 'Pessoa Sintética', limit: 1, page: 2 });
        assert.equal(one.body.total, 2);
        assert.deepEqual([one.body.items[0].id, two.body.items[0].id], [patient.id, near.body.id].sort());
        assert.equal((await list({ q: 'Pessoa Sintética', birthDate: '2000-01-01' })).body.items[0].id, near.body.id);
        assert.equal((await list({ q: '%_\\' })).body.total, 0);
        await send('get', '').query({ limit: 51 }).expect(400);
        await send('get', '').query({ role: 'admin' }).expect(400);
    });

    await t.test('dois responsáveis concorrentes não podem gravar o mesmo CPF ou CNS', async () => {
        const scenarios = [
            [draft({ cpf: '00123456797', documentAbsenceReason: null }), draft({ cpf: '001.234.567-97', documentAbsenceReason: null })],
            [draft({ cns: '800000000000001' }), draft({ cns: '800 0000 0000 0001' })]
        ];
        for (const [a, b] of scenarios) {
            const [one, two] = await Promise.all([create(a), send('post', '', second, b)]);
            assert.deepEqual([one.status, two.status].sort(), [201, 409]);
        }
    });

    await t.test('falha na auditoria desfaz cadastro e edição', async (sub) => {
        const log = sub.mock.method(console, 'error', () => {});
        const before = await readEvents();
        await db.query('ALTER TABLE ' + events + ' ADD CONSTRAINT forced_audit_failure CHECK (false) NOT VALID');
        try {
            await create(draft({ fullName: 'Cadastro revertido' })).expect(500);
            await send('patch', '/' + patient.id, first, { fullName: 'Edição revertida' }).expect(500);
            assert.equal((await send('get', '').query({ q: 'Cadastro revertido' }).expect(200)).body.total, 0);
            assert.equal((await send('get', '/' + patient.id).expect(200)).body.fullName, patient.fullName);
            assert.deepEqual(await readEvents(), before);
            assert.equal(log.mock.callCount(), 2);
        } finally {
            await db.query('ALTER TABLE ' + events + ' DROP CONSTRAINT forced_audit_failure');
        }
    });

    await t.test('a gravação revalida o perfil depois de esperar pelo bloqueio do responsável', async () => {
        let pending;
        try {
            await db.transaction(async transaction => {
                await db.query('UPDATE ' + schema + ".users SET role = 'medico' WHERE id = $id",
                    { bind: { id: accounts.recepcao.id }, transaction });
                pending = create(draft({ fullName: 'Acesso retirado' })).then(response => response);
                for (let i = 0; i < 100; i++) {
                    const rows = await app.query(
                        "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND usename = current_user AND wait_event_type = 'Lock' AND query LIKE $sql",
                        { bind: { sql: '%FROM "' + schema + '"."users"%FOR UPDATE%' }, type: QueryTypes.SELECT });
                    if (rows.length) return;
                    await delay(20);
                }
                assert.fail('A requisição não chegou ao bloqueio do responsável.');
            });
            assert.equal((await pending).status, 403);
            const [count] = await db.query('SELECT COUNT(*)::int AS total FROM ' + schema + '.patients WHERE full_name = $name',
                { bind: { name: 'Acesso retirado' }, type: QueryTypes.SELECT });
            assert.equal(count.total, 0);
        } finally {
            await pending;
        }
    });
}

test('pacientes usam revisão Umzug e esquema descartável exclusivo de rita_test', async (t) => {
    await withMigrationDatabase('test', async ({ sequelize: db, target, run }) => {
        assert.equal(target.database, 'rita_test');
        const context = db.getQueryInterface();
        const schema = 'rita_patients_' + randomUUID().replaceAll('-', '');
        const tableName = schema + '_history';
        const options = { tableName, migrations: [{
            name: migrationName, up: args => migration.up(args, schema), down: args => migration.down(args, schema)
        }] };
        await db.query('CREATE SCHEMA ' + schema);
        const applied = [];
        let ready = false;
        try {
            await db.query('GRANT USAGE ON SCHEMA ' + schema + ' TO ' + context.quoteIdentifier(target.applicationUser));
            for (const step of initial) {
                await step.up({ context }, schema);
                applied.push(step);
            }
            assert.deepEqual(await run('up', options), [migrationName]);
            ready = true;
            await withApplicationDatabase('test', async ({ sequelize: app }) => {
                await t.test('privilégios proíbem apagar pacientes, alterar autoria ou controlar identificadores', async () => {
                    const patients = schema + '.patients';
                    const events = schema + '.patient_registration_events';
                    for (const sql of ['DELETE FROM ' + patients, 'UPDATE ' + patients + ' SET record_number = DEFAULT',
                        'UPDATE ' + patients + ' SET id = gen_random_uuid()', 'UPDATE ' + patients + ' SET created_at = now()',
                        'INSERT INTO ' + patients + ' (id) VALUES (gen_random_uuid())', 'SELECT * FROM ' + events,
                        'UPDATE ' + events + " SET operation = 'patient_created'", 'DELETE FROM ' + events, 'TRUNCATE ' + events,
                        'INSERT INTO ' + events + ' (occurred_at) VALUES (now())']) {
                        await assert.rejects(app.query(sql), (error) => error.original?.code === '42501');
                    }
                    await assert.rejects(app.query('SELECT nextval($seq::regclass)',
                        { bind: { seq: schema + '.patients_record_number_seq' } }), (error) => error.original?.code === '42501');
                });
                await t.test('o banco exige data válida, forma canônica e motivo se faltar CPF', async () => {
                    for (const values of ["'Teste', '2000-01-01', NULL, NULL", "'Teste', '2999-01-01', NULL, 'nao_possui'",
                        "'Teste', '2000-01-01', '012.345.678', NULL", "'Teste', '2000-01-01', '01234567890', 'nao_possui'"]) {
                        await assert.rejects(app.query('INSERT INTO ' + schema
                            + '.patients (full_name, birth_date, cpf, document_absence_reason) VALUES (' + values + ')'),
                        (error) => error.original?.code === '23514');
                    }
                });
                await t.test('gravações diretas respeitam texto canônico, NULL e obrigatoriedade', async () => {
                    const insert = (column, value) => app.query('INSERT INTO ' + schema
                        + ".patients (full_name, birth_date, document_absence_reason, " + column + ") VALUES ('Sintético', '2000-01-01', 'nao_possui', $value)",
                    { bind: { value } });
                    for (const [column, value] of [
                        ['social_name', ''], ['parent_name', '\u00a0'], ['district', ' Bairro'], ['street', 'Rua\nNova'],
                        ['city', 'Linha\u2028Nova'], ['address_number', '0 '], ['phone', '1190000000'], ['email', 'nome@EXAMPLE.INVALID']
                    ]) await assert.rejects(() => insert(column, value), (error) => error.original?.code === '23514');
                    await app.transaction(async transaction => {
                        for (const [name, date] of [[null, '2000-01-01'], ['', '2000-01-01'], ['\u00a0', '2000-01-01'], ['Sintético', null]]) {
                            await assert.rejects(() => app.transaction({ transaction }, savepoint => app.query('INSERT INTO ' + schema
                                + ".patients (full_name, birth_date, document_absence_reason) VALUES ($name, $date, 'nao_possui')",
                            { bind: { name, date }, transaction: savepoint })), (error) => ['23502', '23514'].includes(error.original?.code));
                        }
                    });
                });
                await verifyApi(t, schema, db, app);
            });
            assert.deepEqual(await run('status', options), { executed: [migrationName], pending: [] });
        } finally {
            if (ready) {
                assert.deepEqual(await run('down', { ...options, name: migrationName }), [migrationName]);
                assert.equal(await context.tableExists({ schema, tableName: 'patients' }), false);
                assert.equal(await context.tableExists({ schema, tableName: 'patient_registration_events' }), false);
            }
            for (const step of applied.reverse()) await step.down({ context }, schema);
            await db.query('DROP TABLE IF EXISTS public.' + tableName + ' RESTRICT');
            await db.query('DROP SCHEMA ' + schema + ' RESTRICT');
        }
    }).catch(error => {
        if (error instanceof assert.AssertionError) throw error;
        throw new Error(describeMigrationError(error));
    });
});
