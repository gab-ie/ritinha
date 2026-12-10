const { QueryTypes } = require('sequelize');
const { hasPermission } = require('../config/permissions');
const { accountTransaction } = require('./accounts');
const { AttendanceError, attendanceNotFound, attendanceSearch, authorizeActor, identifier, pagination, uuid } = require('./attendances');
const { clinicalFields, consultationPatch, strictFields, validateCertificate } = require('./consultation-fields');
const { clinicalFields: triageFields, columnName } = require('./triage-fields');
const { listHistory, medicalOverview } = require('./consultation-reads');

const permissions = {
    identification: 'pacientes.identificacao.consultar',
    summary: 'triagens.resumo.consultar',
    queue: 'atendimentos.medico.fila.consultar',
    read: 'atendimentos.medico.registro.consultar',
    create: 'atendimentos.medico.registro.criar',
    update: 'atendimentos.medico.registro.atualizar',
    finalize: 'atendimentos.medico.registro.finalizar',
    history: 'atendimentos.medico.historico.consultar'
};
const readPermissions = [permissions.read, permissions.summary];
const startPermissions = [permissions.read, permissions.create];
const writePermissions = [...readPermissions, permissions.update];
const finishPermissions = [...readPermissions, permissions.finalize, permissions.history];
const activeStatuses = ['aguardando_consulta', 'em_consulta'];
const supportedTriage = "t.finalized_at IS NOT NULL AND t.destination = 'sala_espera' AND t.risk_classification <> 'vermelho'";
const activeAttendance = `${supportedTriage} AND (
    (a.status = 'aguardando_consulta' AND c.id IS NULL) OR (a.status = 'em_consulta' AND c.id IS NOT NULL)
)`;
const medicalColumn = field => field === 'icd10Code' ? 'icd10_code' : columnName(field);

function namespace(model) {
    return model.sequelize.getQueryInterface().quoteIdentifier(model.getTableName().schema);
}

function withAuthorizedActor(User, auth, required, work) {
    const actorId = auth.user.id;
    return accountTransaction(User, [actorId], ['id', 'role', 'is_active'], async ([actor], transaction) => {
        await authorizeActor(actor, auth, transaction, [permissions.identification, ...required]);
        const result = await work(actorId, transaction, actor);
        await confirmSession(auth, transaction);
        return result;
    });
}

async function confirmSession(auth, transaction) {
    const session = await auth.sessions.find(auth.secret, transaction);
    if (session?.user_id !== auth.user.id) {
        throw new AttendanceError(401, 'SESSION_REQUIRED', 'Autentique-se novamente para continuar.');
    }
}

function validateId(id) {
    if (typeof id !== 'string' || !uuid.test(id)) {
        throw new AttendanceError(400, 'INVALID_CONSULTATION_ID', 'Identificador de consulta inválido.');
    }
}

function unavailable() {
    return new AttendanceError(404, 'CONSULTATION_NOT_FOUND', 'Consulta indisponível para este profissional.');
}

function listQueue({ User, Consultation }, auth, input) {
    strictFields(input, ['q', 'status', 'page', 'limit']);
    const page = pagination(input.page, 1, 10000);
    const limit = pagination(input.limit, 20, 50);
    const search = attendanceSearch(input.q);
    if (input.status !== undefined && !activeStatuses.includes(input.status)) {
        throw new AttendanceError(422, 'INVALID_CONSULTATION_STATUS', 'Situação inválida.');
    }
    const ns = namespace(Consultation);
    return withAuthorizedActor(User, auth, [permissions.queue, permissions.summary], async (actor, transaction) => {
        const result = await Consultation.sequelize.query(`
            WITH active AS (
                SELECT a.id AS "attendanceId", a.status, a.arrived_at AS "arrivedAt", a.patient_id,
                       t.finalized_at AS "triageFinalizedAt", t.risk_classification AS "riskClassification",
                       c.id AS consultation_id, c.started_by
                FROM ${ns}.attendances a JOIN ${ns}.triages t ON t.attendance_id = a.id
                LEFT JOIN ${ns}.consultations c ON c.attendance_id = a.id
                WHERE ${activeAttendance}
            ), matches AS (
                SELECT a.*, COALESCE(p.social_name, p.full_name) AS "patientName", p.record_number::text AS "recordNumber"
                FROM active a JOIN ${ns}.patients p ON p.id = a.patient_id
                WHERE ($status::text IS NULL OR a.status = $status)
                ${search.pattern ? 'AND (p.full_name ILIKE $pattern OR p.social_name ILIKE $pattern OR p.record_number::text = $record)' : ''}
            ), selected AS (
                SELECT * FROM matches ORDER BY "arrivedAt", "attendanceId" LIMIT $limit OFFSET $offset
            ), items AS (
                SELECT s."attendanceId", s.status, s."arrivedAt", s."triageFinalizedAt", s."riskClassification",
                       s."patientName", s."recordNumber", u.full_name AS "professionalName",
                       CASE WHEN s.started_by = $actor THEN s.consultation_id END AS "ownConsultationId"
                FROM selected s LEFT JOIN ${ns}.users u ON u.id = s.started_by
            )
            SELECT (SELECT count(*)::int FROM matches) AS total,
                   count(*) FILTER (WHERE status = 'aguardando_consulta')::int AS awaiting,
                   count(*) FILTER (WHERE status = 'em_consulta')::int AS "inConsultation",
                   COALESCE((SELECT jsonb_agg(i ORDER BY i."arrivedAt", i."attendanceId") FROM items i), '[]') AS items
            FROM active
        `, { bind: { ...search, actor, status: input.status ?? null, limit, offset: (page - 1) * limit },
            type: QueryTypes.SELECT, plain: true, transaction });
        return { page, limit, ...result, items: result.items.map(item => ({ ...item,
            arrivedAt: new Date(item.arrivedAt).toISOString(), triageFinalizedAt: new Date(item.triageFinalizedAt).toISOString() })) };
    });
}

async function recordDetail({ Consultation, Triage }, id, actor, transaction) {
    const record = await Consultation.findOne({
        where: { id, startedBy: actor },
        attributes: ['id', 'startedBy', 'startedAt', 'updatedAt', 'version', 'finalizedBy', 'finalizedAt',
            'examRequestedAt', 'certificateRecordedAt', ...clinicalFields],
        raw: true, nest: true, transaction,
        include: [
            { association: 'professional', required: true, attributes: ['full_name', 'professional_council',
                'professional_registration', 'professional_state'] },
            { association: 'attendance', required: true, where: { status: ['em_consulta', 'finalizado'] },
                attributes: ['id', 'arrivedAt', 'status'], include: [
                    { association: 'patient', required: true, attributes: ['fullName', 'socialName', 'birthDate', 'recordNumber'] }
                ] }
        ]
    });
    if (!record || (record.attendance.status === 'finalizado') !== Boolean(record.finalizedAt)) throw unavailable();
    const triage = await Triage.findOne({
        where: { attendanceId: record.attendance.id, destination: 'sala_espera' },
        attributes: ['startedBy', 'startedAt', 'finalizedBy', 'finalizedAt', 'riskClassifiedBy', 'riskClassifiedAt', ...triageFields],
        include: [{ association: 'professional', required: true, attributes: ['full_name'] }],
        raw: true, nest: true, transaction
    });
    if (!triage?.finalizedAt || triage.riskClassification === 'vermelho') throw unavailable();
    const { professional, attendance, startedAt, updatedAt, version } = record;
    const { fullName, socialName, birthDate, recordNumber } = attendance.patient;
    return {
        id: record.id, startedAt, updatedAt, version, finalizedBy: record.finalizedBy, finalizedAt: record.finalizedAt,
        attendance: { id: attendance.id, arrivedAt: attendance.arrivedAt, status: attendance.status,
            patient: { fullName, socialName, birthDate, recordNumber } },
        professional: { id: record.startedBy, name: professional.full_name, council: professional.professional_council,
            registration: professional.professional_registration, state: professional.professional_state },
        clinical: Object.fromEntries(clinicalFields.map(field => [field, record[field]])),
        documents: {
            examRequest: record.requestedExams ? { createdAt: record.examRequestedAt, authorId: record.startedBy } : null,
            demonstrationCertificate: record.certificateFrom ?
                { createdAt: record.certificateRecordedAt, authorId: record.startedBy } : null
        },
        triage: {
            startedBy: triage.startedBy, professionalName: triage.professional.full_name, startedAt: triage.startedAt,
            finalizedBy: triage.finalizedBy, finalizedAt: triage.finalizedAt,
            riskClassifiedBy: triage.riskClassifiedBy, riskClassifiedAt: triage.riskClassifiedAt,
            clinical: Object.fromEntries(triageFields.map(field => [field, triage[field]]))
        }
    };
}

function readConsultation(models, auth, id) {
    validateId(id);
    return withAuthorizedActor(models.User, auth, readPermissions, async (actor, transaction, account) => {
        const record = await recordDetail(models, id, actor, transaction);
        if (record.finalizedAt && !hasPermission(account.role, permissions.history)) {
            throw new AttendanceError(403, 'PERMISSION_DENIED', 'Você não tem permissão para esta operação.');
        }
        return record;
    });
}

function readHistory({ User, Consultation }, auth, input) {
    return withAuthorizedActor(User, auth, [permissions.history],
        (actor, transaction) => listHistory(Consultation.sequelize, namespace(Consultation), actor, input, transaction));
}

function readOverview({ User, Consultation }, auth, input) {
    strictFields(input, []);
    return withAuthorizedActor(User, auth, [permissions.queue, permissions.history],
        (actor, transaction) => medicalOverview(Consultation.sequelize, namespace(Consultation), actor, activeAttendance, transaction));
}

function audit(Consultation, transaction, { id, attendance, actor, operation, fields, previous = null, next = null }) {
    return Consultation.sequelize.query(`INSERT INTO ${namespace(Consultation)}.consultation_events
        (consultation_id, attendance_id, actor_id, operation, changed_fields, previous_status, next_status)
        VALUES ($id, $attendance, $actor, $operation, $fields::text[], $previous, $next)`, {
        bind: { id, attendance, actor, fields, operation, previous, next }, transaction
    });
}

function lockAttendance(Attendance, id, transaction) {
    return Attendance.findByPk(id, { attributes: ['id', 'status'], transaction, lock: transaction.LOCK.UPDATE });
}

function startConsultation({ User, Attendance, Consultation }, auth, body) {
    strictFields(body, ['attendanceId']);
    const attendance = identifier(body.attendanceId);
    const { sequelize } = Consultation;
    const ns = namespace(Consultation);
    return withAuthorizedActor(User, auth, startPermissions, async (actor, transaction) => {
        const current = await lockAttendance(Attendance, attendance, transaction);
        await confirmSession(auth, transaction);
        if (!current) throw attendanceNotFound();
        const triage = await sequelize.query(`SELECT t.attendance_id FROM ${ns}.triages t
            WHERE t.attendance_id = $attendance AND ${supportedTriage}`,
        { bind: { attendance }, type: QueryTypes.SELECT, plain: true, transaction });
        const existing = await Consultation.findOne({ where: { attendanceId: attendance },
            attributes: ['id', 'startedBy'], transaction });
        if (triage && existing && current.status === 'em_consulta') {
            if (existing.startedBy === actor) return { created: false, id: existing.id, attendanceId: current.id };
            throw new AttendanceError(409, 'CONSULTATION_ALREADY_ASSIGNED', 'Outro profissional já iniciou esta consulta.');
        }
        if (!triage || existing || current.status !== 'aguardando_consulta') {
            throw new AttendanceError(409, 'ATTENDANCE_INVALID_TRANSITION', 'Atendimento indisponível para iniciar a consulta.');
        }

        const [row] = await sequelize.query(`INSERT INTO ${ns}.consultations (attendance_id, started_by)
            VALUES ($attendance, $actor) RETURNING id`, { bind: { attendance, actor }, type: QueryTypes.SELECT, transaction });
        await sequelize.query(`UPDATE ${ns}.attendances SET status = 'em_consulta', updated_at = statement_timestamp()
            WHERE id = $attendance`, { bind: { attendance }, transaction });
        await audit(Consultation, transaction, { id: row.id, attendance, actor, operation: 'consultation_started',
            fields: ['started_by', 'started_at'], previous: 'aguardando_consulta', next: 'em_consulta' });
        return { created: true, id: row.id, attendanceId: current.id };
    });
}

function updateConsultation(models, auth, id, body, finalize = false) {
    validateId(id);
    const { changes, version } = consultationPatch(body, finalize);
    const { User, Attendance, Consultation } = models;
    const ns = namespace(Consultation);
    return withAuthorizedActor(User, auth, finalize ? finishPermissions : writePermissions, async (actor, transaction) => {
        const link = await Consultation.findOne({ where: { id, startedBy: actor }, attributes: ['attendanceId'], transaction });
        if (!link) throw unavailable();
        const attendance = await lockAttendance(Attendance, link.attendanceId, transaction);
        const current = await Consultation.findOne({ where: { id, startedBy: actor }, attributes: ['version', 'finalizedAt', ...clinicalFields],
            raw: true, transaction, lock: transaction.LOCK.UPDATE });
        await confirmSession(auth, transaction);
        if (current?.finalizedAt && attendance?.status === 'finalizado') {
            if (finalize && (version === current.version || version === current.version - 1)) {
                return recordDetail(models, id, actor, transaction);
            }
            throw new AttendanceError(409, 'CONSULTATION_FINALIZED', 'A consulta já foi finalizada.');
        }
        if (!current || attendance?.status !== 'em_consulta') throw unavailable();
        if (current.version !== version) {
            throw new AttendanceError(409, 'CONSULTATION_VERSION_CONFLICT', 'A ficha foi atualizada em outra sessão. Consulte a versão atual.');
        }
        const changed = Object.keys(changes).filter(field => changes[field] !== current[field]);
        if (finalize) {
            if (!current.reason?.trim() || !current.management?.trim()) {
                throw new AttendanceError(422, 'CONSULTATION_FINALIZATION_INCOMPLETE', 'Salve o motivo da consulta e a conduta médica antes de finalizar.');
            }
            const bind = { id, actor, attendance: attendance.id };
            await Consultation.sequelize.query(`UPDATE ${ns}.consultations SET finalized_by = $actor WHERE id = $id`, { bind, transaction });
            await Consultation.sequelize.query(`UPDATE ${ns}.attendances SET status = 'finalizado', updated_at = statement_timestamp()
                WHERE id = $attendance`, { bind, transaction });
            await audit(Consultation, transaction, { ...bind, operation: 'consultation_finalized',
                fields: ['finalized_by', 'finalized_at'], previous: 'em_consulta', next: 'finalizado' });
        } else if (changed.length) {
            validateCertificate({ ...current, ...changes });
            const assignments = changed.map(field => `${medicalColumn(field)} = $${field}`);
            await Consultation.sequelize.query(`UPDATE ${ns}.consultations
                SET ${assignments.join(', ')} WHERE id = $id`, { bind: { id, ...changes }, transaction });
            await audit(Consultation, transaction, { id, attendance: attendance.id, actor, operation: 'consultation_updated',
                fields: changed.map(medicalColumn) });
        }
        return recordDetail(models, id, actor, transaction);
    });
}

module.exports = { permissions, readPermissions, startPermissions, writePermissions, finishPermissions, listQueue,
    readConsultation, startConsultation, updateConsultation, readHistory, readOverview };
