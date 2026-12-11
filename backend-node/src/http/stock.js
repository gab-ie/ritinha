const express = require('express');
const { createAuthMiddleware, reject } = require('../middlewares/auth');
const { requirePermission } = require('../middlewares/authorization');
const { AttendanceError, acceptFields } = require('../services/attendances');
const { kinds, runStock } = require('../services/stock-movements');

function createStockRouter({ config, getAuthContext }) {
    const router = express.Router();
    const { authenticate, requireCsrf } = createAuthMiddleware({ config, getAuthContext });
    const json = express.json({ limit: '8kb' });
    const history = 'estoque.movimentacoes.consultar';
    const catalog = 'estoque.itens.consultar';
    const reports = 'relatorios.estoque.consultar';

    function requireJson(req, res, next) {
        if (!req.is('application/json')) return reject(res, 415, 'JSON_REQUIRED', 'Envie um corpo JSON.');
        return json(req, res, next);
    }

    function handle(resource, permission, kind) {
        return [requirePermission(permission), ...(kind ? [requireCsrf, requireJson] : []), async (req, res) => {
            if (req.params.id || kind || ['locations', 'overview'].includes(resource)) {
                acceptFields(req.query, [], 'STOCK_FIELDS_NOT_ALLOWED');
            }
            const { User } = await getAuthContext();
            const result = await runStock(User, res.locals.auth, permission, {
                resource, kind, id: req.params.id, query: req.query, body: req.body
            });
            if (!kind) return res.json(result);
            res.location(req.baseUrl + '/movements/' + result.movement.id);
            return res.status(result.replay ? 200 : 201).json(result.movement);
        }];
    }

    router.use(authenticate);
    router.get('/locations', ...handle('locations', catalog));
    router.get('/overview', ...handle('overview', history));
    router.get('/reports/positions', ...handle('reportPositions', reports));
    router.get('/reports/movements', ...handle('reportMovements', reports));
    router.get('/lots', ...handle('lots', catalog));
    router.get('/positions', ...handle('positions', catalog));
    router.get('/movements', ...handle('movements', history));
    router.get('/movements/:id', ...handle('movements', history));
    for (const kind of kinds) router.post('/movements/' + kind, ...handle('movements', 'estoque.movimentacoes.' + kind + '.registrar', kind));
    router.use((error, req, res, next) => {
        if (!(error instanceof AttendanceError)) return next(error);
        return reject(res, error.status, error.code, error.message);
    });
    return router;
}

module.exports = { createStockRouter };
