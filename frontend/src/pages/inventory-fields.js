import { formatPatientField } from './patient-fields.js';
import { displayCalendarDate } from '../config/dates.js';

export function displayCnpj(value) {
  const trimmed = value?.trim();
  if (/^[a-z0-9]{2}\.[a-z0-9]{3}\.[a-z0-9]{3}\/[a-z0-9]{4}-\d{2}$/i.test(trimmed)) return trimmed.toUpperCase();
  return trimmed?.replace(/^([a-z0-9]{2})([a-z0-9]{3})([a-z0-9]{3})([a-z0-9]{4})(\d{2})$/i,
    (_, a, b, c, d, dv) => (a + '.' + b + '.' + c + '/' + d + '-' + dv).toUpperCase());
}

export const displayPhone = value => formatPatientField('phone', value);
export const displayPostalCode = value => formatPatientField('postalCode', value);
export const displayMinimum = value => value?.replace('.', ',');
export const parseInventoryDecimal = value => /^\d{1,9}(?:[,.]\d{1,3})?$/.test(value) ? value.replace(',', '.') : null;

export function lotLabel(record) {
  const number = record.numeroLote ?? 'Sem número de lote';
  return record.validade ? number + ' · ' + displayCalendarDate(record.validade) : number;
}

export function inventoryPayload(entries, original = {}) {
  const changes = {};
  for (const [field, raw] of entries) {
    const value = raw.trim();
    if (value === (original[field] ?? '')) continue;
    changes[field] = value || null;
    if (field === 'estoqueMinimo' && value) {
      const amount = parseInventoryDecimal(value);
      if (amount === null) {
        throw new RangeError('Informe o estoque mínimo com até nove dígitos inteiros e três casas decimais, sem separador de milhar.');
      }
      changes[field] = amount;
    }
  }
  return changes;
}
