import { displayCalendarDate, parseCalendarInput } from '../config/dates.js';

const dateFields = ['followUpDate', 'certificateFrom', 'certificateTo'];

export function medicalDraft(clinical) {
  return Object.fromEntries(Object.entries(clinical).map(([field, value]) =>
    [field, dateFields.includes(field) ? displayCalendarDate(value) : value ?? '']));
}

export function medicalPatch(record, draft) {
  const previous = medicalDraft(record.clinical);
  const body = { version: record.version };
  for (const [field, value] of Object.entries(draft)) {
    if (value === previous[field]) continue;
    let normalized = value.trim();
    if (dateFields.includes(field)) {
      normalized = parseCalendarInput(value);
      if (normalized === null) throw new RangeError('Informe datas válidas no formato DD/MM/AAAA.');
    }
    body[field] = normalized || null;
  }
  return body;
}
