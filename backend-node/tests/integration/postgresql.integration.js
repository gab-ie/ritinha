const assert = require('node:assert/strict');
const { test } = require('node:test');
const { QueryTypes } = require('sequelize');
const { loadIsolatedDatabaseEnvironment } = require('../../src/config/database');
const { createSequelize } = require('../../src/database/sequelize');

const testDatabase = 'rita_test';
const testUser = 'rita_test_app';

async function databaseOperation(action, operation) {
    try {
        return await operation();
    } catch (error) {
        const code = error.original?.code ?? error.code;
        const knownCodes = ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENOTFOUND',
            'EACCES', 'EPERM', '28P01', '28000', '3D000', '42501'];
        const detail = knownCodes.includes(code) ? ` (${code})` : '';
        throw new Error(`Falha ao ${action} no PostgreSQL de teste${detail}.`);
    }
}

test('autentica o Sequelize no PostgreSQL de teste', async (t) => {
    const sequelize = createSequelize(loadIsolatedDatabaseEnvironment({
        file: '.env.test',
        database: testDatabase,
        username: testUser
    }));
    sequelize.beforeConnect((config) => {
        config.dialectOptions = {
            options: '-c default_transaction_read_only=on',
            connectionTimeoutMillis: 5000,
            query_timeout: 5000
        };
    });
    const select = (sql) => databaseOperation('executar uma consulta de leitura',
        () => sequelize.query(sql, { type: QueryTypes.SELECT, plain: true }));

    try {
        await databaseOperation('autenticar', () => sequelize.authenticate());

        await t.test('confirma o banco e os usuários efetivos da conexão', async (t) => {
            const identity = await select(
                'SELECT current_database() AS database, session_user AS login_role, current_user AS active_role'
            );
            assert.ok(identity?.database === testDatabase, 'Banco conectado fora do ambiente de teste.');
            assert.ok(identity.login_role === testUser && identity.active_role === testUser,
                'Usuário autenticado ou papel ativo diferente do esperado.');

            await t.test('executa uma consulta simples em uma sessão somente leitura', async () => {
                const result = await select("SELECT 1 AS value, current_setting('transaction_read_only') = 'on' AS read_only");
                assert.deepEqual(result, { value: 1, read_only: true });
            });

            await t.test('confere os privilégios da aplicação sem executar DDL', async () => {
                const privileges = await select(`
                    SELECT
                        has_database_privilege(current_database(), 'CONNECT') AS can_connect,
                        has_database_privilege(current_database(), 'CREATE') AS can_create_schema,
                        has_schema_privilege('public', 'USAGE') AS can_use_public,
                        has_schema_privilege('public', 'CREATE') AS can_create_in_public,
                        rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls AS elevated
                    FROM pg_catalog.pg_roles
                    WHERE rolname = current_user
                `);
                assert.deepEqual(privileges, {
                    can_connect: true,
                    can_create_schema: false,
                    can_use_public: true,
                    can_create_in_public: false,
                    elevated: false
                });
            });
        });
    } finally {
        await databaseOperation('encerrar as conexões', () => sequelize.close());
    }

    await t.test('recusa novas consultas após encerrar o pool', async () => {
        await assert.rejects(() => sequelize.authenticate(), (error) => {
            assert.ok(error.message === 'ConnectionManager.getConnection was called after the connection manager was closed!',
                'A consulta deve ser recusada pelo gerenciador de conexões encerrado.');
            return true;
        });
    });
});
