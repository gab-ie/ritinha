const express = require('express');
const helmet = require('helmet');
const { notFound, errorHandler } = require('./middlewares/errors');
const { handleAuthStorageError } = require('./middlewares/auth');

function createApp(authRouter, usersRouter, patientsRouter, attendancesRouter, triagesRouter) {
    const app = express();
    app.disable('x-powered-by');

    const isProduction = app.get('env') === 'production';
    app.use(helmet({
        contentSecurityPolicy: {
            directives: {
                'upgrade-insecure-requests': isProduction ? [] : null
            }
        },
        strictTransportSecurity: isProduction
    }));
    if (authRouter) app.use('/api/auth', authRouter);
    if (usersRouter) app.use('/api/users', usersRouter);
    if (patientsRouter) app.use('/api/patients', patientsRouter);
    if (attendancesRouter) app.use('/api/attendances', attendancesRouter);
    if (triagesRouter) app.use('/api/triages', triagesRouter);
    app.use(express.json({ limit: '100kb' }));

    app.get('/api/health', (req, res) => {
        return res.status(200).json({ status: 'ok' });
    });

    app.use(notFound);
    app.use(handleAuthStorageError);
    app.use(errorHandler);
    return app;
}

module.exports = createApp();
module.exports.createApp = createApp;
