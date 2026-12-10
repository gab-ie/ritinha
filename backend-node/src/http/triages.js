const express = require('express');
const { createAuthMiddleware, reject } = require('../middlewares/auth');
const { requirePermission } = require('../middlewares/authorization');
const { AttendanceError } = require('../services/attendances');
const { permissions, strictFields, listQueue, getTriage, startTriage } = require('../services/triages');

function createTriagesRouter({ config, getAuthContext }) {
    const router = express.Router();
    const { authenticate, requireCsrf } = createAuthMiddleware({ config, getAuthContext });
    router.use(authenticate, requirePermission(permissions.identification));
    router.get('/queue', requirePermission(permissions.queue), async (req, res) => {
        const { Triage } = await getAuthContext();
        res.json(await listQueue(Triage, res.locals.auth.user.id, req.query));
    });
    router.get('/:id', requirePermission(permissions.read), async (req, res) => {
        strictFields(req.query, []);
        const { Triage } = await getAuthContext();
        res.json(await getTriage(Triage, req.params.id, res.locals.auth.user.id));
    });
    router.post('/', requirePermission(permissions.create), requirePermission(permissions.read), requireCsrf,
        express.json({ limit: '2kb' }), async (req, res) => {
            if (!req.is('application/json')) return reject(res, 415, 'JSON_REQUIRED', 'Envie um corpo JSON.');
            strictFields(req.query, []);
            const { created, record } = await startTriage(await getAuthContext(), res.locals.auth, req.body);
            res.location('/api/triages/' + record.id).status(created ? 201 : 200).json(record);
        });
    router.use((error, req, res, next) => {
        if (!(error instanceof AttendanceError)) return next(error);
        return reject(res, error.status, error.code, error.message);
    });
    return router;
}

module.exports = { createTriagesRouter };
