const express = require('express');
const { createAuthMiddleware, reject } = require('../middlewares/auth');
const { requirePermission } = require('../middlewares/authorization');
const { AttendanceError, permissions, listAttendances, getAttendance, writeAttendance } = require('../services/attendances');
const { getReceptionOverview } = require('../services/reception-overview');

function createAttendancesRouter({ config, getAuthContext }) {
    const router = express.Router();
    const { authenticate, requireCsrf } = createAuthMiddleware({ config, getAuthContext });
    const parseJson = express.json({ limit: '2kb' });

    function requireJson(req, res, next) {
        if (!req.is('application/json')) return reject(res, 415, 'JSON_REQUIRED', 'Envie um corpo JSON.');
        return parseJson(req, res, next);
    }

    function write(permission) {
        return [requirePermission(permission), requireCsrf, requireJson, async (req, res) => {
            const { User, Attendance } = await getAuthContext();
            const saved = await writeAttendance(User, Attendance, res.locals.auth, req.body, req.params.id);
            if (!req.params.id) res.location('/api/attendances/' + saved.id);
            res.status(req.params.id ? 200 : 201).json(saved);
        }];
    }

    router.use(authenticate);
    router.get('/', requirePermission(permissions.read), async (req, res) => {
        const { Attendance } = await getAuthContext();
        res.json(await listAttendances(Attendance, req.query));
    });
    router.get('/overview', requirePermission(permissions.read), async (req, res) => {
        if (Object.keys(req.query).length) {
            return reject(res, 400, 'ATTENDANCE_FIELDS_NOT_ALLOWED', 'A visão geral não aceita filtros.');
        }
        const { Attendance } = await getAuthContext();
        res.json(await getReceptionOverview(Attendance));
    });
    router.get('/:id', requirePermission(permissions.read), async (req, res) => {
        const { Attendance } = await getAuthContext();
        res.json(await getAttendance(Attendance, req.params.id));
    });
    router.post('/', ...write(permissions.arrival));
    router.post('/:id/cancel', ...write(permissions.cancel));
    router.use((error, req, res, next) => {
        if (!(error instanceof AttendanceError)) return next(error);
        return reject(res, error.status, error.code, error.message);
    });
    return router;
}

module.exports = { createAttendancesRouter };
