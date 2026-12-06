const { hasPermission } = require('../config/permissions');
const { reject, sessionRequired } = require('./auth');

function requirePermission(permission) {
    return (req, res, next) => {
        const auth = res.locals.auth;
        if (!auth?.session || auth.user?.is_active !== true) return sessionRequired(res);
        if (!hasPermission(auth.user.role, permission)) {
            return reject(res, 403, 'PERMISSION_DENIED', 'Você não tem permissão para esta operação.');
        }
        return next();
    };
}

module.exports = { requirePermission };
