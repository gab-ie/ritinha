import { displayCalendarDate, formatDateInput, operationalTimeZone, parseCalendarDate } from '../config/dates.js';

const patientMasks = {
  cpf: [/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4'],
  cns: [/^(\d{3})(\d{4})(\d{4})(\d{4})$/, '$1 $2 $3 $4'],
  dnv: [/^(\d{2})(\d{8})(\d)$/, '$1-$2-$3'],
  phone: [/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3'],
  postalCode: [/^(\d{5})(\d{3})$/, '$1-$2'],
};

const saoPauloDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: operationalTimeZone, year: 'numeric', month: '2-digit', day: '2-digit',
});

export const birthDateError = 'Informe uma data de nascimento válida no formato DD/MM/AAAA, sem data futura.';

export { displayCalendarDate as displayBirthDate };

export function parseBirthDate(value, today = saoPauloDate.format(new Date())) {
  const iso = parseCalendarDate(value);
  return iso && iso <= today ? iso : null;
}

export function formatPatientField(name, value) {
  if (name === 'birthDate') return value ? formatDateInput(value) : value;
  if (!value || !Object.hasOwn(patientMasks, name)) return value;
  const [pattern, format] = patientMasks[name];
  return value.replace(pattern, format);
}

export function patientPayload(entries, withoutCpf, edited, originalBirthDate) {
  const body = {};
  for (const [name, value] of entries) {
    if (!edited || edited.has(name)) body[name] = value === '' ? null : value;
  }
  if (Object.hasOwn(body, 'birthDate')) {
    const date = parseBirthDate(body.birthDate);
    if (!date) throw new RangeError(birthDateError);
    if (date === originalBirthDate) delete body.birthDate;
    else body.birthDate = date;
  }
  if (withoutCpf && (!edited || edited.has('cpf'))) body.cpf = null;
  if (!withoutCpf && (!edited || edited.has('documentAbsenceReason'))) body.documentAbsenceReason = null;
  return body;
}
