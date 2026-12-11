const { Op, QueryTypes, literal } = require('sequelize');
const { hasPermission } = require('../config/permissions');
const { accountTransaction } = require('./accounts');
const { verifyCpf, verifyCns, verifyDnv } = require('./patient-documents');

const states = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');
const reasons = ['nao_possui', 'nao_apresentado', 'impossibilitado_informar'];
const cpfFormat = /^(?:\d{11}|\d{3}\.\d{3}\.\d{3}-\d{2})$/;
const cnsFormat = /^(?:\d{15}|\d{3} \d{4} \d{4} \d{4})$/;
const textLimits = { fullName: 160, socialName: 160, parentName: 160, phone: 15, email: 254,
    street: 160, addressNumber: 20, district: 100, city: 100 };
const editable = [...Object.keys(textLimits), 'birthDate', 'cpf', 'cns', 'dnv', 'sex', 'documentAbsenceReason', 'postalCode', 'state'];
const summaryFields = ['id', 'recordNumber', 'fullName', 'socialName', 'birthDate', 'cpf', 'cns'];
const detailFields = ['id', 'recordNumber', ...editable, 'createdAt', 'updatedAt'];
const brazilianDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });

class PatientError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

function invalid(message) {
    return new PatientError(422, 'INVALID_PATIENT_DATA', message);
}

function acceptFields(object, allowed) {
    if (!object || typeof object !== 'object' || Array.isArray(object)
        || Object.keys(object).some(key => !allowed.includes(key))) {
        throw new PatientError(400, 'PATIENT_FIELDS_NOT_ALLOWED', 'A requisição contém campos não permitidos.');
    }
}

function text(value, max, label, required = false) {
    if (value === null && !required) return null;
    if (typeof value !== 'string' || !value.isWellFormed() || /[\p{Cc}\u2028\u2029]/u.test(value)) {
        throw invalid(label + ' inválido.');
    }
    const trimmed = value.trim();
    if (!trimmed && !required) return null;
    if (!trimmed || [...trimmed].length > max) throw invalid(label + ' inválido.');
    return trimmed;
}

function birthDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01'
        || value > brazilianDate.format(new Date())) throw invalid('Informe uma data de nascimento válida, sem data futura.');
    const date = new Date(value + 'T00:00:00Z');
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
        throw invalid('Informe uma data de nascimento válida.');
    }
    return value;
}

function document(value, label, format, verify) {
    const input = text(value, 25, label);
    if (input === null) return null;
    if (!format.test(input)) throw invalid('Informe um ' + label + ' válido.');
    const digits = input.replace(/[ .-]/g, '');
    if (verify && !verify(digits)) throw invalid('Informe um ' + label + ' válido.');
    return digits;
}

function choice(value, allowed, label, { max = 32, uppercase = false } = {}) {
    const input = text(value, max, label);
    const normalized = uppercase && input ? input.toUpperCase() : input;
    if (normalized !== null && !allowed.includes(normalized)) throw invalid(label + ' inválido.');
    return normalized;
}

function phone(value) {
    const match = /^(?:\(([1-9]\d)\) ?|([1-9]\d) ?)([2-5]\d{3}|9\d{4})-?(\d{4})$/.exec(value);
    if (!match) throw invalid('Informe um telefone brasileiro com DDD, fixo ou celular.');
    return (match[1] ?? match[2]) + match[3] + match[4];
}

function email(value) {
    const parts = value.split('@');
    const [local, domain] = parts;
    if (parts.length !== 2 || local.length > 64
        || !/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i.test(local)
        || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(domain)) {
        throw invalid('Informe um e-mail válido.');
    }
    return local + '@' + domain.toLowerCase();
}

const labels = {
    fullName: 'Nome completo', socialName: 'Nome social', parentName: 'Nome da filiação', phone: 'Telefone', email: 'E-mail',
    street: 'Logradouro', addressNumber: 'Número do endereço', district: 'Bairro', city: 'Município'
};

function patientData(input, creating) {
    acceptFields(input, editable);
    if (!Object.keys(input).length) throw invalid('Informe os campos a salvar.');
    const data = {};
    if (creating || Object.hasOwn(input, 'birthDate')) data.birthDate = birthDate(input.birthDate);
    for (const [field, limit] of Object.entries(textLimits)) {
        if (Object.hasOwn(input, field) || (creating && field === 'fullName')) {
            data[field] = text(input[field], limit, labels[field], field === 'fullName');
        }
    }
    if (data.email) data.email = email(data.email);
    if (data.phone) data.phone = phone(data.phone);
    if (Object.hasOwn(input, 'cpf')) data.cpf = document(input.cpf, 'CPF', cpfFormat, verifyCpf);
    if (Object.hasOwn(input, 'cns')) data.cns = document(input.cns, 'CNS', cnsFormat, verifyCns);
    if (Object.hasOwn(input, 'dnv')) data.dnv = document(input.dnv, 'DNV', /^(?:\d{8}|\d{11}|\d{2}-\d{8}-\d)$/, verifyDnv);
    if (Object.hasOwn(input, 'postalCode')) data.postalCode = document(input.postalCode, 'CEP', /^\d{5}-?\d{3}$/);
    if (Object.hasOwn(input, 'sex')) data.sex = choice(input.sex, ['feminino', 'masculino', 'indeterminado'], 'Registro de sexo');
    if (Object.hasOwn(input, 'documentAbsenceReason')) {
        data.documentAbsenceReason = choice(input.documentAbsenceReason, reasons, 'Motivo da ausência de CPF');
    }
    if (Object.hasOwn(input, 'state')) data.state = choice(input.state, states, 'Código da UF', { max: 2, uppercase: true });
    return data;
}

function validateIdentification(data) {
    if (!data.cpf && !data.documentAbsenceReason) throw invalid('Justifique a ausência de CPF.');
    if (data.cpf && data.documentAbsenceReason) throw invalid('Remova a justificativa ao informar o CPF.');
}

function project(patient, fields) {
    return Object.fromEntries(fields.map(field => [field, patient.get(field) ?? null]));
}

function summary(patient) {
    const { cpf, cns, ...fields } = project(patient, summaryFields);
    return { ...fields, cpfLastFour: cpf?.slice(-4) ?? null, cnsLastFour: cns?.slice(-4) ?? null };
}

function patientId(value) {
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
        throw new PatientError(400, 'INVALID_PATIENT_ID', 'Identificador de paciente inválido.');
    }
    return value;
}

function notFound() {
    return new PatientError(404, 'PATIENT_NOT_FOUND', 'Paciente não encontrado.');
}

function pagination(value, fallback, max) {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || Number(value) > max) {
        throw new PatientError(400, 'INVALID_PAGINATION', 'Parâmetros de paginação inválidos.');
    }
    return Number(value);
}

async function listPatients(Patient, input) {
    acceptFields(input, ['q', 'birthDate', 'page', 'limit']);
    const page = pagination(input.page, 1, 10000);
    const limit = pagination(input.limit, 20, 50);
    const where = {};
    let bind;
    if (input.birthDate !== undefined) where.birthDate = birthDate(input.birthDate);
    if (input.q !== undefined) {
        const term = text(input.q, 120, 'Termo de pesquisa', true);
        if (/^\d+$/.test(term) || cpfFormat.test(term) || cnsFormat.test(term)) {
            bind = { document: term.replace(/[ .-]/g, ''), record: term };
            where[Op.and] = literal('("cpf" = $document OR "cns" = $document OR "record_number"::text = $record)');
        } else {
            bind = { pattern: '%' + term.replace(/[\\%_]/g, '\\$&') + '%' };
            where[Op.and] = literal('("full_name" ILIKE $pattern OR "social_name" ILIKE $pattern)');
        }
    }
    const { rows, count } = await Patient.findAndCountAll({
        attributes: summaryFields, where, bind, order: [['fullName', 'ASC'], ['id', 'ASC']],
        offset: (page - 1) * limit, limit
    });
    return { items: rows.map(summary), page, limit, total: count };
}

async function getPatient(Patient, id) {
    const patient = await Patient.findByPk(patientId(id), { attributes: detailFields });
    if (!patient) throw notFound();
    return project(patient, detailFields);
}

async function insertPatient(Patient, table, data, transaction) {
    const attributes = Patient.getAttributes();
    const fields = Object.keys(data);
    const columns = fields.map(name => attributes[name].field);
    const bind = fields.map(name => data[name]);
    const [row] = await Patient.sequelize.query('INSERT INTO ' + table + ' (' + columns.join(', ') + ') VALUES ('
        + fields.map((_, index) => '$' + (index + 1)).join(', ') + ') RETURNING id',
    { bind, type: QueryTypes.SELECT, transaction });
    return Patient.findByPk(row.id, { attributes: detailFields, transaction });
}

async function writePatient(User, Patient, auth, permission, input, id) {
    const creating = id === undefined;
    const data = patientData(input, creating);
    const targetId = creating ? undefined : patientId(id);
    const actorId = auth.user.id;
    const db = Patient.sequelize;
    const generator = db.getQueryInterface().queryGenerator;
    const table = generator.quoteTable(Patient.getTableName());
    const events = generator.quoteTable({ schema: Patient.getTableName().schema, tableName: 'patient_registration_events' });

    try {
        return await accountTransaction(User, [actorId], ['id', 'role', 'is_active'], async ([actor], transaction) => {
            if (!actor?.is_active || (await auth.sessions.find(auth.secret, transaction))?.user_id !== actorId) {
                throw new PatientError(401, 'SESSION_REQUIRED', 'Autentique-se novamente para continuar.');
            }
            if (!hasPermission(actor.role, permission)) {
                throw new PatientError(403, 'PERMISSION_DENIED', 'Você não tem permissão para esta operação.');
            }
            let patient;
            let changed = Object.keys(data);
            if (creating) {
                validateIdentification(data);
                patient = await insertPatient(Patient, table, data, transaction);
            } else {
                patient = await Patient.findByPk(targetId, { attributes: detailFields, lock: transaction.LOCK.UPDATE, transaction });
                if (!patient) throw notFound();
                validateIdentification({ ...project(patient, detailFields), ...data });
                changed = changed.filter(field => patient.get(field) !== data[field]);
                if (!changed.length) return project(patient, detailFields);
                await patient.update(data, { fields: changed, transaction });
            }
            await db.query('INSERT INTO ' + events + ' (actor_id, patient_id, operation, changed_fields) '
                + 'VALUES ($actor, $patient, $operation, $fields::text[])', {
                bind: { actor: actorId, patient: patient.id, operation: creating ? 'patient_created' : 'patient_updated', fields: changed },
                transaction
            });
            return project(patient, detailFields);
        });
    } catch (error) {
        if (error.original?.code === '23505' && ['patients_cpf_key', 'patients_cns_key'].includes(error.original.constraint)) {
            const field = error.original.constraint === 'patients_cpf_key' ? 'CPF' : 'CNS';
            throw new PatientError(409, field + '_IN_USE', 'Já existe um paciente com este ' + field + '. Pesquise antes de cadastrar.');
        }
        throw error;
    }
}

module.exports = { PatientError, listPatients, getPatient, writePatient };
