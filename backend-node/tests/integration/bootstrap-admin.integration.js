const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { QueryTypes } = require('sequelize');
const { withApplicationDatabase } = require('../../src/database/sequelize');
const { withMigrationDatabase, describeMigrationError } = require('../../src/database/migrations');
const { defineUser } = require('../../src/models/user');
const { hashPassword, verifyPassword } = require('../../src/services/passwords');
const { provisionFirstAdmin, BootstrapError } = require('../../src/services/bootstrap-admin');
const migration = require('../../migrations/20261206000000-create-users');
const management = require('../../migrations/20261208000000-add-user-management');
const access = require('../../migrations/20261208010000-add-user-access-management');

async function verifyProvisioning(t, User) {
    const password = `sintética ${randomUUID()}`;
    const passwordHash = await hashPassword(password);
    const details = { fullName: 'Pessoa Sintética', email: ' ADMIN@Example.invalid ', username: '', passwordHash };
    const create = (changes = {}, signal) => provisionFirstAdmin(User, 'test', { ...details, ...changes }, signal);
    const other = await User.create({ full_name: 'Recepção Sintética', email: 'recepcao@example.invalid', role: 'recepcao' });

    await t.test('colisão de identificador não promove, sobrescreve ou reativa a conta existente', async () => {
        await assert.rejects(() => create({ email: other.email }), { message: 'E-mail ou username já cadastrado.' });
        await other.reload();
        assert.equal(other.role, 'recepcao');
        assert.equal(other.is_active, false);
        assert.equal(other.full_name, 'Recepção Sintética');
    });

    await t.test('interrupção durante a gravação reverte a criação', async () => {
        const controller = new AbortController();
        User.afterCreate('interromper', () => controller.abort(new BootstrapError('Interrompido no teste.')));
        try {
            await assert.rejects(() => create({}, controller.signal), /Interrompido no teste/);
            assert.equal(await User.count({ where: { role: 'admin' } }), 0);
        } finally {
            User.removeHook('afterCreate', 'interromper');
        }
    });

    await t.test('duas transações aguardam o bloqueio e somente uma cria o primeiro administrador', async () => {
        const db = User.sequelize;
        const table = db.getQueryInterface().queryGenerator.quoteTable(User.getTableName());
        let attempts;
        let results;
        try {
            await db.transaction(async (transaction) => {
                await db.query(`LOCK TABLE ${table} IN SHARE ROW EXCLUSIVE MODE`, { transaction });
                attempts = Promise.allSettled([create(), create({ email: 'segundo@example.invalid' })]);
                const deadline = Date.now() + 5000;
                while (true) {
                    const { waiting } = await db.query(`SELECT count(*)::int AS waiting FROM pg_catalog.pg_locks
                        WHERE relation = $table::regclass AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
                          AND mode = 'ShareRowExclusiveLock' AND NOT granted`,
                    { bind: { table }, type: QueryTypes.SELECT, plain: true, transaction });
                    if (waiting === 2) break;
                    assert.ok(Date.now() < deadline, 'As duas operações devem disputar o bloqueio da mesma tabela.');
                    await delay(20);
                }
            });
        } finally {
            results = await attempts;
        }
        assert.deepEqual(results.map((result) => result.status).sort(), ['fulfilled', 'rejected']);
        assert.match(results.find((result) => result.status === 'rejected').reason.message, /Já existe/);
        const admin = results.find((result) => result.status === 'fulfilled').value;
        assert.equal(admin.role, 'admin');
        assert.equal(admin.is_active, true);
        assert.equal(admin.username, null);
        assert.ok(['admin@example.invalid', 'segundo@example.invalid'].includes(admin.email));
        const stored = await User.unscoped().findByPk(admin.id);
        assert.equal(await verifyPassword(stored.password_hash, password), true);
        for (const projection of [admin, stored.toPublic(), stored.toJSON(), await User.findByPk(admin.id, { raw: true })]) {
            assert.equal(Object.hasOwn(projection, 'password_hash'), false);
            assert.equal(Object.hasOwn(projection, 'password'), false);
            assert.ok(!JSON.stringify(projection).includes(password) && !JSON.stringify(projection).includes(passwordHash));
        }
        assert.equal(await User.count({ where: { role: 'admin' } }), 1);
    });

    await t.test('administrador ativo ou inativo impede uma nova execução', async () => {
        await assert.rejects(() => create(), /Já existe uma conta administrativa/);
        const admin = await User.findOne({ where: { role: 'admin' } });
        await admin.update({ is_active: false, disabled_at: new Date() });
        await assert.rejects(() => create(), /Já existe uma conta administrativa/);
        assert.equal((await admin.reload()).is_active, false);
        assert.equal(await User.count(), 2);
    });
}

test('provisionamento usa a conta de aplicação em esquema exclusivo de rita_test', async (t) => {
    await withMigrationDatabase('test', async ({ sequelize, target }) => {
        const context = sequelize.getQueryInterface();
        const schema = `rita_bootstrap_${randomUUID().replaceAll('-', '')}`;
        await sequelize.query(`CREATE SCHEMA ${schema}`);
        try {
            await sequelize.query(`GRANT USAGE ON SCHEMA ${schema} TO ${context.quoteIdentifier(target.applicationUser)}`);
            await migration.up({ context }, schema);
            try {
                await management.up({ context }, schema);
                try {
                    await access.up({ context }, schema);
                    try {
                        let pool;
                        await withApplicationDatabase('test', async (app) => {
                            pool = app.sequelize;
                            assert.equal(app.target.username, 'rita_test_app');
                            await verifyProvisioning(t, defineUser(pool).schema(schema));
                        });
                        await assert.rejects(() => pool.authenticate(), /closed/i);
                    } finally {
                        await access.down({ context }, schema);
                    }
                } finally {
                    await management.down({ context }, schema);
                }
            } finally {
                await migration.down({ context }, schema);
            }
        } finally {
            await sequelize.query(`DROP SCHEMA ${schema} RESTRICT`);
        }
    }).catch((error) => {
        if (error instanceof assert.AssertionError) throw error;
        throw new Error(describeMigrationError(error));
    });
});

test('a conexão de aplicação também é encerrada quando a operação falha', async () => {
    let pool;
    const failure = new BootstrapError('Falha sintética.');
    await assert.rejects(() => withApplicationDatabase('test', ({ sequelize }) => {
        pool = sequelize;
        throw failure;
    }), (error) => error === failure);
    await assert.rejects(() => pool.authenticate(), /closed/i);
});
