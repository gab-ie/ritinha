const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { PassThrough } = require('node:stream');
const argon2 = require('argon2');
const { createSessions } = require('../../src/services/sessions');
const { readAuthConfig } = require('../../src/config/auth');
const { hashPassword } = require('../../src/services/passwords');
const { authenticateAdministrator, pendingAccount, activateUser } = require('../../src/services/user-management');
const { activateAtTerminal, main } = require('../../src/cli/activate-user');
const accessMigration = require('../../migrations/20261208010000-add-user-access-management');

function terminal() {
    const input = new PassThrough();
    const output = new PassThrough();
    input.isTTY = output.isTTY = true;
    input.isRaw = false;
    input.setRawMode = (value) => { input.isRaw = value; };
    let transcript = '';
    output.on('data', (chunk) => { transcript += chunk.toString(); });
    return {
        input, output, transcript: () => transcript,
        async answer(prompt, value) {
            while (!transcript.includes(prompt)) await once(output, 'data', { signal: AbortSignal.timeout(5000) });
            input.write(value + '\r');
        }
    };
}

async function verifyAccess(t, { db, User, schema, adminId, password, api }) {
    const c = await api(User, schema);
    const sessions = createSessions(User.sequelize, readAuthConfig({}, 3000), { schema });
    const events = schema + '.user_admin_events';
    const sessionTable = schema + '.auth_sessions';
    const users = schema + '.users';
    const actor = () => authenticateAdministrator(User, 'ADMIN-TESTE', password);
    const countSessions = async (id) => {
        const [[row]] = await db.query('SELECT count(*)::int AS total FROM ' + sessionTable + ' WHERE user_id = $id',
            { bind: { id } });
        return row.total;
    };
    async function seed({ active = false } = {}) {
        const username = 'operacional-' + randomUUID();
        return User.create({
            full_name: 'Conta sintética de acesso', email: username + '@example.invalid', username,
            role: 'recepcao', is_active: active, password_hash: active ? await hashPassword(password) : null
        });
    }

    try {
        const admin = await c.login('admin-teste').expect(200);
        const change = (user, route, data, auth = admin) => c.send('patch', '/' + user.id + '/' + route, auth, data);
        const updateRole = (user, role) => change(user, 'role', { role });
        const updateStatus = (user, action) => change(user, 'status', { action });

        await t.test('novos endpoints exigem autorização, CSRF e campos estritos, com proteção da conta admin', async () => {
            const user = await seed({ active: true });
            for (const id of ['recepcao', 'enfermagem', 'medico']) {
                const auth = await c.login(id).expect(200);
                await change(user, 'role', { role: 'medico' }, auth).expect(403);
                await change(user, 'status', { action: 'disable' }, auth).expect(403);
            }
            await updateRole(user, 'medico').unset('X-CSRF-Token').expect(403);
            await updateStatus(user, 'disable').set('Origin', 'https://example.invalid').expect(403);
            await updateRole(user, 'admin').expect(422);
            await change(user, 'role', { role: 'medico', password: 'sintético' }).expect(400);
            await change(user, 'status', { action: 'disable', is_active: true }).expect(400);
            await updateRole({ id: adminId }, 'medico').expect(403);
            await updateStatus({ id: adminId }, 'disable').expect(403);
            await updateStatus(user, 'reopen_activation').expect(409);
        });

        await t.test('mudanças revogam somente as sessões afetadas e auditam apenas mudanças efetivas', async () => {
            const user = await seed({ active: true });
            const unrelated = await c.login('medico').expect(200);
            const first = await c.login(user.username).expect(200);
            const second = await c.login(user.username).expect(200);
            await updateRole(user, 'recepcao').expect(200);
            await c.session(first).expect(200);
            assert.equal((await updateRole(user, 'medico').expect(200)).body.role, 'medico');
            await c.session(first).expect(401);
            await c.session(second).expect(401);
            const third = await c.login(user.username).expect(200);
            assert.equal(third.body.user.role, 'medico');
            assert.equal((await updateStatus(user, 'disable').expect(200)).body.status, 'disabled');
            await updateStatus(user, 'disable').expect(200);
            await c.session(third).expect(401);
            assert.equal((await updateStatus(user, 'reopen_activation').expect(200)).body.status, 'pending');
            await updateStatus(user, 'reopen_activation').expect(409);
            await c.session(admin).expect(200);
            await c.session(unrelated).expect(200);
            assert.equal((await User.scope('authentication').findByPk(user.id)).password_hash, null);
            const [history] = await db.query('SELECT actor_id, operation, details FROM ' + events + ' WHERE user_id = $id ORDER BY occurred_at',
                { bind: { id: user.id } });
            assert.ok(history.every(row => row.actor_id === adminId));
            assert.deepEqual(history.map(({ operation, details }) => [operation, details]), [
                ['user_role_changed', { before: { role: 'recepcao', status: 'active' }, after: { role: 'medico', status: 'active' } }],
                ['user_disabled', { before: { role: 'medico', status: 'active' }, after: { role: 'medico', status: 'disabled' } }],
                ['user_activation_reopened', { before: { role: 'medico', status: 'disabled' }, after: { role: 'medico', status: 'pending' } }]
            ]);
        });

        await t.test('falhas na revogação ou auditoria preservam situação, sessões e histórico', async (sub) => {
            const log = sub.mock.method(console, 'error', () => {});
            const user = await seed({ active: true });
            const active = await c.login(user.username).expect(200);
            const context = db.getQueryInterface();
            const appRole = context.quoteIdentifier('rita_test_app');
            await db.query('REVOKE DELETE ON ' + sessionTable + ' FROM ' + appRole);
            try {
                await updateStatus(user, 'disable').expect(503);
                await c.session(active).expect(200);
            } finally {
                await db.query('GRANT DELETE ON ' + sessionTable + ' TO ' + appRole);
            }
            await db.query('ALTER TABLE ' + events + ' ADD CONSTRAINT access_audit_failure_test CHECK (false) NOT VALID');
            try {
                await updateStatus(user, 'disable').expect(500);
                await c.session(active).expect(200);
            } finally {
                await db.query('ALTER TABLE ' + events + ' DROP CONSTRAINT access_audit_failure_test');
            }
            assert.equal(log.mock.callCount(), 1);
            assert.equal((await User.findByPk(user.id)).is_active, true);
            const [history] = await db.query('SELECT 1 FROM ' + events + ' WHERE user_id = $id', { bind: { id: user.id } });
            assert.deepEqual(history, []);
        });

        await t.test('login em andamento recusa revisão desatualizada mesmo se o perfil voltar ao original', async (sub) => {
            const user = await seed({ active: true });
            const checked = Promise.withResolvers();
            const resume = Promise.withResolvers();
            const verify = argon2.verify;
            sub.mock.method(argon2, 'verify', async (...args) => {
                const valid = await verify(...args);
                checked.resolve();
                await resume.promise;
                return valid;
            });
            const login = c.login(user.username).then(res => res);
            try {
                await Promise.race([checked.promise, once(AbortSignal.timeout(5000), 'abort').then(() => assert.fail('Argon2id não iniciou.'))]);
                await updateRole(user, 'enfermagem').expect(200);
                await updateRole(user, 'recepcao').expect(200);
            } finally {
                resume.resolve();
                await login;
            }
            assert.equal((await login).status, 401);
            assert.equal((await login).headers['set-cookie'], undefined);
            assert.equal(await countSessions(user.id), 0);
            await c.login(user.username).expect(200);
        });

        await t.test('ativação recusa responsável ou conta incompatível e revalida acesso observado', async () => {
            const pending = await seed();
            const observedTarget = await pendingAccount(User, pending.username);
            const observedActor = await actor();
            const hash = await hashPassword('Uma nova senha sintética');
            await assert.rejects(authenticateAdministrator(User, 'recepcao', password), { status: 403 });
            await assert.rejects(authenticateAdministrator(User, 'admin-teste', 'credencial incorreta'), { status: 403 });
            await assert.rejects(pendingAccount(User, 'medico'), { status: 409 });
            await assert.rejects(pendingAccount(User, 'admin-teste'), { status: 403 });
            await updateStatus(pending, 'disable').expect(200);
            await assert.rejects(pendingAccount(User, pending.username), { status: 409 });
            await updateStatus(pending, 'reopen_activation').expect(200);
            await assert.rejects(activateUser(User, sessions, observedActor, observedTarget, hash), { status: 409 });
            const currentTarget = await pendingAccount(User, pending.username);
            await db.query('UPDATE ' + users + ' SET role = $role WHERE id = $id', { bind: { id: adminId, role: 'medico' } });
            try {
                await assert.rejects(activateUser(User, sessions, observedActor, currentTarget, hash), { status: 403 });
            } finally {
                await db.query('UPDATE ' + users + ' SET role = $role WHERE id = $id', { bind: { id: adminId, role: 'admin' } });
            }
        });

        await t.test('ativa uma conta pendente uma só vez, sem sessão, e a senha anterior deixa de funcionar após reativação', async () => {
            const user = await seed();
            const adminAccount = await actor();
            const target = await pendingAccount(User, user.username);
            const firstPassword = 'Primeira senha sintética';
            const hash = await hashPassword(firstPassword);
            const results = await Promise.allSettled([
                activateUser(User, sessions, adminAccount, target, hash),
                activateUser(User, sessions, adminAccount, target, hash)
            ]);
            assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
            assert.equal(results.find(result => result.status === 'rejected').reason.status, 409);
            assert.equal(await countSessions(user.id), 0);
            const [history] = await db.query('SELECT actor_id, operation, details FROM ' + events + ' WHERE user_id = $id',
                { bind: { id: user.id } });
            assert.deepEqual(history, [{ actor_id: adminId, operation: 'user_activated',
                details: { before: { role: 'recepcao', status: 'pending' }, after: { role: 'recepcao', status: 'active' } } }]);
            await c.login(user.username, firstPassword).expect(200);
            await updateStatus(user, 'disable').expect(200);
            await updateStatus(user, 'reopen_activation').expect(200);
            const newPassword = 'Segunda senha sintética';
            const reopened = await pendingAccount(User, user.username);
            await activateUser(User, sessions, adminAccount, reopened, await hashPassword(newPassword));
            await c.login(user.username, firstPassword).expect(401);
            await c.login(user.username, newPassword).expect(200);
        });

        await t.test('CLI interativa solicita confirmação, oculta as duas senhas e restaura o terminal', async () => {
            await assert.rejects(main(['development', 'segredo']), /Uso:/);
            const tty = terminal();
            const user = await seed();
            const first = activateAtTerminal(User, sessions, tty.input, tty.output);
            await tty.answer('username do administrador', 'admin-teste');
            await tty.answer('Senha do administrador', password);
            await tty.answer('username da conta operacional', user.username);
            await tty.answer('Digite ATIVAR', 'ATIVAR');
            const secret = 'Senha nova da interface sintética';
            await tty.answer('\nSenha: ', secret);
            await tty.answer('Confirme a senha', secret);
            assert.equal((await first).status, 'active');
            assert.equal(tty.input.isRaw, false);
            assert.ok(!tty.transcript().includes(password) && !tty.transcript().includes(secret));
            assert.equal(await countSessions(user.id), 0);
            await c.login(user.username, secret).expect(200);

            const cancelled = terminal();
            const rejected = assert.rejects(activateAtTerminal(User, sessions, cancelled.input, cancelled.output), /interrompida/);
            await cancelled.answer('username do administrador', '\x03');
            await rejected;
            assert.equal(cancelled.input.isRaw, false);
        });

        await t.test('a reversão recusa apagar o significado dos eventos já registrados', async () => {
            await assert.rejects(accessMigration.down({ context: db.getQueryInterface() }, schema),
                (error) => error.original?.code === '23514');
        });
    } finally {
        await c.close();
    }
}

module.exports = { verifyAccess };
