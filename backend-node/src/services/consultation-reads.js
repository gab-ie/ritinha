const { QueryTypes } = require('sequelize');
const { AttendanceError, attendanceSearch, pagination } = require('./attendances');
const { strictFields, validDate } = require('./consultation-fields');

const zone = 'America/Sao_Paulo';

function formatItems(items) {
    return items.map(item => ({ ...item, startedAt: new Date(item.startedAt).toISOString(),
        finalizedAt: new Date(item.finalizedAt).toISOString() }));
}

async function listHistory(db, ns, actor, input, transaction) {
    strictFields(input, ['q', 'from', 'to', 'page', 'limit']);
    const page = pagination(input.page, 1, 10000);
    const limit = pagination(input.limit, 20, 50);
    const { from, to } = input;
    if ((from !== undefined && !validDate(from)) || (to !== undefined && !validDate(to)) || (from && to && from > to)) {
        throw new AttendanceError(422, 'INVALID_CONSULTATION_PERIOD', 'Informe um período de conclusão válido.');
    }
    const search = attendanceSearch(input.q);
    const result = await db.query(`
        WITH matches AS (
            SELECT c.id, c.started_at AS "startedAt", c.finalized_at AS "finalizedAt", a.status,
                   COALESCE(p.social_name, p.full_name) AS "patientName", p.record_number::text AS "recordNumber",
                   u.full_name AS "professionalName"
            FROM ${ns}.consultations c JOIN ${ns}.attendances a ON a.id = c.attendance_id
            JOIN ${ns}.patients p ON p.id = a.patient_id JOIN ${ns}.users u ON u.id = c.started_by
            WHERE c.started_by = $actor AND c.finalized_at IS NOT NULL AND a.status = 'finalizado'
                AND ($from::date IS NULL OR c.finalized_at >= $from::date::timestamp AT TIME ZONE '${zone}')
                AND ($to::date IS NULL OR c.finalized_at < ($to::date + 1)::timestamp AT TIME ZONE '${zone}')
                ${search.pattern ? 'AND (p.full_name ILIKE $pattern OR p.social_name ILIKE $pattern OR p.record_number::text = $record)' : ''}
        ), selected AS (
            SELECT * FROM matches ORDER BY "finalizedAt" DESC, id DESC LIMIT $limit OFFSET $offset
        )
        SELECT (SELECT count(*)::int FROM matches) AS total,
            COALESCE(jsonb_agg(selected ORDER BY "finalizedAt" DESC, id DESC), '[]') AS items FROM selected
    `, { bind: { ...search, actor, from: from ?? null, to: to ?? null, limit, offset: (page - 1) * limit },
        type: QueryTypes.SELECT, plain: true, transaction });
    return { ...result, page, limit, items: formatItems(result.items) };
}

async function medicalOverview(db, ns, actor, activeAttendance, transaction, referenceTime = null) {
    const result = await db.query(`
        WITH operational_day AS (
            SELECT (COALESCE($referenceTime::timestamptz, statement_timestamp()) AT TIME ZONE '${zone}')::date AS day
        ), active AS (
            SELECT count(*) FILTER (WHERE a.status = 'aguardando_consulta')::int AS awaiting,
                   count(*) FILTER (WHERE a.status = 'em_consulta')::int AS "inConsultation"
            FROM ${ns}.attendances a JOIN ${ns}.triages t ON t.attendance_id = a.id
            LEFT JOIN ${ns}.consultations c ON c.attendance_id = a.id
            WHERE ${activeAttendance}
        ), recent AS (
            SELECT c.id, c.started_at AS "startedAt", c.finalized_at AS "finalizedAt",
                   COALESCE(p.social_name, p.full_name) AS "patientName"
            FROM ${ns}.consultations c JOIN ${ns}.attendances a ON a.id = c.attendance_id
            JOIN ${ns}.patients p ON p.id = a.patient_id
            WHERE c.started_by = $actor AND c.finalized_at IS NOT NULL AND a.status = 'finalizado'
            ORDER BY c.finalized_at DESC, c.id DESC LIMIT 8
        )
        SELECT day::text AS "operationalDate", awaiting, "inConsultation",
               (SELECT count(*)::int FROM ${ns}.consultations c JOIN ${ns}.attendances a ON a.id = c.attendance_id
                WHERE a.status = 'finalizado' AND c.finalized_at >= day::timestamp AT TIME ZONE '${zone}'
                    AND c.finalized_at < (day + 1)::timestamp AT TIME ZONE '${zone}') AS "completedToday",
               COALESCE((SELECT jsonb_agg(r ORDER BY r."finalizedAt" DESC, r.id DESC) FROM recent r), '[]') AS "recentCompletions"
        FROM operational_day CROSS JOIN active
    `, { bind: { actor, referenceTime }, type: QueryTypes.SELECT, plain: true, transaction });
    return { ...result, recentCompletions: formatItems(result.recentCompletions) };
}

module.exports = { listHistory, medicalOverview };
