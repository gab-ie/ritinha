const { QueryTypes } = require('sequelize');
const { AttendanceError, attendanceSearch, pagination } = require('./attendances');

function historyDate(value) {
    if (value === undefined) return null;
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !value.startsWith('0000')) {
        const date = new Date(value + 'T00:00:00Z');
        if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value) return value;
    }
    throw invalidPeriod();
}

function invalidPeriod() {
    return new AttendanceError(422, 'INVALID_TRIAGE_PERIOD', 'Informe um período de conclusão válido.');
}

async function listTriageHistory(Triage, actor, input, transaction) {
    const page = pagination(input.page, 1, 10000);
    const limit = pagination(input.limit, 20, 50);
    const { pattern, record } = attendanceSearch(input.q);
    const from = historyDate(input.from);
    const to = historyDate(input.to);
    if (from && to && from > to) throw invalidPeriod();

    const db = Triage.sequelize;
    const ns = db.getQueryInterface().quoteIdentifier(Triage.getTableName().schema);
    const result = await db.query(`
        WITH matches AS (
            SELECT t.id, t.started_at AS "startedAt", t.finalized_at AS "finalizedAt",
                   COALESCE(p.social_name, p.full_name) AS "patientName", p.record_number::text AS "recordNumber",
                   u.full_name AS "professionalName", 'concluida' AS status
            FROM ${ns}.triages t JOIN ${ns}.attendances a ON a.id = t.attendance_id
            JOIN ${ns}.patients p ON p.id = a.patient_id JOIN ${ns}.users u ON u.id = t.started_by
            WHERE t.started_by = $actor AND t.finalized_at IS NOT NULL
                AND ($from::date IS NULL OR t.finalized_at >= $from::date::timestamp AT TIME ZONE 'America/Sao_Paulo')
                AND ($to::date IS NULL OR t.finalized_at < ($to::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
                ${pattern ? 'AND (p.full_name ILIKE $pattern OR p.social_name ILIKE $pattern OR p.record_number::text = $record)' : ''}
        ), selected AS (
            SELECT * FROM matches ORDER BY "finalizedAt" DESC, id DESC LIMIT $limit OFFSET $offset
        )
        SELECT (SELECT count(*)::int FROM matches) AS total,
               COALESCE(jsonb_agg(selected ORDER BY "finalizedAt" DESC, id DESC), '[]') AS items
        FROM selected
    `, { bind: { actor, from, to, pattern, record, limit, offset: (page - 1) * limit },
        type: QueryTypes.SELECT, plain: true, transaction });
    const items = result.items.map(item => ({ ...item,
        startedAt: new Date(item.startedAt).toISOString(), finalizedAt: new Date(item.finalizedAt).toISOString() }));
    return { page, limit, total: result.total, items };
}

async function nursingOverview(Triage, actor, transaction, referenceTime = null) {
    const db = Triage.sequelize;
    const ns = db.getQueryInterface().quoteIdentifier(Triage.getTableName().schema);
    const result = await db.query(`
        WITH operational_day AS (
            SELECT (COALESCE($referenceTime::timestamptz, statement_timestamp()) AT TIME ZONE 'America/Sao_Paulo')::date AS day
        ), recent AS (
            SELECT t.id, t.finalized_at AS "finalizedAt", COALESCE(p.social_name, p.full_name) AS "patientName"
            FROM ${ns}.triages t JOIN ${ns}.attendances a ON a.id = t.attendance_id
            JOIN ${ns}.patients p ON p.id = a.patient_id
            WHERE t.started_by = $actor AND t.finalized_at IS NOT NULL
            ORDER BY t.finalized_at DESC, t.id DESC LIMIT 8
        )
        SELECT day::text AS "operationalDate",
               (SELECT count(*)::int FROM ${ns}.attendances WHERE status = 'aguardando_triagem') AS awaiting,
               (SELECT count(*)::int FROM ${ns}.attendances WHERE status = 'em_triagem') AS "inTriage",
               (SELECT count(*)::int FROM ${ns}.triages
                WHERE finalized_at >= day::timestamp AT TIME ZONE 'America/Sao_Paulo'
                  AND finalized_at < (day + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo') AS "completedToday",
               COALESCE((SELECT jsonb_agg(r ORDER BY r."finalizedAt" DESC, r.id DESC) FROM recent r), '[]') AS "recentCompletions"
        FROM operational_day
    `, { bind: { actor, referenceTime }, type: QueryTypes.SELECT, plain: true, transaction });
    return { ...result, recentCompletions: result.recentCompletions.map(item => ({ ...item,
        finalizedAt: new Date(item.finalizedAt).toISOString() })) };
}

module.exports = { listTriageHistory, nursingOverview };
