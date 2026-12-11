const { QueryTypes } = require('sequelize');
const { hasPermission } = require('../config/permissions');
const { accountTransaction } = require('./accounts');
const { AttendanceError, acceptFields, attendanceNotFound, attendanceSearch, authorizeActor,
    identifier, pagination, uuid } = require('./attendances');
const { clinicalFields, riskFields, choices, columnName, validateVersion, clinicalChanges,
    validateClinicalRelations } = require('./triage-fields');
const { listTriageHistory, nursingOverview } = require('./triage-reads');

const permissions = {
    identification: 'pacientes.identificacao.consultar', queue: 'triagens.fila.consultar',
    read: 'triagens.registro.consultar', create: 'triagens.registro.criar',
    update: 'triagens.registro.atualizar', finalize: 'triagens.registro.finalizar', classify: 'triagens.risco.classificar'
};
const startPermissions = [permissions.identification, permissions.read, permissions.create];
const strictFields = (input, fields) => acceptFields(input, fields, 'TRIAGE_FIELDS_NOT_ALLOWED');

async function listQueue(Triage, actor, input) {
    strictFields(input, ['q', 'page', 'limit']);
    const page = pagination(input.page, 1, 10000);
    const limit = pagination(input.limit, 20, 50);
    const search = attendanceSearch(input.q);
    const db = Triage.sequelize;
    const ns = db.getQueryInterface().quoteIdentifier(Triage.getTableName().schema);
    const result = await db.query(`
        WITH active AS (
            SELECT id, status, patient_id, arrived_at FROM ${ns}.attendances
            WHERE status IN ('aguardando_triagem', 'em_triagem')
        ), matches AS (
            SELECT a.id, a.status, a.arrived_at AS "arrivedAt", p.record_number::text AS "recordNumber",
                   COALESCE(p.social_name, p.full_name) AS "patientName"
            FROM active a JOIN ${ns}.patients p ON p.id = a.patient_id
            ${search.pattern ? 'WHERE p.full_name ILIKE $pattern OR p.social_name ILIKE $pattern OR p.record_number::text = $record' : ''}
        ), selected AS (
            SELECT * FROM matches ORDER BY "arrivedAt", id LIMIT $limit OFFSET $offset
        ), items AS (
            SELECT s.id AS "attendanceId", s.status, s."arrivedAt", s."recordNumber", s."patientName",
                   u.full_name AS "professionalName",
                   CASE WHEN t.started_by = $actor THEN t.id END AS "ownTriageId"
            FROM selected s LEFT JOIN ${ns}.triages t ON t.attendance_id = s.id
            LEFT JOIN ${ns}.users u ON u.id = t.started_by
        )
        SELECT (SELECT count(*)::int FROM matches) AS total,
               count(*) FILTER (WHERE status = 'aguardando_triagem')::int AS awaiting,
               count(*) FILTER (WHERE status = 'em_triagem')::int AS "inTriage",
               COALESCE((SELECT jsonb_agg(i ORDER BY i."arrivedAt", i."attendanceId") FROM items i), '[]') AS items
        FROM active
    `, { bind: { ...search, actor, limit, offset: (page - 1) * limit }, type: QueryTypes.SELECT, plain: true });
    return { page, limit, ...result };
}

function validateTriageId(id) {
    if (typeof id !== 'string' || !uuid.test(id)) {
        throw new AttendanceError(400, 'INVALID_TRIAGE_ID', 'Identificador de triagem inválido.');
    }
}

function triageNotFound() {
    return new AttendanceError(404, 'TRIAGE_NOT_FOUND', 'Triagem não encontrada.');
}

function triageAccessDenied() {
    return new AttendanceError(403, 'TRIAGE_ACCESS_DENIED', 'A ficha está restrita ao profissional responsável.');
}

const detailFields = ['version', 'riskClassifiedBy', 'riskClassifiedAt', 'finalizedBy', 'finalizedAt'];

async function getTriage(Triage, id, actor, transaction, clinical = false) {
    validateTriageId(id);
    const row = await Triage.findOne({
        where: { id, startedBy: actor },
        attributes: clinical ? ['id', 'startedAt', ...detailFields, ...clinicalFields] : ['id', 'startedAt'],
        transaction, raw: true, nest: true,
        include: [
            { association: 'professional', required: true, attributes: ['full_name'] },
            { association: 'attendance', required: true, attributes: ['id', 'status', 'arrivedAt'], include: [
                { association: 'patient', required: true, attributes: ['recordNumber', 'fullName', 'socialName', 'birthDate'] }
            ] }
        ]
    });
    if (row) {
        const { id: attendanceId, arrivedAt, status, patient } = row.attendance;
        const { recordNumber, fullName, socialName, birthDate } = patient;
        const summary = { id: row.id, startedAt: row.startedAt, professionalName: row.professional.full_name,
            attendance: { id: attendanceId, arrivedAt, status, patient: { recordNumber, fullName, socialName, birthDate } } };
        if (!clinical) return summary;
        return { ...summary, version: row.version, finalizedAt: row.finalizedAt, finalizedBy: row.finalizedBy,
            riskClassifiedAt: row.riskClassifiedAt, riskClassifiedBy: row.riskClassifiedBy,
            clinical: Object.fromEntries(clinicalFields.map(field => [field, row[field]])) };
    }
    if (await Triage.findByPk(id, { attributes: ['id'], transaction })) {
        throw triageAccessDenied();
    }
    throw triageNotFound();
}

async function startTriage({ User, Attendance, Triage }, auth, input) {
    strictFields(input, ['attendanceId']);
    const id = identifier(input.attendanceId);
    const actorId = auth.user.id;
    const db = Triage.sequelize;
    const ns = db.getQueryInterface().quoteIdentifier(Triage.getTableName().schema);
    return accountTransaction(User, [actorId], ['id', 'role', 'is_active'], async ([actor], transaction) => {
        await authorizeActor(actor, auth, transaction, startPermissions);
        const current = await Attendance.findByPk(id, { attributes: ['id', 'status'], transaction, lock: transaction.LOCK.UPDATE });
        // A espera pelo atendimento pode ultrapassar o prazo da sessão já bloqueada.
        if (!await auth.sessions.find(auth.secret, transaction)) {
            throw new AttendanceError(401, 'SESSION_REQUIRED', 'Autentique-se novamente para continuar.');
        }
        if (!current) throw attendanceNotFound();
        if (current.status === 'em_triagem') {
            const existing = await Triage.findOne({ where: { attendanceId: id }, attributes: ['id', 'startedBy'], transaction });
            if (existing?.startedBy === actorId) {
                return { created: false, record: await getTriage(Triage, existing.id, actorId, transaction) };
            }
            if (existing) throw new AttendanceError(409, 'TRIAGE_ALREADY_ASSIGNED', 'Outro profissional já iniciou esta triagem.');
        }
        if (current.status !== 'aguardando_triagem') {
            throw new AttendanceError(409, 'ATTENDANCE_INVALID_TRANSITION', 'Este atendimento já saiu da fila de espera.');
        }
        const bind = { id, actor: actorId };
        const [row] = await db.query(`INSERT INTO ${ns}.triages (attendance_id, started_by)
            VALUES ($id, $actor) RETURNING id`, { bind, type: QueryTypes.SELECT, transaction });
        await db.query(`UPDATE ${ns}.attendances SET status = 'em_triagem', updated_at = statement_timestamp()
            WHERE id = $id`, { bind: { id }, transaction });
        await db.query(`INSERT INTO ${ns}.attendance_events (attendance_id, actor_id, operation, previous_status, next_status)
            VALUES ($id, $actor, 'triage_started', 'aguardando_triagem', 'em_triagem')`, { bind, transaction });
        return { created: true, record: await getTriage(Triage, row.id, actorId, transaction) };
    });
}

async function readClinicalTriage({ User, Triage }, auth, id) {
    validateTriageId(id);
    return readAuthorizedTriage(User, auth, [permissions.read],
        (actor, transaction) => getTriage(Triage, id, actor, transaction, true));
}

function readAuthorizedTriage(User, auth, required, read) {
    const actorId = auth.user.id;
    return accountTransaction(User, [actorId], ['id', 'role', 'is_active'], async ([actor], transaction) => {
        await authorizeActor(actor, auth, transaction, [permissions.identification, ...required]);
        return read(actorId, transaction);
    });
}

function readTriageHistory({ User, Triage }, auth, input) {
    strictFields(input, ['q', 'from', 'to', 'page', 'limit']);
    return readAuthorizedTriage(User, auth, [permissions.read],
        (actor, transaction) => listTriageHistory(Triage, actor, input, transaction));
}

function readNursingOverview({ User, Triage }, auth) {
    return readAuthorizedTriage(User, auth, [permissions.queue, permissions.read],
        (actor, transaction) => nursingOverview(Triage, actor, transaction));
}

async function writeTriage({ User, Attendance, Triage }, auth, id, body, finalize = false) {
    validateTriageId(id);
    const version = validateVersion(body, !finalize);
    const input = finalize ? {} : clinicalChanges(body);
    const actorId = auth.user.id;
    const db = Triage.sequelize;
    const ns = db.getQueryInterface().quoteIdentifier(Triage.getTableName().schema);
    return accountTransaction(User, [actorId], ['id', 'role', 'is_active'], async ([actor], transaction) => {
        await authorizeActor(actor, auth, transaction, [permissions.identification, permissions.read,
            finalize ? permissions.finalize : permissions.update]);
        if (riskFields.some(field => Object.hasOwn(input, field)) && !hasPermission(actor.role, permissions.classify)) {
            throw new AttendanceError(403, 'PERMISSION_DENIED', 'Você não tem permissão para registrar a classificação.');
        }
        const link = await Triage.findByPk(id, { attributes: ['attendanceId', 'startedBy'], transaction });
        if (!link) throw triageNotFound();
        if (link.startedBy !== actorId) throw triageAccessDenied();

        const attendance = await Attendance.findByPk(link.attendanceId, { attributes: ['id', 'status'],
            lock: transaction.LOCK.UPDATE, transaction });
        const current = await Triage.findByPk(id, { attributes: ['version', 'finalizedAt', ...clinicalFields],
            lock: transaction.LOCK.UPDATE, raw: true, transaction });
        if (!await auth.sessions.find(auth.secret, transaction)) {
            throw new AttendanceError(401, 'SESSION_REQUIRED', 'Autentique-se novamente para continuar.');
        }
        if (current.finalizedAt || attendance.status !== 'em_triagem') {
            throw new AttendanceError(409, 'TRIAGE_NOT_ACTIVE', 'Esta triagem já foi concluída ou deixou de estar em andamento.');
        }
        if (current.version !== version) {
            throw new AttendanceError(409, 'TRIAGE_VERSION_CONFLICT', 'A ficha foi atualizada em outra sessão. Consulte a versão atual.');
        }

        const changed = Object.keys(input).filter(field => input[field] !== current[field]);
        if (finalize) {
            if (current.destination === 'emergencia' || current.riskClassification === 'vermelho') {
                throw new AttendanceError(422, 'TRIAGE_DESTINATION_UNSUPPORTED',
                    'O fluxo operacional de emergência não está contemplado. O registro pode ser mantido como rascunho.');
            }
            if (!current.chiefComplaint || !current.riskClassification || current.destination !== 'sala_espera') {
                throw new AttendanceError(422, 'TRIAGE_FINALIZATION_INCOMPLETE', 'Salve a queixa principal, a classificação e o destino para consulta.');
            }
            if (!choices.riskClassification.includes(current.riskClassification)) {
                throw new AttendanceError(422, 'TRIAGE_LEGACY_RISK_CLASSIFICATION',
                    'Revise a classificação anterior e salve uma categoria da lista antes de concluir.');
            }
            await db.query(`UPDATE ${ns}.triages SET finalized_by = $actor WHERE id = $id`, { bind: { id, actor: actorId }, transaction });
            await db.query(`UPDATE ${ns}.attendances SET status = 'aguardando_consulta', updated_at = statement_timestamp()
                WHERE id = $attendance`, { bind: { attendance: attendance.id }, transaction });
        } else if (changed.length) {
            validateClinicalRelations({ ...current, ...input });
            const assignments = changed.map(field => columnName(field) + ' = $' + field);
            await db.query(`UPDATE ${ns}.triages SET ${assignments.join(', ')} WHERE id = $id`,
                { bind: { id, ...input }, transaction });
        }

        if (finalize || changed.length) {
            await db.query(`INSERT INTO ${ns}.triage_events
                (triage_id, attendance_id, actor_id, operation, changed_fields, previous_status, next_status)
                VALUES ($id, $attendance, $actor, $operation, $fields::text[], $previous, $next)`, {
                bind: { id, attendance: attendance.id, actor: actorId, operation: finalize ? 'triage_finalized' : 'triage_updated',
                    fields: finalize ? ['finalized_by', 'finalized_at'] : changed.map(columnName),
                    previous: finalize ? 'em_triagem' : null, next: finalize ? 'aguardando_consulta' : null }, transaction
            });
        }
        return getTriage(Triage, id, actorId, transaction, true);
    });
}

module.exports = { permissions, strictFields, listQueue, getTriage, startTriage, readClinicalTriage, writeTriage,
    readTriageHistory, readNursingOverview };
