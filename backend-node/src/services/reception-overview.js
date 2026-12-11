const { QueryTypes } = require('sequelize');

async function getReceptionOverview(Attendance, referenceTime = null) {
    const db = Attendance.sequelize;
    const { queryGenerator } = db.getQueryInterface();
    const attendances = queryGenerator.quoteTable(Attendance.getTableName());
    const patients = queryGenerator.quoteTable(Attendance.associations.patient.target.getTableName());

    return db.query(`
        WITH clock AS (
            SELECT COALESCE($referenceTime::timestamptz, statement_timestamp()) AS as_of
        ), operational_day AS (
            SELECT (as_of AT TIME ZONE 'America/Sao_Paulo')::date AS day, as_of FROM clock
        ), bounds AS (
            SELECT day, as_of,
                   day::timestamp AT TIME ZONE 'America/Sao_Paulo' AS starts_at,
                   (day + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo' AS ends_at
            FROM operational_day
        ), totals AS (
            SELECT count(*) FILTER (WHERE arrived_at >= starts_at AND arrived_at < ends_at) AS "arrivalsToday",
                   count(*) FILTER (WHERE status = 'aguardando_triagem') AS "awaitingTriage",
                   count(*) FILTER (WHERE status IN ('em_triagem', 'aguardando_consulta', 'em_consulta')) AS "inProgress",
                   count(*) FILTER (WHERE status = 'finalizado') AS "finalized",
                   count(*) FILTER (WHERE status = 'cancelado' AND cancelled_at >= starts_at AND cancelled_at < ends_at)
                       AS "cancellationsToday"
            FROM ${attendances} CROSS JOIN bounds
        ), movement AS (
            SELECT a.id, a.arrived_at AS "arrivedAt", a.status,
                   jsonb_build_object('fullName', p.full_name, 'socialName', p.social_name,
                                      'recordNumber', p.record_number::text) AS patient
            FROM ${attendances} a JOIN ${patients} p ON p.id = a.patient_id CROSS JOIN bounds
            WHERE a.arrived_at >= starts_at AND a.arrived_at < ends_at
            ORDER BY a.arrived_at DESC, a.id DESC
            LIMIT 10
        ), recent_events AS (
            (SELECT id, patient_id, arrived_at AS occurred_at, 'arrival_registered' AS operation
             FROM ${attendances} CROSS JOIN bounds
             WHERE arrived_at <= as_of
             ORDER BY arrived_at DESC, id DESC
             LIMIT 8)
            UNION ALL
            (SELECT id, patient_id, cancelled_at AS occurred_at, 'attendance_cancelled' AS operation
             FROM ${attendances} CROSS JOIN bounds
             WHERE status = 'cancelado' AND cancelled_at <= as_of
             ORDER BY cancelled_at DESC, id DESC
             LIMIT 8)
            ORDER BY occurred_at DESC, id DESC, operation ASC
            LIMIT 8
        ), updates AS (
            SELECT e.id AS "attendanceId", e.operation, e.occurred_at AS "occurredAt",
                   COALESCE(p.social_name, p.full_name) AS "patientName"
            FROM recent_events e JOIN ${patients} p ON p.id = e.patient_id
        )
        SELECT day::text AS "operationalDate", to_jsonb(totals) AS counts,
               COALESCE((SELECT jsonb_agg(m ORDER BY m."arrivedAt" DESC, m.id DESC) FROM movement m), '[]') AS movement,
               COALESCE((SELECT jsonb_agg(u ORDER BY u."occurredAt" DESC, u."attendanceId" DESC, u.operation ASC)
                         FROM updates u), '[]') AS "recentUpdates"
        FROM bounds CROSS JOIN totals
    `, { bind: { referenceTime }, type: QueryTypes.SELECT, plain: true });
}

module.exports = { getReceptionOverview };
