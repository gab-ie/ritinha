const { randomBytes } = require('node:crypto');
const express = require('express');
const { col, fn, where } = require('sequelize');
const { hashPassword, isSupportedHash, verifyPassword } = require('../services/passwords');
const { createLoginLimits } = require('../services/login-limits');
const { createAuthMiddleware, readAccount, reject, sessionRequired } = require('../middlewares/auth');

function limited(res, retryAfter) {
    res.set('Retry-After', String(retryAfter));
    return reject(res, 429, 'LOGIN_LIMITED', 'Aguarde antes de tentar entrar novamente.');
}

async function findAccount(User, identifier) {
    const field = identifier.includes('@') ? 'email' : 'username';
    // Usa as mesmas regras de espaços e minúsculas da migration users.
    const normalized = fn('lower', fn('regexp_replace', identifier, '^[[:space:]]+|[[:space:]]+$', '', 'g'));
    return User.scope('authentication').findOne({ where: where(col(field), normalized) });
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
        if (typeof identifier !== 'string' || identifier.length > 512 || !identifier.isWellFormed()
                || identifier.includes('\0') || !identifier.trim() || typeof password !== 'string') {
            return reject(res, 400, 'INVALID_LOGIN', 'Informe o identificador e a senha.');
        }

        // Usa o endereço do socket, sem confiar em cabeçalhos enviados pelo cliente.
        const origin = limits.fromOrigin(req.socket.remoteAddress);
        if (!origin.finish) return limited(res, origin.retryAfter);
        let account;
        let outcome;
        try {
            const { User, sessions } = await getAuthContext();
            const user = await readAccount(() => findAccount(User, identifier));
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
            if (!active || !valid) {
                outcome = 'failure';
                return reject(res, 401, 'INVALID_CREDENTIALS', 'Identificador ou senha inválidos.');
            }

            outcome = 'success';
            const issued = await sessions.create(user.id, readSessionCookie(req));
            res.cookie(cookieName, issued.secret, cookieOptions);
            return res.json({
                user: user.toPublic(),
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
