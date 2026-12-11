const { AttendanceError, acceptFields } = require('./attendances');

const textLimits = {
    reason: 2000, presentIllness: 4000, reportedSymptoms: 2000, personalHistory: 2000, familyHistory: 2000,
    currentMedications: 2000, allergies: 2000, physicalExam: 4000, clinicalFindings: 2000, examResults: 2000,
    identifiedProblems: 2000, diagnosticHypotheses: 2000, diagnosis: 2000, management: 4000, requestedExams: 2000,
    instructions: 2000, followUpInterval: 160, followUpService: 160, followUpNotes: 2000
};
const dateFields = ['followUpDate', 'certificateFrom', 'certificateTo'];
const clinicalFields = [...Object.keys(textLimits), 'icd10Code', ...dateFields];
const strictFields = (input, fields) => acceptFields(input, fields, 'CONSULTATION_FIELDS_NOT_ALLOWED');
const labels = {
    reason: 'Motivo da consulta', presentIllness: 'História da doença atual', reportedSymptoms: 'Sintomas relatados',
    personalHistory: 'Antecedentes pessoais', familyHistory: 'Antecedentes familiares', currentMedications: 'Medicamentos em uso',
    allergies: 'Alergias e reações adversas', physicalExam: 'Exame físico', clinicalFindings: 'Achados clínicos',
    examResults: 'Exames complementares e resultados', identifiedProblems: 'Problemas e condições',
    diagnosticHypotheses: 'Hipóteses diagnósticas', diagnosis: 'Diagnóstico', management: 'Conduta médica',
    requestedExams: 'Exames solicitados', instructions: 'Orientações', followUpInterval: 'Prazo de retorno',
    followUpService: 'Serviço ou profissional de retorno', followUpNotes: 'Observações de retorno',
    followUpDate: 'Data de retorno', certificateFrom: 'Início do período demonstrativo',
    certificateTo: 'Fim do período demonstrativo', icd10Code: 'Código CID-10', version: 'Versão da ficha'
};

function validDate(value) {
    if (typeof value !== 'string' || value.length !== 10 || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function invalid(field, message = 'Confira o tipo, o formato e o limite do campo.') {
    return new AttendanceError(422, 'INVALID_CONSULTATION_FIELD', `${labels[field]}. ${message}`);
}

function normalize(field, value) {
    if (value === null) return null;
    if (typeof value !== 'string' || !value.isWellFormed()) throw invalid(field);
    if (dateFields.includes(field)) {
        if (validDate(value)) return value;
        throw invalid(field, 'Informe uma data válida.');
    }
    if (field === 'icd10Code') {
        const code = value.trim().replace(/[a-z]/g, letter => letter.toUpperCase());
        if (/^[A-Z][0-9]{2}(\.[0-9])?$/.test(code)) return code;
        throw invalid(field, 'Informe uma categoria ou subcategoria no formato CID-10.');
    }
    const normalized = value.replace(/\r\n?/g, '\n').trim().normalize('NFC');
    if (!normalized || [...normalized].length > textLimits[field] || /[\p{Cc}\u2028\u2029]/u.test(normalized.replaceAll('\n', ''))) {
        throw invalid(field);
    }
    return normalized;
}

function consultationPatch(body, finalize = false) {
    strictFields(body, finalize ? ['version'] : ['version', ...clinicalFields]);
    const { version } = body;
    if (!Number.isInteger(version) || version < 0 || version > 2147483647) throw invalid('version');
    const changes = Object.fromEntries(clinicalFields.filter(field => Object.hasOwn(body, field))
        .map(field => [field, normalize(field, body[field])]));
    return { version, changes };
}

function validateCertificate({ certificateFrom, certificateTo }) {
    if (Boolean(certificateFrom) !== Boolean(certificateTo) || (certificateFrom && certificateFrom > certificateTo)) {
        throw invalid('certificateTo', 'Informe as duas datas do período, com o fim igual ou posterior ao início.');
    }
}

module.exports = { textLimits, dateFields, clinicalFields, strictFields, consultationPatch, validateCertificate, validDate };
