const express = require('express');
const { createAuthMiddleware, reject } = require('../middlewares/auth');
const { requirePermission } = require('../middlewares/authorization');
const { AttendanceError } = require('../services/attendances');
const { strictFields } = require('../services/consultation-fields');
const { permissions, readPermissions, startPermissions, writePermissions, finishPermissions, listQueue, readConsultation,
    startConsultation, updateConsultation, readHistory, readOverview } = require('../services/consultations');

function createConsultationsRouter({ config, getAuthContext }) {
    const router = express.Router();
    const { authenticate, requireCsrf } = createAuthMiddleware({ config, getAuthContext });
    router.use(authenticate, requirePermission(permissions.identification));
    router.get('/queue', requirePermission(permissions.queue), requirePermission(permissions.summary), async (req, res) => {
        res.json(await listQueue(await getAuthContext(), res.locals.auth, req.query));
    });
    router.get('/history', requirePermission(permissions.history), async (req, res) => {
        res.json(await readHistory(await getAuthContext(), res.locals.auth, req.query));
    });
    router.get('/overview', requirePermission(permissions.queue), requirePermission(permissions.history), async (req, res) => {
        res.json(await readOverview(await getAuthContext(), res.locals.auth, req.query));
    });
    router.post('/', ...startPermissions.map(requirePermission), requireCsrf, express.json({ limit: '2kb' }), async (req, res) => {
        if (!req.is('application/json')) return reject(res, 415, 'JSON_REQUIRED', 'Envie um corpo JSON.');
        strictFields(req.query, []);
        const { created, ...record } = await startConsultation(await getAuthContext(), res.locals.auth, req.body);
        return res.location('/api/consultations/' + record.id).status(created ? 201 : 200).json(record);
    });
    router.get('/:id', ...readPermissions.map(requirePermission), async (req, res) => {
        strictFields(req.query, []);
        res.json(await readConsultation(await getAuthContext(), res.locals.auth, req.params.id));
    });
    router.patch('/:id', ...writePermissions.map(requirePermission), requireCsrf, express.json({ limit: '256kb' }), async (req, res) => {
        if (!req.is('application/json')) return reject(res, 415, 'JSON_REQUIRED', 'Envie um corpo JSON.');
        strictFields(req.query, []);
        return res.json(await updateConsultation(await getAuthContext(), res.locals.auth, req.params.id, req.body));
    });
    router.post('/:id/finalize', ...finishPermissions.map(requirePermission), requireCsrf, express.json({ limit: '2kb' }), async (req, res) => {
        if (!req.is('application/json')) return reject(res, 415, 'JSON_REQUIRED', 'Envie um corpo JSON.');
        strictFields(req.query, []);
        return res.json(await updateConsultation(await getAuthContext(), res.locals.auth, req.params.id, req.body, true));
    });
    router.use((error, req, res, next) => {
        if (!(error instanceof AttendanceError)) return next(error);
        return reject(res, error.status, error.code, error.message);
    });
    return router;
}

module.exports = { createConsultationsRouter };
