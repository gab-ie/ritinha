const { randomBytes } = require('node:crypto');
const express = require('express');
const { hashPassword, isSupportedHash, verifyPassword } = require('../services/passwords');
const { accountTransaction, findAccount, sameAccess, validIdentifier } = require('../services/accounts');
const { accessFields } = require('../models/user');
const { createLoginLimits } = require('../services/login-limits');
const { createAuthMiddleware, readAccount, reject, sessionRequired } = require('../middlewares/auth');

function limited(res, retryAfter) {
    res.set('Retry-After', String(retryAfter));
    return reject(res, 429, 'LOGIN_LIMITED', 'Aguarde antes de tentar entrar novamente.');
}

function createAuthRouter({ config, getAuthContext, clock = () => Math.floor(performance.timeOrigin + performance.now()) }) {
    const router = express.Router();
    const limits = createLoginLimits(clock);
    const { authenticate, requireOrigin, requireCsrf, readSessionCookie, cookieName } =
        createAuthMiddleware({ config, getAuthContext });
    const cookieOptions = { httpOnly: true, secure: config.secure, sameSite: 'strict', path: '/' };
    let dummyHash;

    router.use((req, res, next) => {
        res.set('Cache-Control', 'no-store');
        return req.method === 'POST' ? requireOrigin(req, res, next) : next();
    });

    router.post('/login', express.json({ limit: '8kb' }), async (req, res) => {
        if (!req.is('application/json')) return reject(res, 415, 'JSON_REQUIRED', 'Envie um corpo JSON.');
        const { identifier, password } = req.body ?? {};
        if (!validIdentifier(identifier) || typeof password !== 'string') {
            return reject(res, 400, 'INVALID_LOGIN', 'Informe o identificador e a senha.');
        }

        // Usa o endereço do socket, sem confiar em cabeçalhos enviados pelo cliente.
        const origin = limits.fromOrigin(req.socket.remoteAddress);
        if (!origin.finish) return limited(res, origin.retryAfter);
        let account;
        let outcome;
        try {
            const { User, sessions } = await getAuthContext();
            const user = await readAccount(() => findAccount(User.scope('authentication'), identifier));
            account = limits.forAccount(user?.id ?? `unknown:${identifier.trim().toLowerCase()}`);
            if (!account.finish) return limited(res, account.retryAfter);

            const active = user?.is_active && isSupportedHash(user.password_hash);
            if (!active) {
                dummyHash ??= hashPassword(randomBytes(32).toString('hex')).catch((error) => {
                    dummyHash = undefined;
                    throw error;
                });
            }
            const valid = await verifyPassword(active ? user.password_hash : await dummyHash, password);
            const issued = active && valid && await readAccount(() => accountTransaction(User, [user.id], accessFields,
                async ([current], transaction) => {
                    if (!sameAccess(current, user) || current.password_hash !== user.password_hash
                            || current.email !== user.email || current.username !== user.username) return null;
                    const issued = await sessions.create(current.id, readSessionCookie(req), transaction);
                    return { ...issued, user: current.toPublic() };
                }));
            if (!issued) {
                outcome = 'failure';
                return reject(res, 401, 'INVALID_CREDENTIALS', 'Identificador ou senha inválidos.');
            }

            outcome = 'success';
            res.cookie(cookieName, issued.secret, cookieOptions);
            return res.json({
                user: issued.user,
                session: sessions.payload(issued.session),
                csrfToken: issued.session.csrf_token
            });
        } finally {
            account?.finish?.(outcome, true);
            origin.finish(outcome);
        }
    });

    function discloseSession(res, user, session, sessions) {
        return res.json({ user: user.toPublic(), session: sessions.payload(session), csrfToken: session.csrf_token });
    }

    router.get('/session', authenticate, (req, res) => {
        const { user, session, sessions } = res.locals.auth;
        return discloseSession(res, user, session, sessions);
    });
    router.post('/session/activity', authenticate, requireCsrf, async (req, res) => {
        const { user, secret, sessions } = res.locals.auth;
        const renewed = await sessions.renew(secret);
        return renewed ? discloseSession(res, user, renewed, sessions) : sessionRequired(res);
    });
    router.post('/logout', authenticate, requireCsrf, async (req, res) => {
        const { secret, sessions } = res.locals.auth;
        await sessions.revoke(secret);
        res.clearCookie(cookieName, cookieOptions);
        return res.status(204).end();
    });
    return router;
}

module.exports = { createAuthRouter };
