const express = require('express');
const { createAuthMiddleware } = require('../../src/middlewares/auth');
const { requirePermission } = require('../../src/middlewares/authorization');

// Estas rotas existem somente na aplicação HTTP da suíte.
function createRbacTestRouter(settings) {
    const router = express.Router();
    const { authenticate, requireCsrf } = createAuthMiddleware(settings);
    router.use(express.json({ limit: '8kb' }));

    const showRole = (req, res) => res.json({ role: res.locals.auth.user.role });
    router.get('/identificacao', authenticate, requirePermission('pacientes.identificacao.consultar'), showRole);
    router.get('/triagem', authenticate, requirePermission('triagens.registro.consultar'), showRole);
    router.get('/estoque', authenticate, requirePermission('estoque.itens.consultar'), showRole);
    router.get('/indefinida', authenticate, requirePermission('atendimentos.cancelar'), showRole);
    router.get('/sem-contexto', requirePermission('estoque.itens.consultar'), showRole);
    router.post('/estoque/:role', authenticate, requirePermission('estoque.itens.atualizar'), requireCsrf,
        (req, res) => res.status(204).end());
    return router;
}

module.exports = { createRbacTestRouter };
