const { AttendanceError, acceptFields } = require('./attendances');

const textLimits = {
    reason: 2000, presentIllness: 4000, reportedSymptoms: 2000, personalHistory: 2000, familyHistory: 2000,
    currentMedications: 2000, allergies: 2000, physicalExam: 4000, clinicalFindings: 2000, examResults: 2000,
    identifiedProblems: 2000, diagnosticHypotheses: 2000, diagnosis: 2000, management: 4000, requestedExams: 2000,
    instructions: 2000, followUpInterval: 160, followUpService: 160, followUpNotes: 2000
};
const clinicalFields = [...Object.keys(textLimits), 'icd10Code', 'followUpDate'];
const strictFields = (input, fields) => acceptFields(input, fields, 'CONSULTATION_FIELDS_NOT_ALLOWED');

function invalid(field, message = 'Confira o tipo, o formato e o limite do campo.') {
    return new AttendanceError(422, 'INVALID_CONSULTATION_FIELD', `${message} Campo: ${field}.`);
}

function normalize(field, value) {
    if (value === null) return null;
    if (typeof value !== 'string' || !value.isWellFormed()) throw invalid(field);
    if (field === 'followUpDate') {
        if (/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value) && value.length === 10) {
            const date = new Date(value + 'T00:00:00Z');
            if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value) return value;
        }
        throw invalid(field, 'Informe uma data de retorno válida.');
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

function consultationPatch(body) {
    strictFields(body, ['version', ...clinicalFields]);
    const { version } = body;
    if (!Number.isInteger(version) || version < 0 || version > 2147483647) throw invalid('version');
    const changes = Object.fromEntries(clinicalFields.filter(field => Object.hasOwn(body, field))
        .map(field => [field, normalize(field, body[field])]));
    return { version, changes };
}

module.exports = { textLimits, clinicalFields, strictFields, consultationPatch };
