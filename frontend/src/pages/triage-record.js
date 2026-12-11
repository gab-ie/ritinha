export const allergyOptions = [
  { value: 'desconhecida', label: 'Informação desconhecida' },
  { value: 'ausencia_relatada', label: 'Ausência relatada' },
  { value: 'presenca_relatada', label: 'Presença relatada' },
];

export const riskOptions = [
  { value: 'vermelho', label: 'Vermelho — Emergência' },
  { value: 'laranja', label: 'Laranja — Muito urgente' },
  { value: 'amarelo', label: 'Amarelo — Urgente' },
  { value: 'verde', label: 'Verde — Pouco urgente' },
  { value: 'azul', label: 'Azul — Não urgente' },
];

export const riskCategory = value => riskOptions.find(option => option.value === value);

const textFields = [
  'chiefComplaint', 'narrative', 'symptomOnset', 'symptomDuration', 'allergyStatus', 'allergyDetails',
  'relevantHistory', 'observations', 'measurementNotes', 'riskClassification', 'riskProtocol', 'riskNotes', 'destination',
];
export const measurements = [
  ['systolicBp', 'Pressão arterial sistólica', 'mmHg'],
  ['diastolicBp', 'Pressão arterial diastólica', 'mmHg'],
  ['heartRate', 'Frequência cardíaca', 'bpm'],
  ['respiratoryRate', 'Frequência respiratória', 'irpm'],
  ['temperatureC', 'Temperatura', '°C', 1, 3],
  ['oxygenSaturationPct', 'Saturação de oxigênio', '%', 1, 3],
  ['weightKg', 'Peso', 'kg', 2, 4],
  ['heightM', 'Altura', 'm', 3, 2],
  ['capillaryGlucose', 'Glicemia capilar', 'mg/dL'],
];
const fields = [...textFields, ...measurements.map(([name]) => name)];

function measurementText(value) {
  return String(value).replace(/([.,]\d*?)0+$/, '$1').replace(/[.,]$/, '').replace('.', ',');
}

export function triageDraft(clinical) {
  return Object.fromEntries(fields.map(name => {
    const value = String(clinical[name] ?? '');
    return [name, textFields.includes(name) ? value : measurementText(value)];
  }));
}

export function measurementDisplay(value, unit) {
  return value === '' || value == null ? 'Não registrado' : `${measurementText(value)} ${unit}`;
}

function parseMeasurement(measurement, value) {
  const [field, label, , scale, integerDigits] = measurement;
  const message = `${label}. Confira o formato e a precisão da medição.`;
  const pattern = scale ? (field === 'temperatureC' ? /^-?\d+(?:[,.]\d+)?$/ : /^\d+(?:[,.]\d+)?$/) : /^\d+$/;
  if (!pattern.test(value)) throw new RangeError(message);

  const normalized = value.replace(',', '.').replace(/^(-?)0+(?=\d)/, '$1');
  if (!scale) {
    if (normalized.length > 5 || Number(normalized) > 32767) throw new RangeError(message);
    return Number(normalized);
  }
  const [whole, fraction = ''] = normalized.split('.');
  if (whole.replace(/^-/, '').length > integerDigits || fraction.length > scale) {
    throw new RangeError(`${label}. Use até ${integerDigits} dígitos inteiros e ${scale} ${scale === 1 ? 'casa decimal' : 'casas decimais'}.`);
  }
  return normalized;
}

export function triagePatch(record, draft) {
  const previous = triageDraft(record.clinical);
  const patch = { version: record.version };
  for (const field of fields) {
    if (draft[field] === previous[field]) continue;
    const value = draft[field].trim();
    const measurement = measurements.find(([name]) => name === field);
    if (field === 'riskClassification' && value && !riskCategory(value)) throw new RangeError('Selecione uma categoria da lista.');
    patch[field] = value && measurement ? parseMeasurement(measurement, value) : value || null;
  }
  return patch;
}

export function directionMessage(clinical, requested = false) {
  if (requested && clinical.destination === 'emergencia') {
    return 'O fluxo operacional de emergência não está contemplado. O registro pode ser mantido como rascunho.';
  }
  if (clinical.riskClassification === 'vermelho' && (clinical.destination === 'sala_espera' || requested)) {
    return 'A conclusão pelo fluxo comum de espera não está disponível para a classificação vermelha.';
  }
  return '';
}

export function finalizationMessage(clinical) {
  const direction = directionMessage(clinical, true);
  if (direction) return direction;
  if (!clinical.chiefComplaint || !clinical.riskClassification || clinical.destination !== 'sala_espera') {
    return 'Para concluir, salve a queixa principal, a classificação e o destino Sala de espera para consulta.';
  }
  if (!riskCategory(clinical.riskClassification)) return 'Revise a classificação anterior e salve uma categoria da lista antes de concluir.';
  return '';
}
