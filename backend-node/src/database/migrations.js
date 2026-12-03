const { resolve } = require('node:path');
const { QueryTypes } = require('sequelize');
const { Umzug, SequelizeStorage, memoryStorage } = require('umzug');
const {
    DatabaseConfigurationError,
    loadIsolatedDatabaseEnvironment
} = require('../config/database');
const { createSequelize } = require('./sequelize');

const targets = {
    development: Object.freeze({
        file: '.env.migrations',
        database: 'rita_dev',
        username: 'rita_dev_migrator',
        applicationUser: 'rita_dev_app'
    }),
    test: Object.freeze({
        file: '.env.migrations.test',
        database: 'rita_test',
        username: 'rita_test_migrator',
        applicationUser: 'rita_test_app'
    })
};
const officialMigrations = { glob: ['*.js', { cwd: resolve(__dirname, '../../migrations') }] };

class MigrationError extends Error {}

function getMigrationTarget(environment) {
    if (!Object.hasOwn(targets, environment)) {
        throw new MigrationError('Selecione explicitamente o ambiente development ou test.');
    }
    return targets[environment];
}

function validateMigrationCommand(environment, command, name) {
    getMigrationTarget(environment);
    if (command === 'down') {
        if (environment !== 'test' || !name) {
            throw new MigrationError('A reversão exige o ambiente test e o nome da última migration aplicada.');
        }
    } else if (!['status', 'up'].includes(command) || name !== undefined) {
        throw new MigrationError('Informe status, up ou down com os argumentos previstos no README.');
    }
}

async function assertDatabaseIdentity(sequelize, target) {
    const identity = await sequelize.query(`
        SELECT current_database() AS database, session_user AS login_role,
               current_user AS active_role, rolsuper
        FROM pg_catalog.pg_roles
        WHERE rolname = current_user
    `, { type: QueryTypes.SELECT, plain: true });

    if (!identity || identity.database !== target.database || identity.login_role !== target.username
            || identity.active_role !== target.username || identity.rolsuper) {
        throw new MigrationError('A identidade efetiva da conexão PostgreSQL diverge da configuração esperada.');
    }
}

async function assertPrivateHistory(sequelize, tableName, applicationUser, transaction) {
    const history = await sequelize.query(`
        SELECT pg_catalog.pg_get_userbyid(c.relowner) = current_user AS owned,
               pg_catalog.has_table_privilege($app::name, c.oid,
                   'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
                   OR pg_catalog.has_any_column_privilege($app::name, c.oid,
                       'SELECT, INSERT, UPDATE, REFERENCES')
                   OR pg_catalog.pg_has_role($app::name, c.relowner, 'MEMBER') AS app_has_access
        FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = $table AND c.relkind = 'r'
    `, {
        bind: { app: applicationUser, table: tableName },
        type: QueryTypes.SELECT,
        plain: true,
        transaction
    });
    if (!history?.owned || history.app_has_access) {
        throw new MigrationError('O histórico deve pertencer ao migrator e ficar inacessível à aplicação.');
    }
}

async function runMigrations(sequelize, environment, target, command, {
    name,
    tableName = 'rita_migration_history',
    migrations = officialMigrations
} = {}) {
    validateMigrationCommand(environment, command, name);

    const context = sequelize.getQueryInterface();
    const historyTable = { schema: 'public', tableName };
    const storage = new SequelizeStorage({ sequelize, modelName: tableName, tableName, schema: historyTable.schema });
    const exists = await context.tableExists(historyTable);
    if (exists) {
        await assertPrivateHistory(sequelize, tableName, target.applicationUser);
    }

    const currentStorage = exists ? storage : memoryStorage();
    const options = { context, migrations, logger: undefined };
    const umzug = new Umzug({ ...options, storage: currentStorage });

    if (command === 'status') {
        return {
            executed: await currentStorage.executed(),
            pending: (await umzug.pending()).map((migration) => migration.name)
        };
    }

    if (command === 'down') {
        const executed = await currentStorage.executed();
        if (executed.at(-1) !== name) {
            throw new MigrationError('Informe o nome exato da última migration aplicada no banco de testes.');
        }
        umzug.on('reverting', ({ path }) => {
            if (path && typeof require(path).down !== 'function') {
                throw new MigrationError('A migration selecionada não define uma reversão.');
            }
        });
        return (await umzug.down({ migrations: [name] })).map((migration) => migration.name);
    }

    if (exists) {
        return (await umzug.up()).map((migration) => migration.name);
    }
    if ((await umzug.pending()).length === 0) {
        return [];
    }

    await sequelize.transaction(async (transaction) => {
        await storage.model.sync({ transaction });
        const table = context.queryGenerator.quoteTable(historyTable);
        const application = context.quoteIdentifier(target.applicationUser);
        await sequelize.query(`REVOKE ALL PRIVILEGES ON TABLE ${table} FROM PUBLIC, ${application}`, { transaction });
        await assertPrivateHistory(sequelize, tableName, target.applicationUser, transaction);
    });

    const initialized = new Umzug({ ...options, storage });
    return (await initialized.up()).map((migration) => migration.name);
}

async function withMigrationDatabase(environment, operation, { readOnly = false } = {}) {
    const target = getMigrationTarget(environment);
    const sequelize = createSequelize(loadIsolatedDatabaseEnvironment(target));

    try {
        sequelize.beforeConnect((config) => {
            config.dialectOptions = { connectionTimeoutMillis: 5000 };
            if (readOnly) {
                config.dialectOptions.options = '-c default_transaction_read_only=on';
            }
        });
        await assertDatabaseIdentity(sequelize, target);
        const run = (command, options) => runMigrations(sequelize, environment, target, command, options);
        return await operation({ sequelize, target, run });
    } finally {
        await sequelize.close();
    }
}

function describeMigrationError(error) {
    if (error instanceof DatabaseConfigurationError || error instanceof MigrationError) {
        return error.message;
    }
    const cause = error?.cause ?? error;
    const code = cause?.original?.code ?? cause?.code;
    const knownCodes = ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH',
        'EACCES', 'EPERM', '28P01', '28000', '3D000', '42501', '42P07', '25006'];
    const detail = knownCodes.includes(code) ? ` (${code})` : '';
    return `Falha ao executar o comando de migrations${detail}. Verifique a conexão, o estado e as permissões.`;
}

module.exports = {
    assertDatabaseIdentity,
    describeMigrationError,
    getMigrationTarget,
    validateMigrationCommand,
    withMigrationDatabase
};
