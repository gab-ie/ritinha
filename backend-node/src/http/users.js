const express = require('express');
const { createAuthMiddleware, reject } = require('../middlewares/auth');
const { requirePermission } = require('../middlewares/authorization');
const { listUsers, getUser, writeUser, changeRole, changeStatus, UserManagementError } = require('../services/user-management');

function createUsersRouter({ config, getAuthContext }) {
    const router = express.Router();
    const { authenticate, requireCsrf } = createAuthMiddleware({ config, getAuthContext });
    const parseJson = express.json({ limit: '8kb' });

    function requireJson(req, res, next) {
        if (!req.is('application/json')) return reject(res, 415, 'JSON_REQUIRED', 'Envie um corpo JSON.');
        return parseJson(req, res, next);
    }

    function write(permission, operation, creating = false) {
        return [requirePermission(permission), requireCsrf, requireJson, async (req, res) => {
            const { User } = await getAuthContext();
            const user = await operation(User, res.locals.auth, permission, req.body, req.params.id);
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
    router.post('/', ...write('usuarios.criar', writeUser, true));
    router.patch('/:id', ...write('usuarios.cadastro.atualizar', writeUser));
    router.patch('/:id/role', ...write('usuarios.perfil.atualizar', changeRole));
    router.patch('/:id/status', ...write('usuarios.situacao.atualizar', changeStatus));
    router.use((error, req, res, next) => {
        if (!(error instanceof UserManagementError)) return next(error);
        return reject(res, error.status, error.code, error.message);
    });
    return router;
}

module.exports = { createUsersRouter };
