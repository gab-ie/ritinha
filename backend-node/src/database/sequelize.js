const { Sequelize, QueryTypes } = require('sequelize');
const { DatabaseConfigurationError, readDatabaseConfig, loadIsolatedDatabaseEnvironment } = require('../config/database');

function createSequelize(environment) {
    return new Sequelize({
        ...readDatabaseConfig(environment),
        dialect: 'postgres',
        logging: false
    });
}

async function assertDatabaseIdentity(sequelize, target, transaction) {
    const identity = await sequelize.query(`
        SELECT current_database() AS database, session_user AS login_role,
               current_user AS active_role, rolsuper
        FROM pg_catalog.pg_roles
        WHERE rolname = current_user
    `, { type: QueryTypes.SELECT, plain: true, transaction });

    if (!identity || identity.database !== target.database || identity.login_role !== target.username
            || identity.active_role !== target.username || identity.rolsuper) {
        throw new DatabaseConfigurationError('A identidade efetiva da conexão PostgreSQL diverge da configuração esperada.');
    }
}

function getApplicationTarget(environment) {
    const targets = {
        development: { file: '.env', database: 'rita_dev', username: 'rita_dev_app' },
        test: { file: '.env.test', database: 'rita_test', username: 'rita_test_app' }
    };
    if (!Object.hasOwn(targets, environment)) {
        throw new DatabaseConfigurationError('Selecione o ambiente development ou test.');
    }
    return targets[environment];
}

async function withApplicationDatabase(environment, operation) {
    const target = getApplicationTarget(environment);
    const sequelize = createSequelize(loadIsolatedDatabaseEnvironment(target));
    try {
        sequelize.beforeConnect((config) => {
            config.dialectOptions = { connectionTimeoutMillis: 5000, statement_timeout: 10000 };
        });
        await assertDatabaseIdentity(sequelize, target);
        return await operation({ sequelize, target });
    } finally {
        await sequelize.close();
    }
}

module.exports = { createSequelize, assertDatabaseIdentity, getApplicationTarget, withApplicationDatabase };
