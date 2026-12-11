const express = require('express');
const { createAuthMiddleware, reject } = require('../middlewares/auth');
const { requirePermission } = require('../middlewares/authorization');
const { PatientError, listPatients, getPatient, writePatient } = require('../services/patients');

function createPatientsRouter({ config, getAuthContext }) {
    const router = express.Router();
    const { authenticate, requireCsrf } = createAuthMiddleware({ config, getAuthContext });
    const parseJson = express.json({ limit: '8kb' });

    function requireJson(req, res, next) {
        if (!req.is('application/json')) return reject(res, 415, 'JSON_REQUIRED', 'Envie um corpo JSON.');
        return parseJson(req, res, next);
    }

    function write(permission) {
        return [requirePermission(permission), requireCsrf, requireJson, async (req, res) => {
            const { User, Patient } = await getAuthContext();
            const saved = await writePatient(User, Patient, res.locals.auth, permission, req.body, req.params.id);
            if (!req.params.id) res.location('/api/patients/' + saved.id);
            res.status(req.params.id ? 200 : 201).json(saved);
        }];
    }

    router.use(authenticate);
    router.get('/', requirePermission('pacientes.cadastro.consultar'), async (req, res) => {
        const { Patient } = await getAuthContext();
        res.json(await listPatients(Patient, req.query));
    });
    router.get('/:id', requirePermission('pacientes.cadastro.consultar'), async (req, res) => {
        const { Patient } = await getAuthContext();
        res.json(await getPatient(Patient, req.params.id));
    });
    router.post('/', ...write('pacientes.cadastro.criar'));
    router.patch('/:id', ...write('pacientes.cadastro.atualizar'));
    router.use((error, req, res, next) => {
        if (!(error instanceof PatientError)) return next(error);
        return reject(res, error.status, error.code, error.message);
    });
    return router;
}

module.exports = { createPatientsRouter };
