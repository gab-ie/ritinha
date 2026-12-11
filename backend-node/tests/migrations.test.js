const assert = require('node:assert/strict');
const { test } = require('node:test');
const { validateIsolatedDatabaseEnvironment } = require('../src/config/database');
const {
    assertDatabaseIdentity,
    describeMigrationError,
    getMigrationTarget,
    validateMigrationCommand
} = require('../src/database/migrations');

const target = getMigrationTarget('test');
const testEnvironment = {
    DB_HOST: 'postgres.example.invalid',
    DB_PORT: '5432',
    DB_NAME: target.database,
    DB_USER: target.username,
    DB_PASSWORD: '  senha-sintética  '
};

test('migrations identifica explicitamente os destinos e os arquivos privados', () => {
    const development = getMigrationTarget('development');
    assert.deepEqual(development, {
        file: '.env.migrations',
        database: 'rita_dev',
        username: 'rita_dev_migrator',
        applicationUser: 'rita_dev_app'
    });
    assert.deepEqual(target, {
        file: '.env.migrations.test',
        database: 'rita_test',
        username: 'rita_test_migrator',
        applicationUser: 'rita_test_app'
    });
    for (const environment of [undefined, '', 'production', 'constructor']) {
        assert.throws(() => getMigrationTarget(environment), /Selecione explicitamente o ambiente/);
    }
});

test('migrations rejeita banco ou usuário fora do par esperado', () => {
    for (const settings of [
        {},
        { ...testEnvironment, DB_NAME: 'rita_dev' },
        { ...testEnvironment, DB_USER: 'rita_test_app' },
        { ...testEnvironment, DB_USER: 'postgres' }
    ]) {
        assert.throws(() => validateIsolatedDatabaseEnvironment(settings, target, {}),
            /deve indicar exclusivamente o banco rita_test e o usuário rita_test_migrator/);
    }
});

test('migrations rejeita configurações divergentes herdadas e preserva a senha do arquivo', () => {
    for (const [key, value] of [
        ['DB_NAME', 'rita_dev'],
        ['DB_PASSWORD', 'outra-senha-sintética'],
        ['PGUSER', 'rita_test_app'],
        ['PGHOST', 'outro-host.example.invalid']
    ]) {
        assert.throws(() => validateIsolatedDatabaseEnvironment(testEnvironment, target, { [key]: value }),
            { message: `A variável herdada ${key} diverge de .env.migrations.test.` });
    }
    assert.throws(() => validateIsolatedDatabaseEnvironment(testEnvironment, target, { PGOPTIONS: '-c role=postgres' }),
        /Remova a opção herdada PGOPTIONS/);
    const config = validateIsolatedDatabaseEnvironment(testEnvironment, target, { DB_NAME: 'rita_test' });
    assert.equal(config.DB_PASSWORD, testEnvironment.DB_PASSWORD);
});

test('migrations só aceita um down explícito e nomeado em teste', () => {
    assert.doesNotThrow(() => validateMigrationCommand('development', 'status'));
    assert.doesNotThrow(() => validateMigrationCommand('development', 'up'));
    assert.doesNotThrow(() => validateMigrationCommand('test', 'down', 'uma-migration.js'));
    assert.throws(() => validateMigrationCommand('development', 'down', 'uma-migration.js'), /reversão exige/);
    assert.throws(() => validateMigrationCommand('test', 'down'), /reversão exige/);
    assert.throws(() => validateMigrationCommand('test', 'reset'), /Informe status, up ou down/);
    assert.throws(() => validateMigrationCommand('test', 'up', 'uma-migration.js'), /Informe status, up ou down/);
});

test('migrations exige banco, usuário autenticado e papel ativo corretos após conectar', async () => {
    const expected = { database: target.database, login_role: target.username, active_role: target.username, rolsuper: false };
    await assertDatabaseIdentity({ query: async () => expected }, target);
    for (const row of [
        { ...expected, database: 'rita_dev' },
        { ...expected, login_role: 'rita_test_app' },
        { ...expected, active_role: 'rita_test_app' },
        { ...expected, rolsuper: true }
    ]) {
        await assert.rejects(() => assertDatabaseIdentity({ query: async () => row }, target),
            /identidade efetiva da conexão PostgreSQL diverge/);
    }
});

test('diagnóstico de migrations omite mensagens e parâmetros originais', () => {
    const error = new Error('senha-sintética');
    error.original = { code: '28P01', message: 'credencial-sintética' };

    const diagnostic = describeMigrationError(error);
    assert.match(diagnostic, /28P01/);
    assert.doesNotMatch(diagnostic, /sintética/);
});
