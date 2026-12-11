const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { QueryTypes } = require('sequelize');
const { loadIsolatedDatabaseEnvironment } = require('../../src/config/database');
const { createSequelize } = require('../../src/database/sequelize');
const { assertDatabaseIdentity, describeMigrationError, withMigrationDatabase } = require('../../src/database/migrations');
const { defineUser } = require('../../src/models/user');
const migrationName = '20261206000000-create-users.js';
const migration = require(`../../migrations/${migrationName}`);
const management = require('../../migrations/20261208000000-add-user-management');
const access = require('../../migrations/20261208010000-add-user-access-management');

const publicFields = ['id', 'full_name', 'email', 'username', 'role', 'is_active', 'created_at', 'updated_at'];

function pgError(expected) {
    return (error) => {
        for (const [key, value] of Object.entries(expected)) {
            assert.equal(error.original?.[key], value, `Campo ${key} do erro PostgreSQL`);
        }
        return true;
    };
}

async function verifyUsers(t, app, schema, history) {
    const User = defineUser(app).schema(schema);
    const table = app.getQueryInterface().queryGenerator.quoteTable(User.getTableName());
    const select = (sql, bind) => app.query(sql, { type: QueryTypes.SELECT, bind });
    const insert = async (changes = {}) => {
        const values = { full_name: 'Pessoa de Teste', email: `${randomUUID()}@example.invalid`, role: 'recepcao', ...changes };
        const columns = Object.keys(values);
        const binds = columns.map((key) => `$${key}`);
        const [row] = await select(`INSERT INTO ${table} (${columns.join(', ')})
            VALUES (${binds.join(', ')}) RETURNING ${publicFields.join(', ')}`, values);
        return row;
    };

    await t.test('o modelo corresponde às colunas, tipos, nulabilidade, chave e padrões PostgreSQL', async () => {
        const columns = await select(`
            SELECT a.attname, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS required,
                   pg_get_expr(d.adbin, d.adrelid) AS default_value
            FROM pg_catalog.pg_attribute a
            LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
            WHERE a.attrelid = $table::regclass AND a.attnum > 0 AND NOT a.attisdropped
            ORDER BY a.attnum
        `, { table });
        const attributes = User.getAttributes();
        assert.deepEqual(columns.map((column) => column.attname), Object.keys(attributes));
        for (const column of columns) {
            const attribute = attributes[column.attname];
            assert.equal(attribute.field, column.attname);
            assert.equal(attribute.type.toSql(), column.type.toUpperCase().replace('CHARACTER VARYING', 'VARCHAR'));
            assert.equal(attribute.allowNull, !column.required);
        }
        assert.deepEqual(columns.map((column) => column.default_value),
            ['gen_random_uuid()', null, null, null, null, 'false', null, 'CURRENT_TIMESTAMP', 'CURRENT_TIMESTAMP',
                null, null, null, null, '0']);
        assert.deepEqual(User.primaryKeyAttributes, ['id']);
        assert.deepEqual(await select(`SELECT pg_get_constraintdef(oid) AS definition FROM pg_catalog.pg_constraint
            WHERE conrelid = $table::regclass AND contype = 'p'`, { table }), [{ definition: 'PRIMARY KEY (id)' }]);
    });

    await t.test('INSERT sem ID gera UUIDs no PostgreSQL e aceita vários usernames nulos', async () => {
        const first = await insert();
        const second = await insert();
        for (const row of [first, second]) {
            assert.match(row.id, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i);
            assert.equal(row.username, null);
            assert.equal(row.is_active, false);
            assert.ok(row.created_at instanceof Date && row.updated_at instanceof Date);
        }
        assert.notEqual(first.id, second.id);
    });

    await t.test('normaliza INSERT e UPDATE e reserva identificadores de contas inativas', async () => {
        const account = await insert({ email: '\t PESSOA@Example.INVALID ', username: ' Equipe\n' });
        assert.equal(account.email, 'pessoa@example.invalid');
        assert.equal(account.username, 'equipe');
        assert.equal(account.is_active, false);
        for (const [field, value] of [['email', ' PESSOA@example.invalid '], ['username', ' EqUiPe ']]) {
            const violation = pgError({ code: '23505', constraint: `users_${field}_key` });
            await assert.rejects(() => insert({ [field]: value }), violation);
            const other = await insert();
            await assert.rejects(() => app.query(`UPDATE ${table} SET ${field} = $value WHERE id = $id`,
                { bind: { value, id: other.id } }), violation);
        }
    });

    await t.test('CHECKs e NOT NULL recusam identificadores, perfis e credenciais inválidos', async () => {
        for (const [changes, constraint] of [
            [{ full_name: '' }, 'users_full_name_check'], [{ full_name: ' \t ' }, 'users_full_name_check'],
            [{ email: '  ' }, 'users_email_check'], [{ email: 'sem-arroba' }, 'users_email_check'],
            [{ username: '\t ' }, 'users_username_check'], [{ username: 'nome@local' }, 'users_username_check'],
            [{ role: 'ADMIN' }, 'users_role_check'], [{ role: '' }, 'users_role_check'],
            [{ password_hash: '' }, 'users_password_hash_check'], [{ password_hash: ' \n' }, 'users_password_hash_check'],
            [{ is_active: true }, 'users_active_password_check']
        ]) {
            await assert.rejects(() => insert(changes), pgError({ code: '23514', constraint }));
        }
        for (const field of ['id', 'full_name', 'email', 'role', 'is_active', 'created_at', 'updated_at']) {
            await assert.rejects(() => insert({ [field]: null }), pgError({ code: '23502', column: field }));
        }
        for (const changes of [{ email: `${'a'.repeat(250)}@test` }, { username: 'u'.repeat(65) }]) {
            await assert.rejects(() => insert(changes), pgError({ code: '22001' }));
        }
        for (const role of ['recepcao', 'enfermagem', 'medico', 'admin']) {
            assert.equal((await insert({ role })).role, role);
        }
        const inactive = await insert();
        await assert.rejects(() => app.query(`UPDATE ${table} SET is_active = true WHERE id = $id`,
            { bind: { id: inactive.id } }), pgError({ code: '23514', constraint: 'users_active_password_check' }));
    });

    await t.test('a aplicação cria, lê e atualiza pelo modelo com projeções públicas sem hash', async () => {
        const created = await User.create({
            full_name: 'Profissional de Teste', email: ' ORM@example.invalid ', role: 'medico',
            is_active: true, password_hash: 'hash-sintético'
        });
        assert.equal(created.email, 'orm@example.invalid');
        assert.equal(created.password_hash, 'hash-sintético');
        assert.deepEqual(Object.keys(created.toPublic()).sort(), [...publicFields].sort());
        assert.doesNotMatch(JSON.stringify(created), /password_hash|hash-sintético/);
        const updated = await created.update({ username: ' NomeNovo ' });
        assert.equal(updated.username, 'nomenovo');
        const unscoped = await User.unscoped().findByPk(created.id);
        assert.equal(unscoped.password_hash, 'hash-sintético');
        for (const row of [created.toPublic(), created.toJSON(), unscoped.toPublic(), JSON.parse(JSON.stringify(unscoped)),
            await User.findByPk(created.id, { raw: true }), await User.scope('public').findByPk(created.id, { raw: true })]) {
            assert.deepEqual(Object.keys(row).sort(), [...publicFields].sort());
            assert.equal(row.id, created.id);
        }
        await assert.rejects(() => app.query(`UPDATE ${table} SET password_hash = NULL WHERE id = $id`,
            { bind: { id: created.id } }), pgError({ code: '23514', constraint: 'users_active_password_check' }));
    });

    await t.test('a aplicação não pode excluir, truncar, alterar a estrutura ou ler o histórico', async () => {
        for (const sql of [`DELETE FROM ${table} WHERE false`, `TRUNCATE TABLE ${table}`,
            `ALTER TABLE ${table} ADD COLUMN proibida INTEGER`, `SELECT name FROM ${history}`]) {
            await assert.rejects(() => app.transaction(async (transaction) => {
                await app.query(sql, { transaction });
                assert.fail('A operação deveria ter sido recusada pelo PostgreSQL.');
            }), pgError({ code: '42501' }));
        }
        assert.deepEqual(await select(`SELECT has_table_privilege(current_user, $table, 'REFERENCES, TRIGGER, MAINTAIN')
            AS extra`, { table }), [{ extra: false }]);
    });
}

test('Umzug aplica e reverte a migration de usuários em esquema exclusivo de rita_test', async (t) => {
    await withMigrationDatabase('test', async ({ sequelize, target, run }) => {
        const suffix = randomUUID().replaceAll('-', '');
        const schema = `rita_users_${suffix}`;
        const tableName = `rita_users_history_${suffix}`;
        const history = `public.${tableName}`;
        const context = sequelize.getQueryInterface();
        const applicationTarget = { file: '.env.test', database: target.database, username: target.applicationUser };
        const app = createSequelize(loadIsolatedDatabaseEnvironment(applicationTarget));
        let applied = false;
        const options = { tableName, migrations: [{
            name: migrationName,
            async up(params) {
                await migration.up(params, schema);
                applied = true;
            },
            async down(params) {
                await migration.down(params, schema);
                applied = false;
            }
        }] };
        try {
            await assertDatabaseIdentity(app, applicationTarget);
            assert.equal(await context.tableExists({ schema: 'public', tableName }), false);
            await sequelize.query(`CREATE SCHEMA ${schema}`);
            try {
                await sequelize.query(`GRANT USAGE ON SCHEMA ${schema} TO ${context.quoteIdentifier(target.applicationUser)}`);
                assert.deepEqual(await run('up', options), [migrationName]);
                assert.deepEqual(await run('status', options), { executed: [migrationName], pending: [] });
                await management.up({ context }, schema);
                try {
                    await access.up({ context }, schema);
                    try {
                        await verifyUsers(t, app, schema, history);
                    } finally {
                        await access.down({ context }, schema);
                    }
                } finally {
                    await management.down({ context }, schema);
                }
                assert.deepEqual(await run('down', { ...options, name: migrationName }), [migrationName]);
                assert.equal(await context.tableExists({ schema, tableName: 'users' }), false);
                assert.deepEqual(await run('status', options), { executed: [], pending: [migrationName] });
                await t.test('uma colisão reverte o DDL e preserva a função preexistente', async () => {
                    const existing = `${schema}.rita_normalize_user_identifiers()`;
                    await sequelize.query(`CREATE FUNCTION ${existing} RETURNS int LANGUAGE sql RETURN 17`);
                    try {
                        await assert.rejects(() => run('up', options), (error) => pgError({ code: '42723' })(error.cause));
                        assert.equal(await context.tableExists({ schema, tableName: 'users' }), false);
                        assert.deepEqual(await sequelize.query(`SELECT ${existing} AS value`, { type: QueryTypes.SELECT }),
                            [{ value: 17 }]);
                        assert.deepEqual(await run('status', options), { executed: [], pending: [migrationName] });
                    } finally {
                        await sequelize.query(`DROP FUNCTION ${existing} RESTRICT`);
                    }
                });
            } finally {
                if (applied) await migration.down({ context }, schema);
                await sequelize.query(`DROP TABLE IF EXISTS ${history} RESTRICT`);
                await sequelize.query(`DROP SCHEMA ${schema} RESTRICT`);
            }
        } finally {
            await app.close();
        }
    }).catch((error) => {
        if (error instanceof assert.AssertionError) throw error;
        throw new Error(describeMigrationError(error));
    });
});
