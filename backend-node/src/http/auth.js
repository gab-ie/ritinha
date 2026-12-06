const { randomBytes, timingSafeEqual } = require('node:crypto');
const express = require('express');
const { col, fn, where } = require('sequelize');
const { hashPassword, isSupportedHash, verifyPassword } = require('../services/passwords');
const { createLoginLimits } = require('../services/login-limits');
const { SessionStoreError } = require('../services/sessions');

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

function reject(res, status, code, message) {
    return res.status(status).json({ error: { code, message } });
}

function limited(res, retryAfter) {
    res.set('Retry-After', String(retryAfter));
    return reject(res, 429, 'LOGIN_LIMITED', 'Aguarde antes de tentar entrar novamente.');
}

function sessionRequired(res) {
    return reject(res, 401, 'SESSION_REQUIRED', 'Autentique-se novamente para continuar.');
}

function cookieToken(req, name) {
    const matches = req.get('Cookie')?.split(';').map((entry) => entry.trim()).filter((entry) => entry.startsWith(`${name}=`));
    if (matches?.length !== 1) return undefined;
    const token = matches[0].slice(name.length + 1);
    return tokenPattern.test(token) ? token : undefined;
}

async function findAccount(User, identifier) {
    const field = identifier.includes('@') ? 'email' : 'username';
    // Usa as mesmas regras de espaços e minúsculas da migration users.
    const normalized = fn('lower', fn('regexp_replace', identifier, '^[[:space:]]+|[[:space:]]+$', '', 'g'));
    return User.scope('authentication').findOne({ where: where(col(field), normalized) });
}

async function readAccount(lookup) {
    try {
        return await lookup();
    } catch {
        throw new SessionStoreError();
    }
}

function createAuthRouter({ config, getAuthContext, clock = () => Math.floor(performance.timeOrigin + performance.now()) }) {
    const router = express.Router();
    const limits = createLoginLimits(clock);
    const cookieName = config.secure ? '__Host-rita_session' : 'rita_session';
    const cookieOptions = { httpOnly: true, secure: config.secure, sameSite: 'strict', path: '/' };
    let dummyHash;

    router.use((req, res, next) => {
        res.set('Cache-Control', 'no-store');
        if (req.method === 'POST' && req.get('Origin') !== config.origin) {
            return reject(res, 403, 'ORIGIN_REJECTED', 'Origem da requisição não autorizada.');
        }
        return next();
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
            const issued = await sessions.create(user.id, cookieToken(req, cookieName));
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

    async function authenticate(req, res, next) {
        const secret = cookieToken(req, cookieName);
        if (!secret) return sessionRequired(res);
        const { User, sessions } = await getAuthContext();
        const session = await sessions.find(secret);
        if (session) {
            const user = await readAccount(() => User.findByPk(session.user_id));
            if (user?.is_active) {
                res.locals.auth = { user, session, secret, sessions };
                return next();
            }
            await sessions.revoke(secret);
        }
        return sessionRequired(res);
    }

    function requireCsrf(req, res, next) {
        const token = req.get('X-CSRF-Token') ?? '';
        if (tokenPattern.test(token) && timingSafeEqual(Buffer.from(token), Buffer.from(res.locals.auth.session.csrf_token))) {
            return next();
        }
        return reject(res, 403, 'CSRF_REJECTED', 'A requisição não pôde ser validada.');
    }

    async function discloseSession(res, renew) {
        const { user, secret, sessions } = res.locals.auth;
        const session = renew ? await sessions.renew(secret) : await sessions.find(secret);
        if (!session) return sessionRequired(res);
        return res.json({ user: user.toPublic(), session: sessions.payload(session), csrfToken: session.csrf_token });
    }

    router.get('/session', authenticate, (req, res) => discloseSession(res, false));
    router.post('/session/activity', authenticate, requireCsrf, (req, res) => discloseSession(res, true));
    router.post('/logout', authenticate, requireCsrf, async (req, res) => {
        const { secret, sessions } = res.locals.auth;
        await sessions.revoke(secret);
        res.clearCookie(cookieName, cookieOptions);
        return res.status(204).end();
    });
    router.use((error, req, res, next) => {
        if (!(error instanceof SessionStoreError)) return next(error);
        return reject(res, 503, 'SESSION_UNAVAILABLE', error.message);
    });

    return router;
}

module.exports = { createAuthRouter };
