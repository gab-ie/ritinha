const express = require('express');
const { createAuthMiddleware, reject } = require('../middlewares/auth');
const { requirePermission } = require('../middlewares/authorization');
const { AttendanceError } = require('../services/attendances');
const { permissions, strictFields, listQueue, getTriage, startTriage, readClinicalTriage, writeTriage,
    readTriageHistory, readNursingOverview } = require('../services/triages');

function createTriagesRouter({ config, getAuthContext }) {
    const router = express.Router();
    const { authenticate, requireCsrf } = createAuthMiddleware({ config, getAuthContext });
    router.use(authenticate, requirePermission(permissions.identification));
    router.get('/queue', requirePermission(permissions.queue), async (req, res) => {
        const { Triage } = await getAuthContext();
        res.json(await listQueue(Triage, res.locals.auth.user.id, req.query));
    });
    router.get('/history', requirePermission(permissions.read), async (req, res) => {
        res.json(await readTriageHistory(await getAuthContext(), res.locals.auth, req.query));
    });
    router.get('/overview', requirePermission(permissions.queue), requirePermission(permissions.read), async (req, res) => {
        strictFields(req.query, []);
        res.json(await readNursingOverview(await getAuthContext(), res.locals.auth));
    });
    router.get('/:id', requirePermission(permissions.read), async (req, res) => {
        strictFields(req.query, []);
        const { Triage } = await getAuthContext();
        res.json(await getTriage(Triage, req.params.id, res.locals.auth.user.id));
    });
    router.get('/:id/clinical', requirePermission(permissions.read), async (req, res) => {
        strictFields(req.query, []);
        res.json(await readClinicalTriage(await getAuthContext(), res.locals.auth, req.params.id));
    });
    router.post('/', requirePermission(permissions.create), requirePermission(permissions.read), requireCsrf,
        express.json({ limit: '2kb' }), async (req, res) => {
            if (!req.is('application/json')) return reject(res, 415, 'JSON_REQUIRED', 'Envie um corpo JSON.');
            strictFields(req.query, []);
            const { created, record } = await startTriage(await getAuthContext(), res.locals.auth, req.body);
            res.location('/api/triages/' + record.id).status(created ? 201 : 200).json(record);
        });
    function clinicalWrite(finalize) {
        return [requirePermission(permissions.read), requirePermission(finalize ? permissions.finalize : permissions.update),
            requireCsrf, express.json({ limit: '96kb' }), async (req, res) => {
                if (!req.is('application/json')) return reject(res, 415, 'JSON_REQUIRED', 'Envie um corpo JSON.');
                strictFields(req.query, []);
                res.json(await writeTriage(await getAuthContext(), res.locals.auth, req.params.id, req.body, finalize));
            }];
    }
    router.patch('/:id', ...clinicalWrite(false));
    router.post('/:id/finalize', ...clinicalWrite(true));
    router.use((error, req, res, next) => {
        if (!(error instanceof AttendanceError)) return next(error);
        return reject(res, error.status, error.code, error.message);
    });
    return router;
}

module.exports = { createTriagesRouter };
