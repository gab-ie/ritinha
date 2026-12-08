const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { QueryTypes } = require('sequelize');
const request = require('supertest');
const { createApp } = require('../../src/app');
const { readAuthConfig } = require('../../src/config/auth');
const { withMigrationDatabase, describeMigrationError } = require('../../src/database/migrations');
const { withApplicationDatabase } = require('../../src/database/sequelize');
const { createAuthRouter } = require('../../src/http/auth');
const { createUsersRouter } = require('../../src/http/users');
const { defineUser } = require('../../src/models/user');
const { hashPassword } = require('../../src/services/passwords');
const { createSessions } = require('../../src/services/sessions');
const initialUsers = require('../../migrations/20261206000000-create-users');
const initialSessions = require('../../migrations/20261206010000-create-auth-sessions');
const migrationName = '20261208000000-add-user-management.js';
const management = require('../../migrations/' + migrationName);
const accessName = '20261208010000-add-user-access-management.js';
const access = require('../../migrations/' + accessName);
const { verifyAccess } = require('../fixtures/user-access');

const select = (db, sql, bind) => db.query(sql, { bind, type: QueryTypes.SELECT });
const denied = (error) => error.original?.code === '42501';
const invalidState = (error) => error.original?.code === '23514';
const password = 'Senha sintética ' + randomUUID();
const registration = { council: 'crm', number: '00035-B', state: 'sp' };
const newUser = (email, extra) => ({ fullName: 'Profissional Sintético', email, role: 'recepcao', ...extra });

async function api(User, schema) {
    const config = readAuthConfig({}, 3000);
    const sessions = createSessions(User.sequelize, config, { schema });
    const getAuthContext = async () => ({ User, sessions });
    const dependencies = { config, getAuthContext };
    const server = createServer(createApp(createAuthRouter(dependencies), createUsersRouter(dependencies))).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const http = request(server);
    return {
        close: () => new Promise((resolve) => server.close(resolve)),
        login: (identifier, value = password) => http.post('/api/auth/login').set('Origin', config.origin).send({ identifier, password: value }),
        session: (auth) => http.get('/api/auth/session').set('Cookie', auth.headers['set-cookie'][0].split(';')[0]),
        send(method, path, auth, data) {
            const req = http[method]('/api/users' + path);
            if (auth) req.set('Cookie', auth.headers['set-cookie'][0].split(';')[0]);
            if (data) {
                req.set('Origin', config.origin).send(data);
                if (auth) req.set('X-CSRF-Token', auth.body.csrfToken);
            }
            return req;
        }
    };
}

async function verifyApi(t, { db, User, schema, adminId }) {
    const c = await api(User, schema);
    try {
        const admin = await c.login('admin-teste').expect(200);
        const list = (query) => c.send('get', '', admin).query(query);
        const create = (data) => c.send('post', '', admin, data);
        const patch = (id, data) => c.send('patch', '/' + id, admin, data);
        const audit = () => select(db, 'SELECT actor_id, user_id, operation, occurred_at, details FROM ' + schema + '.user_admin_events');
        let pending;

        await t.test('sessão, RBAC e CSRF protegem as quatro operações', async () => {
            await c.send('get', '').expect(401);
            for (const role of ['recepcao', 'enfermagem', 'medico']) {
                const auth = await c.login(role).expect(200);
                await c.send('get', '', auth).expect(403);
                await c.send('get', '/' + adminId, auth).expect(403);
                await c.send('post', '', auth, newUser('sem-acesso@example.invalid')).expect(403);
                await c.send('patch', '/' + adminId, auth, { fullName: 'Sem acesso' }).expect(403);
            }
            await create(newUser('sem-csrf@example.invalid')).unset('X-CSRF-Token').expect(403);
            await patch(adminId, { fullName: 'Outra origem' }).set('Origin', 'https://example.invalid').expect(403);
            await c.send('post', '', admin, 'texto sintético').type('text').expect(415);
        });

        await t.test('cadastro normaliza identificadores, gera UUID e mantém a conta sem senha ou sessão', async () => {
            const res = await create(newUser(' TESTE.CADASTRO@EXAMPLE.INVALID ', {
                username: ' Cadastro-Sintetico ', professionalRegistration: registration
            })).expect(201);
            pending = res.body.id;
            assert.equal(res.headers.location, '/api/users/' + pending);
            assert.equal(res.headers['set-cookie'], undefined);
            assert.equal(res.headers['cache-control'], 'no-store');
            assert.deepEqual(Object.keys(res.body).sort(), [
                'id', 'fullName', 'email', 'username', 'role', 'status', 'professionalRegistration', 'createdAt', 'updatedAt'
            ].sort());
            assert.equal(res.body.email, 'teste.cadastro@example.invalid');
            assert.equal(res.body.username, 'cadastro-sintetico');
            assert.equal(res.body.status, 'pending');
            assert.deepEqual(res.body.professionalRegistration, { ...registration, council: 'CRM', state: 'SP' });
            const [stored] = await select(db, 'SELECT is_active, disabled_at, password_hash FROM ' + schema + '.users WHERE id = $id', { id: pending });
            assert.deepEqual(stored, { is_active: false, disabled_at: null, password_hash: null });
            assert.deepEqual(await select(db, 'SELECT 1 FROM ' + schema + '.auth_sessions WHERE user_id = $id', { id: pending }), []);
            await c.login(res.body.username).expect(401);
            await create(newUser('Teste.Cadastro@example.invalid')).expect(409);
            await create(newUser('outro@example.invalid', { username: 'CADASTRO-SINTETICO' })).expect(409);
        });

        await t.test('recusa administrador, injeção de campos, registros inválidos e alterações de acesso', async () => {
            await create(newUser('admin-extra@example.invalid', { role: 'admin' })).expect(422);
            for (const field of ['id', 'is_active', 'disabled_at', 'password', 'password_hash', 'status', 'session']) {
                await create(newUser('invalido@example.invalid', { [field]: true })).expect(400);
            }
            await create(newUser('registro@example.invalid', { professionalRegistration: { council: 'CRM' } })).expect(422);
            await create(newUser('registro@example.invalid', { professionalRegistration: { ...registration, state: 'XX' } })).expect(422);
            await create(newUser('registro@example.invalid', { professionalRegistration: { ...registration, digest: 'a' } })).expect(400);
            for (const field of ['role', 'status', 'email', 'username', 'passwordHash', 'actorId']) {
                await patch(pending, { fullName: 'Não gravado', [field]: 'sintético' }).expect(400);
            }
            await c.send('delete', '/' + pending, admin).expect(404);
        });

        await t.test('consulta e edição cadastral usam projeção própria e gravam auditoria mínima', async () => {
            await c.send('get', '/errado', admin).expect(400);
            await c.send('get', '/' + randomUUID(), admin).expect(404);
            const response = await patch(pending, { fullName: 'Nome atualizado', professionalRegistration: null }).expect(200);
            assert.equal(response.body.fullName, 'Nome atualizado');
            assert.equal(response.body.status, 'pending');
            assert.equal(response.body.professionalRegistration, null);
            assert.equal(response.body.email, 'teste.cadastro@example.invalid');
            await c.send('get', '/' + pending, admin).expect(200, response.body);
            await patch(pending, { fullName: 'Nome atualizado' }).expect(200);
            const events = await audit();
            assert.equal(events.length, 2);
            const created = events.find((event) => event.operation === 'user_created');
            const updated = events.find((event) => event.operation === 'user_updated');
            for (const event of [created, updated]) {
                assert.equal(event.actor_id, adminId);
                assert.equal(event.user_id, pending);
                assert.ok(event.occurred_at instanceof Date);
            }
            assert.deepEqual(created.details, { role: 'recepcao' });
            assert.deepEqual(updated.details, { fields: ['fullName', 'professionalRegistration'] });
        });

        await t.test('pesquisa literal, filtros e paginação têm ordenação estável por nome e UUID', async () => {
            const other = await create(newUser('outro@example.invalid', { fullName: 'Nome atualizado', role: 'medico' })).expect(201);
            const first = await list({ q: 'nome Atualizado', status: 'pending', limit: 1 }).expect(200);
            const second = await list({ q: 'nome Atualizado', status: 'pending', limit: 1, page: 2 }).expect(200);
            assert.equal(first.body.total, 2);
            assert.equal(second.body.total, 2);
            assert.deepEqual([first.body.items[0].id, second.body.items[0].id], [pending, other.body.id].sort());
            assert.equal((await list({ q: 'CADASTRO-SINTETICO', role: 'recepcao' }).expect(200)).body.items[0].id, pending);
            assert.equal((await list({ q: 'TESTE.CADASTRO@', role: 'recepcao' }).expect(200)).body.items[0].id, pending);
            assert.equal((await list({ status: 'disabled' }).expect(200)).body.total, 1);
            assert.equal((await list({ status: 'active', role: 'admin' }).expect(200)).body.total, 1);
            assert.equal((await list({ q: '%_\\' }).expect(200)).body.total, 0);
            await list({ limit: 51 }).expect(400);
            await list({ status: 'toString' }).expect(422);
            await list({ admin: 'true' }).expect(400);
        });

        await t.test('falha na auditoria reverte cadastro e edição', async (sub) => {
            const count = (await audit()).length;
            const log = sub.mock.method(console, 'error', () => {});
            await db.query('ALTER TABLE ' + schema + '.user_admin_events ADD CONSTRAINT audit_failure_test CHECK (false) NOT VALID');
            try {
                await create(newUser('rollback@example.invalid')).expect(500);
                await patch(pending, { fullName: 'Não deve persistir' }).expect(500);
                assert.equal((await list({ q: 'rollback@example.invalid' }).expect(200)).body.total, 0);
                assert.equal((await c.send('get', '/' + pending, admin).expect(200)).body.fullName, 'Nome atualizado');
                assert.equal((await audit()).length, count);
                assert.deepEqual(log.mock.calls.map((call) => call.arguments), [
                    ['Erro interno inesperado.'], ['Erro interno inesperado.']
                ]);
            } finally {
                await db.query('ALTER TABLE ' + schema + '.user_admin_events DROP CONSTRAINT audit_failure_test');
            }
        });

        await t.test('a escrita relê o perfil após aguardar uma modificação concorrente do responsável', async () => {
            let response;
            try {
                await db.transaction(async (transaction) => {
                    await db.query('UPDATE ' + schema + '.users SET role = $role WHERE id = $id',
                        { bind: { role: 'medico', id: adminId }, transaction });
                    response = create(newUser('concorrencia@example.invalid')).then((res) => res);
                    for (let i = 0; i < 100; i++) {
                        const [waiting] = await select(User.sequelize, 'SELECT 1 FROM pg_stat_activity WHERE datname = current_database() '
                            + "AND usename = current_user AND wait_event_type = 'Lock' AND query LIKE $query", { query: '%FOR UPDATE%' });
                        if (waiting) return;
                        await delay(20);
                    }
                    assert.fail('A escrita não chegou ao bloqueio do responsável.');
                });
                assert.equal((await response).status, 403);
            } finally {
                await response;
                await db.query('UPDATE ' + schema + '.users SET role = $role WHERE id = $id',
                    { bind: { role: 'admin', id: adminId } });
            }
            assert.equal((await list({ q: 'concorrencia@example.invalid' }).expect(200)).body.total, 0);
        });
    } finally {
        await c.close();
    }
}

test('gestão cadastral e migration complementar em esquema descartável de rita_test', async (t) => {
    await withMigrationDatabase('test', async ({ sequelize: db, target, run }) => {
        const context = db.getQueryInterface();
        const schema = 'rita_management_' + randomUUID().replaceAll('-', '');
        const tableName = schema + '_history';
        const oldRow = 'SELECT id, full_name, email, username, role, is_active, password_hash, created_at, updated_at FROM ' + schema + '.users';
        const options = { tableName, migrations: [{
            name: migrationName, up: (params) => management.up(params, schema), down: (params) => management.down(params, schema)
        }] };
        const accessOptions = { tableName, migrations: [...options.migrations, {
            name: accessName, up: (params) => access.up(params, schema), down: (params) => access.down(params, schema)
        }] };
        await db.query('CREATE SCHEMA ' + schema);
        try {
            await db.query('GRANT USAGE ON SCHEMA ' + schema + ' TO ' + context.quoteIdentifier(target.applicationUser));
            await initialUsers.up({ context }, schema);
            try {
                await initialSessions.up({ context }, schema);
                try {
                    const hash = await hashPassword(password);
                    const adminId = randomUUID();
                    for (const role of ['admin', 'recepcao', 'enfermagem', 'medico', 'legacy']) {
                        await db.query('INSERT INTO ' + schema + '.users (id, full_name, email, username, role, is_active, password_hash) '
                            + 'VALUES ($id, $name, $email, $username, $role, $active, $hash)', {
                            bind: {
                                id: role === 'admin' ? adminId : randomUUID(), name: 'Pessoa sintética ' + role,
                                email: role + '@example.invalid', username: role === 'admin' ? 'admin-teste' : role,
                                role: role === 'legacy' ? 'recepcao' : role, active: role !== 'legacy', hash: role === 'legacy' ? null : hash
                            }
                        });
                    }
                    const legacy = await select(db, oldRow + ' ORDER BY id');
                    const start = (await select(db, 'SELECT statement_timestamp() AS time'))[0].time;
                    await run('up', options);
                    try {
                        await t.test('Umzug preserva o cadastro legado e classifica somente os inativos', async () => {
                            assert.deepEqual(await run('status', options), { executed: [migrationName], pending: [] });
                            assert.deepEqual(await select(db, oldRow + ' ORDER BY id'), legacy);
                            const markers = await select(db, 'SELECT is_active, disabled_at FROM ' + schema + '.users');
                            assert.ok(markers.find((row) => !row.is_active).disabled_at >= start);
                            assert.ok(markers.filter((row) => row.is_active).every((row) => row.disabled_at === null));
                        });
                        await withApplicationDatabase('test', async ({ sequelize: app }) => {
                            await t.test('CHECKs e privilégios preservam estados e restringem o histórico', async () => {
                                for (const clause of ['disabled_at = CURRENT_TIMESTAMP', 'is_active = false', "professional_council = 'CRM'"]) {
                                    await assert.rejects(() => app.query('UPDATE ' + schema + '.users SET ' + clause + ' WHERE id = $id',
                                        { bind: { id: adminId } }), invalidState);
                                }
                                const events = schema + '.user_admin_events';
                                for (const sql of ['SELECT 1 FROM ' + events, 'DELETE FROM ' + events,
                                    'UPDATE ' + events + ' SET details = $data', 'TRUNCATE ' + events,
                                    'INSERT INTO ' + events + ' (occurred_at) VALUES (CURRENT_TIMESTAMP)',
                                    'DELETE FROM ' + schema + '.users']) {
                                    await assert.rejects(() => app.query(sql, sql.includes('$data') ? { bind: { data: '{}' } } : {}), denied);
                                }
                            });
                            assert.deepEqual(await run('up', accessOptions), [accessName]);
                            try {
                                const User = defineUser(app).schema(schema);
                                await verifyApi(t, { db, User, schema, adminId });
                                await verifyAccess(t, { db, User, schema, adminId, password, api });
                            } finally {
                                await db.query('DELETE FROM ' + schema + ".user_admin_events WHERE operation NOT IN ('user_created', 'user_updated')");
                                assert.deepEqual(await run('down', { ...accessOptions, name: accessName }), [accessName]);
                            }
                        });
                    } finally {
                        await run('down', { ...options, name: migrationName });
                    }
                    assert.deepEqual(await select(db, oldRow + ' WHERE id = $id', { id: adminId }),
                        legacy.filter((row) => row.id === adminId));
                    assert.equal(await context.tableExists({ schema, tableName: 'user_admin_events' }), false);
                    assert.deepEqual(await run('status', options), { executed: [], pending: [migrationName] });
                } finally {
                    await initialSessions.down({ context }, schema);
                }
            } finally {
                await initialUsers.down({ context }, schema);
            }
        } finally {
            await db.query('DROP TABLE IF EXISTS public.' + tableName + ' RESTRICT');
            await db.query('DROP SCHEMA ' + schema + ' RESTRICT');
        }
    }).catch((error) => {
        if (error instanceof assert.AssertionError) throw error;
        throw new Error(describeMigrationError(error));
    });
});
