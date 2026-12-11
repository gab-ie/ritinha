const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const argon2 = require('argon2');
const express = require('express');
const { QueryTypes } = require('sequelize');
const request = require('supertest');
const { createApp } = require('../../src/app');
const { readAuthConfig } = require('../../src/config/auth');
const { withMigrationDatabase, describeMigrationError } = require('../../src/database/migrations');
const { withApplicationDatabase } = require('../../src/database/sequelize');
const { createAuthRouter } = require('../../src/http/auth');
const { defineUser } = require('../../src/models/user');
const { hashPassword } = require('../../src/services/passwords');
const { createSessions } = require('../../src/services/sessions');
const { createRbacTestRouter } = require('../fixtures/rbac-router');
const usersMigration = require('../../migrations/20261206000000-create-users');
const sessionsMigration = require('../../migrations/20261206010000-create-auth-sessions');
const management = require('../../migrations/20261208000000-add-user-management');
const access = require('../../migrations/20261208010000-add-user-access-management');

const MINUTE = 60_000;
const START = Date.UTC(2026, 0, 1);

async function client(t, User, { minutes, secure, realClock, schema = User.getTableName().schema, rbacUser } = {}) {
    let now = START;
    const config = readAuthConfig({
        SESSION_IDLE_MINUTES: minutes,
        AUTH_ORIGIN: secure ? 'https://rita.example.invalid' : undefined
    }, 3000);
    const sessions = createSessions(User.sequelize, config, { schema, clock: realClock ? undefined : () => now });
    const getAuthContext = async () => ({ User, sessions });
    const authRouter = createAuthRouter({ config, getAuthContext, clock: () => now });
    const router = express.Router();
    if (rbacUser) {
        router.use('/rbac-test', createRbacTestRouter({
            config, getAuthContext: async () => ({ User: rbacUser, sessions })
        }));
    }
    router.use(authRouter);
    const server = createServer(createApp(router)).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const close = () => new Promise((resolve) => server.close(resolve));
    t.after(close);
    const http = request(server);
    return {
        http, config, close, advance: (ms) => { now += ms; },
        login: (identifier, password) => http.post('/api/auth/login').set('Origin', config.origin)
            .send({ identifier, password })
    };
}

const cookie = (response) => response.headers['set-cookie'][0].split(';')[0];
const expiry = (response) => Date.parse(response.body.session.expiresAt);
const tokenKey = (response) => createHash('sha256').update(cookie(response).split('=')[1]).digest('hex');

function tableName(User, name) {
    return User.sequelize.getQueryInterface().queryGenerator.quoteTable({ schema: User.getTableName().schema, tableName: name });
}

async function storedSession(User, response) {
    return User.sequelize.query(`
        SELECT user_id, expires_at, absolute_expires_at
        FROM ${tableName(User, 'auth_sessions')} WHERE token_hash = $key
    `, { bind: { key: tokenKey(response) }, type: QueryTypes.SELECT, plain: true });
}

function post(client, path, response) {
    return client.http.post(`/api/auth/${path}`)
        .set('Origin', client.config.origin)
        .set('Cookie', cookie(response))
        .set('X-CSRF-Token', response.body.csrfToken);
}

async function verifyAuth(t, User) {
    const password = `SENHA sintética ${randomUUID()}`;
    const passwordHash = await hashPassword(password);
    const roles = ['recepcao', 'enfermagem', 'medico', 'admin'];
    for (const role of roles) {
        await User.create({
            full_name: 'Pessoa sintética', email: `${role}@example.invalid`, username: role,
            role, is_active: true, password_hash: passwordHash
        });
    }
    await User.create({ full_name: 'Conta inativa', email: 'inativo@example.invalid', role: 'recepcao' });

    await t.test('a política é uniforme, normaliza identificadores e retorna prazos sem credenciais', async (sub) => {
        const c = await client(sub, User, { secure: true });
        for (const role of roles) {
            const response = await c.login(` \t${role.toUpperCase()}@Example.Invalid `, password).expect(200);
            assert.equal(response.body.user.role, role);
            assert.equal(expiry(response), START + 30 * MINUTE);
            assert.equal(Date.parse(response.body.session.warningAt), START + 25 * MINUTE);
            assert.equal(Date.parse(response.body.session.absoluteExpiresAt), START + 720 * MINUTE);
            assert.equal(Date.parse(response.body.session.serverTime), START);
            assert.equal(response.headers['cache-control'], 'no-store');
            assert.match(response.headers['set-cookie'][0], /^__Host-rita_session=.+; Path=\/; HttpOnly; Secure; SameSite=Strict$/);
            assert.equal(Object.hasOwn(response.body.user, 'password_hash'), false);
            assert.doesNotMatch(response.text, /password|argon2/);
            assert.ok(!response.text.includes(cookie(response).split('=')[1]));
        }
    });

    await t.test('consulta em segundo plano não renova e a expiração exige novo login', async (sub) => {
        const c = await client(sub, User, { minutes: '15' });
        const first = await c.login(' MEDICO ', password).expect(200);
        c.advance(14 * MINUTE);
        const polled = await c.http.get('/api/auth/session').set('Cookie', cookie(first)).expect(200);
        assert.equal(expiry(polled), START + 15 * MINUTE);
        assert.equal((await storedSession(User, first)).expires_at.getTime(), expiry(first));
        c.advance(MINUTE);
        await post(c, 'session/activity', first).expect(401);
        await c.http.get('/api/auth/session').set('Cookie', cookie(first)).expect(401);
        const next = await c.login('medico', password).expect(200);
        assert.notEqual(cookie(next), cookie(first));
        assert.equal(expiry(next), START + 30 * MINUTE);
        assert.equal(await storedSession(User, first), null);
    });

    await t.test('atividade explícita renova sem ultrapassar 12 horas', async (sub) => {
        const c = await client(sub, User, { minutes: '60' });
        const first = await c.login('admin', password).expect(200);
        for (let i = 1; i <= 14; i++) {
            c.advance(50 * MINUTE);
            const active = await post(c, 'session/activity', first).expect(200);
            assert.equal(expiry(active), START + Math.min(50 * i + 60, 720) * MINUTE);
            assert.equal(Date.parse(active.body.session.warningAt), expiry(active) - 5 * MINUTE);
        }
        c.advance(20 * MINUTE);
        await post(c, 'session/activity', first).expect(401);
        const row = await storedSession(User, first);
        assert.equal(row.expires_at.getTime(), START + 720 * MINUTE);
        assert.equal(row.absolute_expires_at.getTime(), row.expires_at.getTime());
    });

    await t.test('origem e token CSRF protegem renovação e logout, e logout revoga o cookie', async (sub) => {
        const c = await client(sub, User);
        await c.http.post('/api/auth/login').send({ identifier: 'admin', password }).expect(403);
        await c.http.post('/api/auth/login').set('Origin', 'https://outro.example.invalid')
            .send({ identifier: 'admin', password }).expect(403);
        await c.http.post('/api/auth/login').set('Origin', c.config.origin).type('form')
            .send({ identifier: 'admin', password }).expect(415);
        const first = await c.login('admin', password).expect(200);
        const second = await c.login('enfermagem', password).set('Cookie', cookie(first)).expect(200);
        assert.notEqual(cookie(second), cookie(first));
        assert.equal(await storedSession(User, first), null);
        await c.http.get('/api/auth/session').set('Cookie', cookie(first)).expect(401);
        await post(c, 'session/activity', second).set('Origin', 'https://outro.example.invalid').expect(403);
        await post(c, 'session/activity', second).unset('X-CSRF-Token').expect(403);
        await post(c, 'logout', second).set('X-CSRF-Token', first.body.csrfToken).expect(403);
        const logout = await post(c, 'logout', second).expect(204);
        assert.match(logout.headers['set-cookie'][0], /^rita_session=;/);
        assert.equal(await storedSession(User, second), null);
        const restarted = await client(sub, User);
        await restarted.http.get('/api/auth/session').set('Cookie', cookie(second)).expect(401);
    });

    await t.test('falhas uniformes e cinco erros por conta somam aliases sem bloquear outra conta', async (sub) => {
        const c = await client(sub, User);
        const unknown = await c.login('ausente@example.invalid', password).expect(401);
        const inactive = await c.login('inativo@example.invalid', password).expect(401);
        assert.deepEqual(unknown.body, inactive.body);
        for (const alias of ['ADMIN', 'admin@example.invalid', ' admin ', 'admin', 'admin@example.invalid']) {
            const wrong = await c.login(alias, password + '!').expect(401);
            assert.deepEqual(wrong.body, unknown.body);
        }
        const throttled = await c.login('admin', password).set('X-Forwarded-For', '192.0.2.44').expect(429);
        assert.equal(throttled.headers['retry-after'], '60');
        await c.login('medico', password).expect(200);
        c.advance(MINUTE);
        await c.login('admin', password).expect(200);
    });

    await t.test('tentativas da mesma conta durante a pausa recebem 429 sem Argon2 nem prorrogação', async (sub) => {
        const verify = sub.mock.method(argon2, 'verify');
        const c = await client(sub, User);
        for (let i = 0; i < 5; i++) {
            await c.login('recepcao', password + '!').expect(401);
        }
        assert.equal(verify.mock.callCount(), 5);

        await c.login(' RECEPCAO@Example.Invalid ', password).expect(429).expect('Retry-After', '60')
            .expect(({ headers }) => assert.equal(headers['set-cookie'], undefined));
        c.advance(30_000);
        await c.login('recepcao', password + '!').expect(429).expect('Retry-After', '30');
        c.advance(29_999);
        await c.login('recepcao', password).expect(429).expect('Retry-After', '1');
        assert.equal(verify.mock.callCount(), 5);

        c.advance(1);
        await c.login('recepcao', password).expect(200);
        assert.equal(verify.mock.callCount(), 6);
    });

    await t.test('rodízio de identificadores e cabeçalhos encaminhados não evita o limite por origem', async (sub) => {
        const c = await client(sub, User);
        for (let i = 0; i < 60; i++) {
            await c.login(`ausente-${i}@example.invalid`, 'x')
                .set('X-Forwarded-For', `192.0.2.${i + 1}`).expect(401);
        }
        const restricted = await c.login('medico', password).expect(429);
        assert.equal(restricted.headers['retry-after'], '30');
        c.advance(30_000);
        await c.login('medico', password).expect(200);
    });

    await t.test('desativar a conta invalida uma sessão já emitida', async (sub) => {
        const c = await client(sub, User);
        const session = await c.login('recepcao', password).expect(200);
        const account = await User.findByPk(session.body.user.id);
        await account.update({ is_active: false, disabled_at: new Date() });
        await c.http.get('/api/auth/session').set('Cookie', cookie(session)).expect(401);
        assert.equal(await storedSession(User, session), null);
        await account.update({ is_active: true, disabled_at: null });
        await c.http.get('/api/auth/session').set('Cookie', cookie(session)).expect(401);
    });

    await t.test('a sessão persiste após recriar aplicação e pool, com prazo medido no PostgreSQL', async (sub) => {
        const schema = User.getTableName().schema;
        let pool;
        let issued;
        await withApplicationDatabase('test', async ({ sequelize }) => {
            pool = sequelize;
            const c = await client(sub, defineUser(pool).schema(schema), { realClock: true });
            try {
                issued = await c.login('admin', password).expect(200);
                assert.equal(expiry(issued) - Date.parse(issued.body.session.serverTime), 30 * MINUTE);
            } finally {
                await c.close();
            }
        });
        await assert.rejects(() => pool.authenticate(), /closed/i);

        const row = await storedSession(User, issued);
        assert.equal(row.user_id, issued.body.user.id);
        assert.equal(row.expires_at.getTime(), expiry(issued));
        const recreated = await client(sub, User, { realClock: true });
        const current = await recreated.http.get('/api/auth/session').set('Cookie', cookie(issued)).expect(200);
        assert.equal(current.body.csrfToken, issued.body.csrfToken);
        assert.equal(expiry(current), expiry(issued));
        await post(recreated, 'logout', issued).expect(204);
    });

    await t.test('uma renovação concorrente que espera pelo logout não recria a sessão', async (sub) => {
        const c = await client(sub, User);
        const issued = await c.login('admin', password).expect(200);
        const db = User.sequelize;
        const table = tableName(User, 'auth_sessions');
        const pending = [];
        async function waitForQuery(operation) {
            const deadline = Date.now() + 5000;
            while (Date.now() < deadline) {
                const { waiting } = await db.query(`
                    SELECT EXISTS (
                        SELECT FROM pg_catalog.pg_stat_activity
                        WHERE datname = current_database() AND wait_event_type = 'Lock'
                          AND query LIKE $operation
                    ) AS waiting
                `, { bind: { operation }, type: QueryTypes.SELECT, plain: true });
                if (waiting) return;
                await delay(20);
            }
            assert.fail('A operação concorrente não chegou ao bloqueio do PostgreSQL.');
        }
        try {
            await db.transaction(async (transaction) => {
                await db.query(`SELECT token_hash FROM ${table} WHERE token_hash = $key FOR UPDATE`, {
                    bind: { key: tokenKey(issued) }, transaction
                });
                pending.push(post(c, 'logout', issued).then((response) => response));
                await waitForQuery(`DELETE FROM ${table} WHERE token_hash = %`);
                pending.push(post(c, 'session/activity', issued).then((response) => response));
                await waitForQuery(`%WITH locked AS MATERIALIZED%SELECT token_hash FROM ${table}%`);
            });
        } finally {
            await Promise.allSettled(pending);
        }
        const [logout, activity] = await Promise.all(pending);
        assert.equal(logout.status, 204);
        assert.equal(activity.status, 401);
        assert.equal(await storedSession(User, issued), null);
    });

    await t.test('falha do armazenamento não cria, renova ou autentica sessão', async (sub) => {
        const c = await client(sub, User);
        const issued = await c.login('admin', password).expect(200);
        const unavailable = await client(sub, User, { schema: `ausente_${randomUUID().replaceAll('-', '')}` });
        const login = await unavailable.login('admin', password).expect(503);
        assert.equal(login.headers['set-cookie'], undefined);
        assert.equal(login.body.error.code, 'SESSION_UNAVAILABLE');
        await unavailable.http.get('/api/auth/session').set('Cookie', cookie(issued)).expect(503);
        await post(unavailable, 'session/activity', issued).expect(503);
        const logout = await post(unavailable, 'logout', issued).expect(503);
        assert.equal(logout.headers['set-cookie'], undefined);
        assert.equal((await storedSession(User, issued)).expires_at.getTime(), expiry(issued));

        let closedPool;
        await withApplicationDatabase('test', ({ sequelize }) => { closedPool = sequelize; });
        const disconnected = await client(sub, defineUser(closedPool).schema(User.getTableName().schema));
        const blocked = await disconnected.login('admin', password).expect(503);
        assert.equal(blocked.headers['set-cookie'], undefined);
        await disconnected.http.get('/api/auth/session').set('Cookie', cookie(issued)).expect(503);
    });

    await t.test('mudanças de perfil são lidas da conta atual durante a sessão', async (sub) => {
        const c = await client(sub, User);
        const issued = await c.login('recepcao', password).expect(200);
        const account = await User.findByPk(issued.body.user.id);
        await account.update({ role: 'enfermagem' });
        try {
            const current = await c.http.get('/api/auth/session').set('Cookie', cookie(issued)).expect(200);
            assert.equal(current.body.user.role, 'enfermagem');
        } finally {
            await account.update({ role: 'recepcao' });
        }
    });

    await t.test('a conta de aplicação só tem os privilégios necessários nas sessões', async () => {
        const db = User.sequelize;
        const sessions = tableName(User, 'auth_sessions');
        const users = tableName(User, 'users');
        const privileges = await db.query(`
            SELECT has_table_privilege($sessions, 'SELECT') AS can_select,
                   has_table_privilege($sessions, 'INSERT') AS can_insert,
                   has_table_privilege($sessions, 'DELETE') AS can_delete,
                   has_column_privilege($sessions, 'expires_at', 'UPDATE') AS can_renew,
                   has_column_privilege($sessions, 'absolute_expires_at', 'UPDATE') AS can_change_limit,
                   has_table_privilege($users, 'DELETE') AS can_delete_user
        `, { bind: { sessions, users }, type: QueryTypes.SELECT, plain: true });
        assert.deepEqual(privileges, {
            can_select: true, can_insert: true, can_delete: true,
            can_renew: true, can_change_limit: false, can_delete_user: false
        });
        for (const sql of [`TRUNCATE ${sessions}`, `ALTER TABLE ${sessions} ADD COLUMN forbidden int`,
            `UPDATE ${sessions} SET absolute_expires_at = now() WHERE false`, `DELETE FROM ${users} WHERE false`]) {
            await assert.rejects(() => db.transaction(async (transaction) => {
                await db.query(sql, { transaction });
                assert.fail('A operação deveria ter sido recusada.');
            }), (error) => error.original?.code === '42501');
        }
    });

    await verifyRbac(t, User, password);
}

async function verifyRbac(t, User, password) {
    function get(c, path, issued) {
        const req = c.http.get(`/api/auth/rbac-test/${path}`);
        return issued ? req.set('Cookie', cookie(issued)) : req;
    }

    await t.test('RBAC exige uma sessão válida e recusa sessões expiradas e revogadas', async (sub) => {
        const c = await client(sub, User, { rbacUser: User });
        await get(c, 'estoque').set('X-Role', 'admin').expect(401);
        const first = await c.login('admin', password).expect(200);
        await get(c, 'sem-contexto', first).expect(401);
        c.advance(30 * MINUTE);
        await get(c, 'estoque', first).expect(401);

        const second = await c.login('admin', password).expect(200);
        await get(c, 'estoque', second).expect(200, { role: 'admin' });
        await post(c, 'logout', second).expect(204);
        await get(c, 'estoque', second).expect(401);
    });

    await t.test('RBAC aplica menor privilégio, inclusive para admin e operações desconhecidas', async (sub) => {
        const c = await client(sub, User, { rbacUser: User });
        const receptionist = await c.login('recepcao', password).expect(200);
        await get(c, 'identificacao', receptionist).expect(200, { role: 'recepcao' });
        await get(c, 'triagem', receptionist).expect(403);
        const doctor = await c.login('medico', password).expect(200);
        await get(c, 'identificacao', doctor).expect(200, { role: 'medico' });
        await get(c, 'triagem', doctor).expect(403);
        await get(c, 'estoque', doctor).expect(403);
        const nurse = await c.login('enfermagem', password).expect(200);
        await get(c, 'triagem', nurse).expect(200, { role: 'enfermagem' });
        const admin = await c.login('admin', password).expect(200);
        await get(c, 'estoque', admin).expect(200, { role: 'admin' });
        await get(c, 'triagem', admin).expect(403);
        await get(c, 'indefinida', admin).expect(403, { error: {
            code: 'PERMISSION_DENIED', message: 'Você não tem permissão para esta operação.'
        } });
    });

    await t.test('RBAC recusa um perfil inválido encontrado no contexto autenticado', async (sub) => {
        // O CHECK da tabela impede esse perfil. Exercita a defesa em profundidade com uma leitura simulada.
        const rbacUser = {
            async findByPk(id) {
                const user = await User.findByPk(id);
                return { ...user.toPublic(), role: 'perfil-invalido' };
            }
        };
        const c = await client(sub, User, { rbacUser });
        const issued = await c.login('admin', password).expect(200);
        await get(c, 'estoque', issued).expect(403);
    });

    await t.test('RBAC usa o perfil atual e revoga a sessão apresentada por conta desativada', async (sub) => {
        const c = await client(sub, User, { rbacUser: User });
        const issued = await c.login('admin', password).expect(200);
        const account = await User.findByPk(issued.body.user.id);
        await get(c, 'estoque', issued).expect(200, { role: 'admin' });
        try {
            await account.update({ role: 'enfermagem' });
            await get(c, 'estoque', issued).expect(403);
            await get(c, 'triagem', issued).expect(200, { role: 'enfermagem' });
            await account.update({ is_active: false, disabled_at: new Date() });
            await get(c, 'triagem', issued).expect(401);
            assert.equal(await storedSession(User, issued), null);
        } finally {
            await account.update({ role: 'admin', is_active: true, disabled_at: null });
        }
        await get(c, 'estoque', issued).expect(401);
    });

    await t.test('escrita exige autenticação, permissão e CSRF e ignora identidade fornecida pelo cliente', async (sub) => {
        const c = await client(sub, User, { rbacUser: User });
        const route = 'rbac-test/estoque/admin';
        const admin = await c.login('admin', password).expect(200);
        const receptionist = await c.login('recepcao', password).expect(200);
        await c.http.post(`/api/auth/${route}`)
            .set('Origin', c.config.origin).set('X-CSRF-Token', admin.body.csrfToken)
            .send({ role: 'admin', userId: admin.body.user.id }).expect(401);
        await post(c, route, receptionist)
            .query({ role: 'admin', userId: admin.body.user.id, permission: 'estoque.itens.atualizar' })
            .set('X-Role', 'admin').set('X-User-Id', admin.body.user.id)
            .send({ role: 'admin', userId: admin.body.user.id, permissions: ['estoque.itens.atualizar'] })
            .expect(403).expect(({ body }) => assert.equal(body.error.code, 'PERMISSION_DENIED'));
        await post(c, route, admin).unset('X-CSRF-Token')
            .expect(403).expect(({ body }) => assert.equal(body.error.code, 'CSRF_REJECTED'));
        await post(c, route, admin).set('X-CSRF-Token', receptionist.body.csrfToken)
            .expect(403).expect(({ body }) => assert.equal(body.error.code, 'CSRF_REJECTED'));
        await post(c, route, admin).set('Origin', 'https://outra.example.invalid')
            .expect(403).expect(({ body }) => assert.equal(body.error.code, 'ORIGIN_REJECTED'));
        await post(c, route, admin).expect(204);
    });

    await t.test('RBAC nega acesso quando falham a sessão ou a leitura da conta', async (sub) => {
        const c = await client(sub, User, { rbacUser: User });
        const issued = await c.login('admin', password).expect(200);
        const storeFailure = await client(sub, User, {
            rbacUser: User, schema: `ausente_${randomUUID().replaceAll('-', '')}`
        });
        const accountFailure = await client(sub, User, {
            rbacUser: { async findByPk() { throw new Error('detalhe interno sintético'); } }
        });
        for (const failed of [storeFailure, accountFailure]) {
            const res = await get(failed, 'estoque', issued).expect(503);
            assert.deepEqual(res.body, { error: {
                code: 'SESSION_UNAVAILABLE', message: 'O armazenamento de sessões está indisponível.'
            } });
            assert.equal(res.headers['set-cookie'], undefined);
        }
    });

    await t.test('as rotas sintéticas de autorização não fazem parte da API real', async (sub) => {
        const c = await client(sub, User);
        const issued = await c.login('admin', password).expect(200);
        await get(c, 'estoque', issued).expect(404);
    });
}

test('API de autenticação usa exclusivamente um esquema descartável em rita_test', async (t) => {
    await withMigrationDatabase('test', async ({ sequelize, target }) => {
        const context = sequelize.getQueryInterface();
        const schema = `rita_auth_${randomUUID().replaceAll('-', '')}`;
        await sequelize.query(`CREATE SCHEMA ${schema}`);
        try {
            await sequelize.query(`GRANT USAGE ON SCHEMA ${schema} TO ${context.quoteIdentifier(target.applicationUser)}`);
            await usersMigration.up({ context }, schema);
            try {
                await sessionsMigration.up({ context }, schema);
                try {
                    await management.up({ context }, schema);
                    try {
                        await access.up({ context }, schema);
                        try {
                            await withApplicationDatabase('test', async ({ sequelize: app }) => {
                                await verifyAuth(t, defineUser(app).schema(schema));
                            });
                        } finally {
                            await access.down({ context }, schema);
                        }
                    } finally {
                        await management.down({ context }, schema);
                    }
                } finally {
                    await sessionsMigration.down({ context }, schema);
                }
            } finally {
                await usersMigration.down({ context }, schema);
            }
        } finally {
            await sequelize.query(`DROP SCHEMA ${schema} RESTRICT`);
        }
    }).catch((error) => {
        if (error instanceof assert.AssertionError) throw error;
        throw new Error(describeMigrationError(error));
    });
});
