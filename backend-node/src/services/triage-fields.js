const { AttendanceError, acceptFields } = require('./attendances');

const textLimits = {
    chiefComplaint: 500, narrative: 2000, symptomOnset: 160, symptomDuration: 160, allergyDetails: 1000,
    relevantHistory: 2000, observations: 2000, measurementNotes: 1000, riskProtocol: 160, riskNotes: 1000
};
const integers = ['systolicBp', 'diastolicBp', 'heartRate', 'respiratoryRate', 'capillaryGlucose'];
const decimals = {
    temperatureC: [4, 1], oxygenSaturationPct: [4, 1], weightKg: [6, 2], heightM: [5, 3]
};
const choices = {
    allergyStatus: ['desconhecida', 'ausencia_relatada', 'presenca_relatada'],
    riskClassification: ['vermelho', 'laranja', 'amarelo', 'verde', 'azul'],
    destination: ['sala_espera', 'emergencia']
};
const riskFields = ['riskClassification', 'riskProtocol', 'riskNotes'];
const clinicalFields = [...Object.keys(textLimits), ...integers, ...Object.keys(decimals), ...Object.keys(choices)];
const columnName = field => field.replace(/[A-Z]/g, letter => '_' + letter.toLowerCase());
const labels = {
    chiefComplaint: 'Queixa principal', narrative: 'Relato complementar', symptomOnset: 'Início dos sintomas',
    symptomDuration: 'Duração dos sintomas', allergyDetails: 'Alergias relatadas', relevantHistory: 'Antecedentes',
    observations: 'Observações', measurementNotes: 'Observações das medições', riskClassification: 'Classificação atribuída',
    riskProtocol: 'Protocolo declarado', riskNotes: 'Observações da classificação', systolicBp: 'Pressão sistólica',
    diastolicBp: 'Pressão diastólica', heartRate: 'Frequência cardíaca', respiratoryRate: 'Frequência respiratória',
    capillaryGlucose: 'Glicemia capilar', temperatureC: 'Temperatura', oxygenSaturationPct: 'Saturação de oxigênio',
    weightKg: 'Peso', heightM: 'Altura', allergyStatus: 'Alergias', destination: 'Destino', version: 'Versão da ficha'
};

function invalid(field) {
    return new AttendanceError(422, 'INVALID_TRIAGE_FIELD', `${labels[field]}. Confira o formato ou o preenchimento.`);
}

function normalizeText(field, value, limit) {
    if (typeof value !== 'string' || !value.isWellFormed()) throw invalid(field);
    const normalized = value.replace(/\r\n?/g, '\n').trim().normalize('NFC');
    if (!normalized || [...normalized].length > limit || /[\p{Cc}\u2028\u2029]/u.test(normalized.replaceAll('\n', ''))
        || (field === 'riskProtocol' && normalized.includes('\n'))) throw invalid(field);
    return normalized;
}

function normalizeDecimal(field, value, [precision, scale]) {
    const pattern = new RegExp('^' + (field === 'temperatureC' ? '-?' : '') + '(?:0|[1-9]\\d{0,' +
        (precision - scale - 1) + '})(?:\\.\\d{1,' + scale + '})?$');
    if (typeof value !== 'string' || !pattern.test(value) || value !== value.trim()) throw invalid(field);
    const [whole, fraction = ''] = value.split('.');
    if (field === 'oxygenSaturationPct' && (Number(whole) > 100 || (whole === '100' && /[1-9]/.test(fraction)))) {
        throw invalid(field);
    }
    const integerPart = whole === '-0' && !/[1-9]/.test(fraction) ? '0' : whole;
    return integerPart + '.' + fraction.padEnd(scale, '0');
}

function validateVersion(body, editing) {
    acceptFields(body, editing ? ['version', ...clinicalFields] : ['version'], 'TRIAGE_FIELDS_NOT_ALLOWED');
    if (!Number.isSafeInteger(body.version) || body.version < 0 || body.version > 2147483647) throw invalid('version');
    return body.version;
}

function clinicalChanges(body) {
    const updates = {};
    for (const field of clinicalFields) {
        if (!Object.hasOwn(body, field)) continue;
        const value = body[field];
        if (value === null) updates[field] = null;
        else if (Object.hasOwn(textLimits, field)) updates[field] = normalizeText(field, value, textLimits[field]);
        else if (Object.hasOwn(decimals, field)) updates[field] = normalizeDecimal(field, value, decimals[field]);
        else if (Object.hasOwn(choices, field) && choices[field].includes(value)) updates[field] = value;
        else if (integers.includes(field) && Number.isInteger(value) && value >= 0 && value <= 32767) updates[field] = value;
        else throw invalid(field);
    }
    return updates;
}

function validateClinicalRelations(record) {
    if (record.allergyDetails !== null && record.allergyStatus !== 'presenca_relatada') throw invalid('allergyDetails');
    if (record.riskProtocol !== null && record.riskClassification === null) throw invalid('riskProtocol');
}

module.exports = { textLimits, integers, decimals, choices, riskFields, clinicalFields, columnName,
    validateVersion, clinicalChanges, validateClinicalRelations };
