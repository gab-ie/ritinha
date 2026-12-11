const express = require('express');
const helmet = require('helmet');
const { notFound, errorHandler } = require('./middlewares/errors');
const { handleAuthStorageError } = require('./middlewares/auth');

function createApp(authRouter, usersRouter, patientsRouter, attendancesRouter, triagesRouter, consultationsRouter, inventory = {}) {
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
    if (consultationsRouter) app.use('/api/consultations', consultationsRouter);
    if (inventory.suppliers) app.use('/api/suppliers', inventory.suppliers);
    if (inventory.stockItems) app.use('/api/stock-items', inventory.stockItems);
    if (inventory.stock) app.use('/api/stock', inventory.stock);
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
