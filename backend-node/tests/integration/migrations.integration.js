const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { QueryTypes } = require('sequelize');
const { loadIsolatedDatabaseEnvironment } = require('../../src/config/database');
const { createSequelize } = require('../../src/database/sequelize');
const { assertDatabaseIdentity, describeMigrationError, withMigrationDatabase } = require('../../src/database/migrations');
const { createProbeMigration } = require('../fixtures/migrations/create-probe');

async function sanitized(operation) {
    try {
        return await operation();
    } catch (error) {
        if (error instanceof assert.AssertionError) {
            throw error;
        }
        throw new Error(describeMigrationError(error));
    }
}

async function assertClosed(sequelize) {
    await assert.rejects(() => sequelize.authenticate(), (error) => {
        assert.ok(error.message === 'ConnectionManager.getConnection was called after the connection manager was closed!',
            'O gerenciador de conexões deve estar encerrado.');
        return true;
    });
}

async function assertPermissionDenied(sequelize, sql) {
    await assert.rejects(() => sequelize.transaction(async (transaction) => {
        await sequelize.query(sql, { transaction });
        // Se a operação for permitida, a transação ainda será revertida.
        throw new Error('O PostgreSQL permitiu uma operação que deveria ser recusada.');
    }), (error) => {
        assert.ok(error.original?.code === '42501', 'O PostgreSQL deve rejeitar a operação por falta de privilégio.');
        return true;
    });
}

async function verifyApplicationPermissions(target, probeTable, historyTable) {
    const applicationTarget = { file: '.env.test', database: target.database, username: target.applicationUser };
    const application = createSequelize(loadIsolatedDatabaseEnvironment(applicationTarget));
    try {
        await assertDatabaseIdentity(application, applicationTarget);
        const { queryGenerator } = application.getQueryInterface();
        const probe = queryGenerator.quoteTable(probeTable);
        const history = queryGenerator.quoteTable(historyTable);

        assert.deepEqual(await application.query(`SELECT id FROM ${probe}`, { type: QueryTypes.SELECT }), []);
        await assertPermissionDenied(application, `ALTER TABLE ${probe} ADD COLUMN denial_probe INTEGER`);
        await assertPermissionDenied(application, `SELECT name FROM ${history}`);
        await assertPermissionDenied(application, `INSERT INTO ${history} (name) VALUES ('denied-probe.js')`);
        await assertPermissionDenied(application, `DELETE FROM ${history} WHERE name = 'create-probe.js'`);
    } finally {
        await application.close();
    }
    await assertClosed(application);
}

test('Umzug aplica, registra e reverte somente a migration isolada em rita_test', async () => {
    const suffix = randomUUID().replace(/-/g, '');
    const probeTable = { schema: 'public', tableName: `rita_umzug_probe_${suffix}` };
    const historyTable = { schema: 'public', tableName: `rita_umzug_history_${suffix}` };
    let connection;

    await sanitized(() => withMigrationDatabase('test', async ({ sequelize, target, run }) => {
        connection = sequelize;
        const context = sequelize.getQueryInterface();
        assert.equal(await context.tableExists(probeTable), false);
        assert.equal(await context.tableExists(historyTable), false);

        const fixture = createProbeMigration(probeTable, target.applicationUser);
        const options = { migrations: [fixture], tableName: historyTable.tableName };
        const names = [fixture.name];

        try {
            assert.deepEqual(await run('status', options), { executed: [], pending: names });
            assert.equal(await context.tableExists(historyTable), false, 'Consultar o estado não deve criar histórico.');

            assert.deepEqual(await run('up', options), names);
            assert.equal(await context.tableExists(probeTable), true);
            const history = context.queryGenerator.quoteTable(historyTable);
            assert.deepEqual(await sequelize.query(`SELECT name FROM ${history}`, { type: QueryTypes.SELECT }),
                [{ name: fixture.name }]);
            const status = await withMigrationDatabase('test',
                ({ run: read }) => read('status', options), { readOnly: true });
            assert.deepEqual(status, { executed: names, pending: [] });
            assert.deepEqual(await run('up', options), []);

            await verifyApplicationPermissions(target, probeTable, historyTable);

            await assert.rejects(() => run('down', { ...options, name: 'outra.js' }), (error) => {
                assert.match(describeMigrationError(error), /nome exato da última migration/);
                return true;
            });
            assert.deepEqual(await run('down', { ...options, name: fixture.name }), names);
            assert.equal(await context.tableExists(probeTable), false);
            assert.deepEqual(await run('status', options), { executed: [], pending: names });
        } finally {
            try {
                if (fixture.created) {
                    await fixture.down({ context });
                }
            } finally {
                if (await context.tableExists(historyTable)) {
                    await context.dropTable(historyTable, { cascade: false });
                }
            }
        }

        assert.equal(await context.tableExists(historyTable), false);
    }));

    await assertClosed(connection);
});

test('o executor encerra o pool mesmo quando a operação falha', async () => {
    let connection;
    const failure = new Error('falha sintética do executor');

    await assert.rejects(() => withMigrationDatabase('test', ({ sequelize }) => {
        connection = sequelize;
        throw failure;
    }, { readOnly: true }), (error) => {
        assert.ok(error === failure, describeMigrationError(error));
        return true;
    });
    await assertClosed(connection);
});
