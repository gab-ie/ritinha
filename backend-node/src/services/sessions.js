const { createHash, randomBytes } = require('node:crypto');
const { QueryTypes } = require('sequelize');

const sessionKey = (secret) => createHash('sha256').update(secret).digest('hex');
const randomToken = () => randomBytes(32).toString('base64url');

class SessionStoreError extends Error {
    constructor() {
        super('O armazenamento de sessões está indisponível.');
    }
}

function createSessions(sequelize, config, { schema = 'public', clock } = {}) {
    const table = sequelize.getQueryInterface().queryGenerator.quoteTable({ schema, tableName: 'auth_sessions' });
    const now = clock ? '$now::timestamptz' : "pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp())";
    const fields = 's.user_id, s.csrf_token, s.expires_at, s.absolute_expires_at';
    const timing = () => clock ? { now: new Date(clock()) } : {};

    async function query(sql, bind, options) {
        try {
            return await sequelize.query(sql, { bind, ...options });
        } catch {
            throw new SessionStoreError();
        }
    }

    async function find(secret, transaction, { lock = false } = {}) {
        if (!secret) return null;
        if (lock) {
            return query(`
                WITH locked AS MATERIALIZED (
                    SELECT ${fields} FROM ${table} s WHERE s.token_hash = $key FOR UPDATE OF s
                ), moment AS MATERIALIZED (SELECT ${now} AS time FROM locked)
                SELECT ${fields}, moment.time AS server_time
                FROM locked s CROSS JOIN moment WHERE s.expires_at > moment.time
            `, { key: sessionKey(secret), ...timing() }, { type: QueryTypes.SELECT, plain: true, transaction });
        }
        return query(`
            WITH moment AS MATERIALIZED (SELECT ${now} AS time)
            SELECT ${fields}, moment.time AS server_time
            FROM ${table} s CROSS JOIN moment
            WHERE s.token_hash = $key AND s.expires_at > moment.time
        `, { key: sessionKey(secret), ...timing() }, { type: QueryTypes.SELECT, plain: true, transaction });
    }

    async function revoke(secret, transaction) {
        if (!secret) return;
        await query(`DELETE FROM ${table} WHERE token_hash = $key`, { key: sessionKey(secret) }, { transaction });
    }

    async function revokeForUser(userId, transaction) {
        await query(`DELETE FROM ${table} WHERE user_id = $userId`, { userId }, { transaction });
    }

    async function create(userId, previousSecret, transaction) {
        const secret = randomToken();
        await revoke(previousSecret, transaction);
        // A remoção em lotes usa o índice de expiração e não espera por linhas em uso.
        await query(`
            DELETE FROM ${table}
            WHERE token_hash IN (
                SELECT token_hash FROM ${table} WHERE expires_at <= ${now}
                ORDER BY expires_at LIMIT 256 FOR UPDATE SKIP LOCKED
            )
        `, timing(), { transaction });
        const session = await query(`
            WITH moment AS MATERIALIZED (SELECT ${now} AS time), issued AS (
                INSERT INTO ${table} (token_hash, user_id, csrf_token, expires_at, absolute_expires_at)
                SELECT $key, $userId, $csrf, moment.time + ($idle::int * INTERVAL '1 millisecond'),
                       moment.time + ($absolute::int * INTERVAL '1 millisecond')
                FROM moment
                RETURNING user_id, csrf_token, expires_at, absolute_expires_at
            )
            SELECT ${fields}, moment.time AS server_time FROM issued s CROSS JOIN moment
        `, {
            key: sessionKey(secret), userId, csrf: randomToken(),
            idle: config.idleMs, absolute: config.absoluteMs, ...timing()
        }, { type: QueryTypes.SELECT, plain: true, transaction });
        return { secret, session };
    }

    async function renew(secret) {
        // Mede o tempo após obter o bloqueio. A renovação jamais faz INSERT.
        return query(`
            WITH locked AS MATERIALIZED (
                SELECT token_hash FROM ${table} WHERE token_hash = $key FOR UPDATE
            ), moment AS MATERIALIZED (
                SELECT ${now} AS time FROM locked
            )
            UPDATE ${table} s
            SET expires_at = LEAST(s.absolute_expires_at, moment.time + ($idle::int * INTERVAL '1 millisecond'))
            FROM moment
            WHERE s.token_hash = $key AND s.expires_at > moment.time
            RETURNING ${fields}, moment.time AS server_time
        `, { key: sessionKey(secret), idle: config.idleMs, ...timing() }, { type: QueryTypes.SELECT, plain: true });
    }

    function payload(session) {
        return {
            expiresAt: session.expires_at.toISOString(),
            absoluteExpiresAt: session.absolute_expires_at.toISOString(),
            warningAt: new Date(session.expires_at.getTime() - config.warningMs).toISOString(),
            serverTime: session.server_time.toISOString()
        };
    }

    return { create, find, revoke, revokeForUser, renew, payload };
}

module.exports = { createSessions, SessionStoreError };
