const { createApp } = require('./app');
const { readAuthConfig } = require('./config/auth');
const { validateIsolatedDatabaseEnvironment } = require('./config/database');
const { assertDatabaseIdentity, createSequelize, getApplicationTarget } = require('./database/sequelize');
const { createAuthRouter } = require('./http/auth');
const { createUsersRouter } = require('./http/users');
const { createPatientsRouter } = require('./http/patients');
const { createAttendancesRouter } = require('./http/attendances');
const { defineUser } = require('./models/user');
const { definePatient } = require('./models/patient');
const { defineAttendance } = require('./models/attendance');
const { defineTriage } = require('./models/triage');
const { createTriagesRouter } = require('./http/triages');
const { defineConsultation } = require('./models/consultation');
const { createConsultationsRouter } = require('./http/consultations');
const { createInventoryRouter } = require('./http/inventory');
const { createStockRouter } = require('./http/stock');
const { createSessions, SessionStoreError } = require('./services/sessions');

function start() {
    let config;
    let authConfig;

    try {
        config = require('./config/env');
        authConfig = readAuthConfig(process.env, config.port);
    } catch (error) {
        if (!['INVALID_PORT', 'INVALID_AUTH_CONFIG'].includes(error.code)) {
            throw error;
        }

        console.error('Erro de configuração:', error.message);
        process.exitCode = 1;
        return;
    }

    const target = getApplicationTarget(process.env.NODE_ENV === 'test' ? 'test' : 'development');
    let auth;
    let database;
    async function getAuthContext() {
        auth ??= (async () => {
            database = createSequelize(validateIsolatedDatabaseEnvironment(process.env, target));
            try {
                database.beforeConnect((connection) => {
                    connection.dialectOptions = { connectionTimeoutMillis: 5000, statement_timeout: 10000 };
                });
                await assertDatabaseIdentity(database, target);
                const Patient = definePatient(database);
                const User = defineUser(database);
                const Attendance = defineAttendance(database, Patient);
                return {
                    User, Patient, Attendance, Triage: defineTriage(database, Attendance, User),
                    Consultation: defineConsultation(database, Attendance, User),
                    sessions: createSessions(database, authConfig)
                };
            } catch (error) {
                await database.close();
                database = undefined;
                throw error;
            }
        })().catch(() => {
            auth = undefined;
            throw new SessionStoreError();
        });
        return auth;
    }

    const http = { config: authConfig, getAuthContext };
    const app = createApp(createAuthRouter(http), createUsersRouter(http), createPatientsRouter(http),
        createAttendancesRouter(http), createTriagesRouter(http), createConsultationsRouter(http), {
            suppliers: createInventoryRouter(http, 'suppliers'),
            stockItems: createInventoryRouter(http, 'stockItems'),
            stock: createStockRouter(http)
        });
    const signals = process.platform === 'win32' ? ['SIGINT', 'SIGTERM', 'SIGBREAK'] : ['SIGINT', 'SIGTERM'];
    const stop = () => server.close();
    const server = app.listen(config.port, config.host, (error) => {
        if (error) {
            if (typeof error.errno !== 'number') {
                throw error;
            }

            const message = error.code === 'EADDRINUSE'
                ? 'A porta está ocupada (EADDRINUSE).'
                : `Não foi possível abrir o listener (${error.code}).`;
            console.error('Erro ao iniciar o servidor:', message);
            process.exitCode = 1;
            return;
        }

        for (const signal of signals) process.once(signal, stop);
        console.log(
            `API do Sistema Rita: http://${config.host}:${config.port}`
        );
    });
    server.once('close', () => {
        for (const signal of signals) process.off(signal, stop);
        if (database) {
            database.close().catch(() => {
                console.error('Falha ao encerrar o pool PostgreSQL.');
                process.exitCode = 1;
            });
        }
    });
}

if (require.main === module) start();
