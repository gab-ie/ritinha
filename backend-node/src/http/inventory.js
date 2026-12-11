const express = require('express');
const { createAuthMiddleware, reject } = require('../middlewares/auth');
const { requirePermission } = require('../middlewares/authorization');
const { AttendanceError, acceptFields } = require('../services/attendances');
const { catalogs } = require('../services/inventory-fields');
const { runCatalog } = require('../services/inventory');

function createInventoryRouter({ config, getAuthContext }, kind) {
    const catalog = catalogs[kind];
    const router = express.Router();
    const { authenticate, requireCsrf } = createAuthMiddleware({ config, getAuthContext });
    const parseJson = express.json({ limit: '8kb' });

    function requireJson(req, res, next) {
        if (!req.is('application/json')) return reject(res, 415, 'JSON_REQUIRED', 'Envie um corpo JSON.');
        return parseJson(req, res, next);
    }

    function handle(action, operation) {
        const permission = catalog.permission + '.' + operation;
        const writing = action === 'create' || action === 'update';
        return [requirePermission(permission), ...(writing ? [requireCsrf, requireJson] : []), async (req, res) => {
            const query = { ...req.query };
            const balances = !writing && kind === 'stockItems' && Object.hasOwn(query, 'saldos');
            if (balances) {
                if (query.saldos !== '1') return reject(res, 400, 'INVALID_STOCK_QUERY', 'Use saldos=1 para incluir os saldos.');
                delete query.saldos;
            }
            if (action !== 'list') acceptFields(query, [], 'INVENTORY_FIELDS_NOT_ALLOWED');
            const { User } = await getAuthContext();
            const record = await runCatalog(User, catalog, action, permission, res.locals.auth, {
                id: req.params.id, query, body: req.body, balances
            });
            if (action === 'create') res.location(req.baseUrl + '/' + record.id);
            res.status(action === 'create' ? 201 : 200).json(record);
        }];
    }

    router.use(authenticate);
    router.get('/', ...handle('list', 'consultar'));
    router.get('/:id', ...handle('detail', 'consultar'));
    router.post('/', ...handle('create', 'criar'));
    router.patch('/:id', ...handle('update', 'atualizar'));
    router.use((error, req, res, next) => {
        if (!(error instanceof AttendanceError)) return next(error);
        return reject(res, error.status, error.code, error.message);
    });
    return router;
}

module.exports = { createInventoryRouter };
