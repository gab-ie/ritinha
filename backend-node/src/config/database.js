const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { parseEnv } = require('node:util');

class DatabaseConfigurationError extends Error {}

function readDatabaseConfig(environment = process.env) {
    const {
        DB_HOST: host,
        DB_PORT: rawPort,
        DB_NAME: database,
        DB_USER: username,
        DB_PASSWORD: password
    } = environment;

    for (const [name, value] of Object.entries({ DB_HOST: host, DB_NAME: database, DB_USER: username })) {
        if (typeof value !== 'string' || value.trim() === '') {
            throw new DatabaseConfigurationError(`${name} deve ser informada para a conexão PostgreSQL.`);
        }
    }

    const port = typeof rawPort === 'string' && /^[0-9]+$/.test(rawPort) ? Number(rawPort) : NaN;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new DatabaseConfigurationError('DB_PORT deve conter somente dígitos decimais e representar uma porta de 1 a 65535.');
    }

    if (username.trim().toLowerCase() === 'postgres') {
        throw new DatabaseConfigurationError('DB_USER deve identificar um usuário técnico da aplicação diferente de postgres.');
    }

    if (typeof password !== 'string' || password === '') {
        throw new DatabaseConfigurationError('DB_PASSWORD deve ser informada para a conexão PostgreSQL.');
    }

    return Object.freeze({ host, port, database, username, password });
}

function validateIsolatedDatabaseEnvironment(settings, target, inherited = process.env) {
    if (settings.DB_NAME !== target.database || settings.DB_USER !== target.username) {
        throw new DatabaseConfigurationError(
            `${target.file} deve indicar exclusivamente o banco ${target.database} e o usuário ${target.username}.`
        );
    }

    const variables = {
        DB_HOST: 'PGHOST',
        DB_PORT: 'PGPORT',
        DB_NAME: 'PGDATABASE',
        DB_USER: 'PGUSER',
        DB_PASSWORD: 'PGPASSWORD'
    };
    for (const [key, driverKey] of Object.entries(variables)) {
        for (const inheritedKey of [key, driverKey]) {
            const value = inherited[inheritedKey];
            if (value !== undefined && value !== settings[key]) {
                throw new DatabaseConfigurationError(`A variável herdada ${inheritedKey} diverge de ${target.file}.`);
            }
        }
    }

    const driverOption = [
        'PGOPTIONS', 'PGREPLICATION', 'PGSSLMODE', 'PGSSLNEGOTIATION',
        'PGCLIENT_ENCODING', 'PGBINARY', 'PGAPPNAME', 'PGCONNECT_TIMEOUT'
    ].find((key) => inherited[key]);
    if (driverOption) {
        throw new DatabaseConfigurationError(`Remova a opção herdada ${driverOption} antes de conectar.`);
    }

    return settings;
}

function loadIsolatedDatabaseEnvironment(target) {
    let settings;
    try {
        settings = parseEnv(readFileSync(resolve(__dirname, '../..', target.file), 'utf8'));
    } catch {
        throw new DatabaseConfigurationError(`Não foi possível carregar o arquivo ${target.file}.`);
    }
    return validateIsolatedDatabaseEnvironment(settings, target);
}

module.exports = {
    DatabaseConfigurationError,
    readDatabaseConfig,
    loadIsolatedDatabaseEnvironment,
    validateIsolatedDatabaseEnvironment
};
