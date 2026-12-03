const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readDatabaseConfig } = require('../src/config/database');
const { createSequelize } = require('../src/database/sequelize');

const validEnvironment = {
    DB_HOST: 'postgres.example.invalid',
    DB_PORT: '5432',
    DB_NAME: 'rita_unit',
    DB_USER: 'rita_unit_app',
    DB_PASSWORD: '  senha-sintética#:@  '
};

test('configuração PostgreSQL preserva a senha e converte a porta', () => {
    assert.deepEqual(readDatabaseConfig(validEnvironment), {
        host: validEnvironment.DB_HOST,
        port: 5432,
        database: validEnvironment.DB_NAME,
        username: validEnvironment.DB_USER,
        password: validEnvironment.DB_PASSWORD
    });
    assert.equal(readDatabaseConfig({ ...validEnvironment, DB_PASSWORD: '  ' }).password, '  ');
});

test('configuração PostgreSQL exige todas as variáveis sem adotar valores padrão', () => {
    for (const name of Object.keys(validEnvironment)) {
        for (const value of [undefined, '', null, 5432]) {
            assert.throws(() => readDatabaseConfig({ ...validEnvironment, [name]: value }),
                { message: new RegExp(`^${name} `) });
        }
    }
});

test('configuração PostgreSQL rejeita identificadores vazios e o usuário postgres', () => {
    for (const name of ['DB_HOST', 'DB_NAME', 'DB_USER']) {
        assert.throws(() => readDatabaseConfig({ ...validEnvironment, [name]: '  ' }),
            { message: new RegExp(`^${name} `) });
    }
    assert.throws(() => readDatabaseConfig({ ...validEnvironment, DB_USER: 'postgres' }),
        { message: /^DB_USER deve identificar um usuário técnico/ });
});

test('DB_PORT aceita dígitos decimais e os limites válidos', () => {
    for (const [input, expected] of [['1', 1], ['05432', 5432], ['65535', 65535]]) {
        assert.equal(readDatabaseConfig({ ...validEnvironment, DB_PORT: input }).port, expected);
    }
});

test('DB_PORT rejeita portas fora da faixa e formatos não decimais', () => {
    for (const input of ['0', '65536', '-1', '+5432', '12.5', '0x1538', '5e3', ' 5432', '5432\n']) {
        assert.throws(() => readDatabaseConfig({ ...validEnvironment, DB_PORT: input }),
            { message: /^DB_PORT / });
    }
});

test('fábrica Sequelize configura PostgreSQL e logging sem abrir conexão', async (t) => {
    const sequelize = createSequelize(validEnvironment);
    t.after(() => sequelize.close());

    assert.equal(sequelize.getDialect(), 'postgres');
    assert.equal(sequelize.options.logging, false);
    assert.equal(sequelize.config.password, validEnvironment.DB_PASSWORD);
    assert.equal(sequelize.connectionManager.pool.size, 0);
});
