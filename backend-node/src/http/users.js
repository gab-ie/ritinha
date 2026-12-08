const express = require('express');
const { createAuthMiddleware, reject } = require('../middlewares/auth');
const { requirePermission } = require('../middlewares/authorization');
const { listUsers, getUser, writeUser, UserManagementError } = require('../services/user-management');

function createUsersRouter({ config, getAuthContext }) {
    const router = express.Router();
    const { authenticate, requireCsrf } = createAuthMiddleware({ config, getAuthContext });
    const parseJson = express.json({ limit: '8kb' });

    function requireJson(req, res, next) {
        if (!req.is('application/json')) return reject(res, 415, 'JSON_REQUIRED', 'Envie um corpo JSON.');
        return parseJson(req, res, next);
    }

    function write(permission, creating) {
        return [requirePermission(permission), requireCsrf, requireJson, async (req, res) => {
            const { User } = await getAuthContext();
            const user = await writeUser(User, res.locals.auth, permission, req.body, creating ? undefined : req.params.id);
            if (creating) res.location('/api/users/' + user.id);
            res.status(creating ? 201 : 200).json(user);
        }];
    }

    router.use(authenticate);
    router.get('/', requirePermission('usuarios.consultar'), async (req, res) => {
        const { User } = await getAuthContext();
        res.json(await listUsers(User, req.query));
    });
    router.get('/:id', requirePermission('usuarios.consultar'), async (req, res) => {
        const { User } = await getAuthContext();
        res.json(await getUser(User, req.params.id));
    });
    router.post('/', ...write('usuarios.criar', true));
    router.patch('/:id', ...write('usuarios.cadastro.atualizar', false));
    router.use((error, req, res, next) => {
        if (!(error instanceof UserManagementError)) return next(error);
        return reject(res, error.status, error.code, error.message);
    });
    return router;
}

module.exports = { createUsersRouter };
