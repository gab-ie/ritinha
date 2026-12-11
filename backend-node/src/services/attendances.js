const { Op, QueryTypes, literal } = require('sequelize');
const { hasPermission } = require('../config/permissions');
const { accountTransaction } = require('./accounts');

const permissions = Object.freeze({
    read: 'atendimentos.administrativo.consultar',
    arrival: 'atendimentos.chegada.registrar',
    cancel: 'atendimentos.administrativo.cancelar'
});
const initialStatus = 'aguardando_triagem';
const cancelledStatus = 'cancelado';
const statuses = [initialStatus, 'em_triagem', 'aguardando_consulta', 'em_consulta', 'finalizado', cancelledStatus];
const reasons = ['desistencia', 'registro_indevido'];
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const fields = ['id', 'patientId', 'registeredBy', 'arrivedAt', 'status', 'cancelledAt', 'cancelledBy',
    'cancellationReason', 'createdAt', 'updatedAt'];
const projection = {
    attributes: fields,
    include: [{ association: 'patient', required: true, attributes: ['id', 'recordNumber', 'fullName', 'socialName', 'birthDate'] }]
};

class AttendanceError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

function acceptFields(input, allowed, code = 'ATTENDANCE_FIELDS_NOT_ALLOWED') {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key))) {
        throw new AttendanceError(400, code, 'A requisição contém campos não permitidos.');
    }
}

function identifier(value, patient = false) {
    if (typeof value !== 'string' || !uuid.test(value)) {
        throw new AttendanceError(400, patient ? 'INVALID_PATIENT_ID' : 'INVALID_ATTENDANCE_ID',
            patient ? 'Identificador de paciente inválido.' : 'Identificador de atendimento inválido.');
    }
    return value;
}

function attendanceNotFound() {
    return new AttendanceError(404, 'ATTENDANCE_NOT_FOUND', 'Atendimento não encontrado.');
}

function pagination(value, fallback, max) {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || Number(value) > max) {
        throw new AttendanceError(400, 'INVALID_PAGINATION', 'Parâmetros de paginação inválidos.');
    }
    return Number(value);
}

function attendanceSearch(q) {
    if (q === undefined) return {};
    if (typeof q !== 'string' || !q.isWellFormed() || /[\p{Cc}\u2028\u2029]/u.test(q) || [...q.trim()].length > 120) {
        throw new AttendanceError(422, 'INVALID_ATTENDANCE_SEARCH', 'Termo de pesquisa inválido.');
    }
    const term = q.trim();
    return term ? { pattern: '%' + term.replace(/[\\%_]/g, '\\$&') + '%', record: term } : {};
}

async function listAttendances(Attendance, input) {
    acceptFields(input, ['q', 'status', 'patientId', 'page', 'limit']);
    const page = pagination(input.page, 1, 10000);
    const limit = pagination(input.limit, 20, 50);
    const where = {};
    if (input.patientId !== undefined) where.patientId = identifier(input.patientId, true);
    if (input.status !== undefined) {
        if (!statuses.includes(input.status)) throw new AttendanceError(422, 'INVALID_ATTENDANCE_STATUS', 'Situação inválida.');
        where.status = input.status;
    }
    const bind = attendanceSearch(input.q);
    if (bind.pattern) {
        where[Op.and] = literal('("patient"."full_name" ILIKE $pattern OR "patient"."social_name" ILIKE $pattern '
            + 'OR "patient"."record_number"::text = $record)');
    }
    const { rows, count } = await Attendance.findAndCountAll({
        ...projection, where, bind, order: [['arrivedAt', 'DESC'], ['id', 'DESC']], offset: (page - 1) * limit, limit
    });
    return { items: rows, page, limit, total: count };
}

async function getAttendance(Attendance, id, transaction) {
    const attendance = await Attendance.findByPk(identifier(id), { ...projection, transaction });
    if (!attendance) throw attendanceNotFound();
    return attendance;
}

async function authorizeActor(actor, auth, transaction, required) {
    const session = actor?.is_active && await auth.sessions.find(auth.secret, transaction, { lock: true });
    if (session?.user_id !== auth.user.id) {
        throw new AttendanceError(401, 'SESSION_REQUIRED', 'Autentique-se novamente para continuar.');
    }
    if (!required.every(permission => hasPermission(actor.role, permission))) {
        throw new AttendanceError(403, 'PERMISSION_DENIED', 'Você não tem permissão para esta operação.');
    }
}

async function writeAttendance(User, Attendance, auth, input, id) {
    const creating = id === undefined;
    const permission = creating ? permissions.arrival : permissions.cancel;
    acceptFields(input, creating ? ['patientId'] : ['reason']);
    const target = creating ? identifier(input.patientId, true) : identifier(id);
    if (!creating && !reasons.includes(input.reason)) {
        throw new AttendanceError(422, 'INVALID_CANCELLATION_REASON', 'Selecione um motivo de cancelamento válido.');
    }

    const actorId = auth.user.id;
    const db = Attendance.sequelize;
    const generator = db.getQueryInterface().queryGenerator;
    const table = generator.quoteTable(Attendance.getTableName());
    const events = generator.quoteTable({ schema: Attendance.getTableName().schema, tableName: 'attendance_events' });
    const Patient = Attendance.associations.patient.target;

    try {
        return await accountTransaction(User, [actorId], ['id', 'role', 'is_active'], async ([actor], transaction) => {
            await authorizeActor(actor, auth, transaction, [permission]);

            let attendanceId = target;
            if (creating) {
                if (!await Patient.findByPk(target, { attributes: ['id'], transaction })) {
                    throw new AttendanceError(404, 'PATIENT_NOT_FOUND', 'Paciente não encontrado.');
                }
                const [row] = await db.query('INSERT INTO ' + table + ' (patient_id, registered_by) VALUES ($patient, $actor) RETURNING id',
                    { bind: { patient: target, actor: actorId }, type: QueryTypes.SELECT, transaction });
                attendanceId = row.id;
            } else {
                const current = await Attendance.findByPk(target, { attributes: ['id', 'status'], lock: transaction.LOCK.UPDATE, transaction });
                if (!current) throw attendanceNotFound();
                if (current.status === cancelledStatus) return getAttendance(Attendance, target, transaction);
                if (current.status !== initialStatus) {
                    throw new AttendanceError(409, 'ATTENDANCE_INVALID_TRANSITION', 'O atendimento já avançou e não pode ser cancelado pela Recepção.');
                }
                await db.query('UPDATE ' + table + ' SET status = $status, cancelled_at = statement_timestamp(), '
                    + 'cancelled_by = $actor, cancellation_reason = $reason, updated_at = statement_timestamp() WHERE id = $id',
                { bind: { status: cancelledStatus, actor: actorId, reason: input.reason, id: target }, transaction });
            }

            await db.query('INSERT INTO ' + events + ' (attendance_id, actor_id, operation, previous_status, next_status) '
                + 'VALUES ($id, $actor, $operation, $previous, $next)', {
                bind: {
                    id: attendanceId, actor: actorId, operation: creating ? 'arrival_registered' : 'attendance_cancelled',
                    previous: creating ? null : initialStatus, next: creating ? initialStatus : cancelledStatus
                },
                transaction
            });
            return getAttendance(Attendance, attendanceId, transaction);
        });
    } catch (error) {
        if (error.original?.code === '23505' && error.original.constraint === 'attendances_one_active_per_patient') {
            throw new AttendanceError(409, 'ATTENDANCE_ALREADY_ACTIVE', 'Este paciente já tem um atendimento ativo.');
        }
        throw error;
    }
}

module.exports = { AttendanceError, permissions, listAttendances, getAttendance, writeAttendance,
    acceptFields, attendanceSearch, attendanceNotFound, authorizeActor, identifier, pagination, uuid };
