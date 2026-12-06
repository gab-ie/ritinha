const { timingSafeEqual } = require('node:crypto');
const { SessionStoreError } = require('../services/sessions');

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

function reject(res, status, code, message) {
    return res.status(status).json({ error: { code, message } });
}

function sessionRequired(res) {
    return reject(res, 401, 'SESSION_REQUIRED', 'Autentique-se novamente para continuar.');
}

async function readAccount(lookup) {
    try {
        return await lookup();
    } catch {
        throw new SessionStoreError();
    }
}

function handleAuthStorageError(error, req, res, next) {
    if (!(error instanceof SessionStoreError) || res.headersSent) return next(error);
    return reject(res, 503, 'SESSION_UNAVAILABLE', 'O armazenamento de sessões está indisponível.');
}

function createAuthMiddleware({ config, getAuthContext }) {
    const cookieName = config.secure ? '__Host-rita_session' : 'rita_session';

    function readSessionCookie(req) {
        const matches = req.get('Cookie')?.split(';')
            .map((entry) => entry.trim()).filter((entry) => entry.startsWith(`${cookieName}=`));
        if (matches?.length !== 1) return undefined;
        const token = matches[0].slice(cookieName.length + 1);
        return tokenPattern.test(token) ? token : undefined;
    }

    async function authenticate(req, res, next) {
        res.set('Cache-Control', 'no-store');
        const secret = readSessionCookie(req);
        if (!secret) return sessionRequired(res);

        const { User, sessions } = await getAuthContext();
        const session = await sessions.find(secret);
        if (!session) return sessionRequired(res);

        const user = await readAccount(() => User.findByPk(session.user_id));
        if (user?.is_active !== true) {
            await sessions.revoke(secret);
            return sessionRequired(res);
        }

        // Garante que o armazenamento ainda reconhece a sessão após a leitura da conta.
        const current = await sessions.find(secret);
        if (!current) return sessionRequired(res);
        res.locals.auth = { user, session: current, secret, sessions };
        return next();
    }

    function requireOrigin(req, res, next) {
        if (req.get('Origin') !== config.origin) {
            return reject(res, 403, 'ORIGIN_REJECTED', 'Origem da requisição não autorizada.');
        }
        return next();
    }

    function requireCsrf(req, res, next) {
        if (!res.locals.auth) return sessionRequired(res);
        return requireOrigin(req, res, () => {
            const token = req.get('X-CSRF-Token') ?? '';
            const expected = res.locals.auth.session.csrf_token;
            if (tokenPattern.test(token) && timingSafeEqual(Buffer.from(token), Buffer.from(expected))) {
                return next();
            }
            return reject(res, 403, 'CSRF_REJECTED', 'A requisição não pôde ser validada.');
        });
    }

    return { authenticate, requireOrigin, requireCsrf, readSessionCookie, cookieName };
}

module.exports = { createAuthMiddleware, handleAuthStorageError, readAccount, reject, sessionRequired };
