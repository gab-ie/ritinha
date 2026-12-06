const MINUTE = 60_000;

function readAuthConfig(environment, port) {
    const rawIdle = environment.SESSION_IDLE_MINUTES ?? '30';
    const idle = rawIdle.length === 2 && /^\d{2}$/.test(rawIdle) ? Number(rawIdle) : NaN;
    if (!Number.isInteger(idle) || idle < 15 || idle > 60) {
        throw configError('SESSION_IDLE_MINUTES deve ser um inteiro entre 15 e 60.');
    }

    const production = environment.NODE_ENV === 'production';
    const rawOrigin = environment.AUTH_ORIGIN ?? (production ? '' : `http://127.0.0.1:${port}`);
    const url = URL.parse(rawOrigin);
    const loopback = url && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (!url || rawOrigin !== url.origin
            || !(url.protocol === 'https:' || (!production && loopback && url.protocol === 'http:'))) {
        throw configError('AUTH_ORIGIN deve ser uma origem HTTPS, ou HTTP em loopback fora de produção.');
    }
    return Object.freeze({
        origin: url.origin,
        secure: url.protocol === 'https:',
        idleMs: idle * MINUTE,
        absoluteMs: 12 * 60 * MINUTE,
        warningMs: 5 * MINUTE
    });
}

function configError(message) {
    const error = new Error(message);
    error.code = 'INVALID_AUTH_CONFIG';
    return error;
}

module.exports = { readAuthConfig };
