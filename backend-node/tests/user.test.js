const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createSequelize } = require('../src/database/sequelize');
const { defineUser } = require('../src/models/user');

test('User usa a instância fornecida e projeta apenas os campos públicos mesmo antes de salvar', async (t) => {
    const sequelize = createSequelize({
        DB_HOST: 'postgres.example.invalid', DB_PORT: '5432', DB_NAME: 'rita_test',
        DB_USER: 'rita_test_app', DB_PASSWORD: 'credencial-sintética'
    });
    t.after(() => sequelize.close());
    const User = defineUser(sequelize);
    assert.equal(User.getTableName().schema, 'public');
    assert.equal(User.getTableName().tableName, 'users');

    const user = User.build({ email: 'teste@example.invalid', password_hash: 'hash-sintético' });
    user.setDataValue('campo_interno', 'privado');
    assert.equal(user.getDataValue('password_hash'), 'hash-sintético');
    const projection = user.toPublic();
    assert.equal(projection.email, user.email);
    assert.equal(Object.hasOwn(projection, 'password_hash'), false);
    assert.equal(Object.hasOwn(projection, 'campo_interno'), false);
    assert.deepEqual(user.toJSON(), projection);
    assert.doesNotMatch(JSON.stringify(user), /hash-sintético|campo_interno/);
    assert.equal(sequelize.connectionManager.pool.size, 0);
});
