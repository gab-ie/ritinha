import assert from 'node:assert/strict';
import { test } from 'node:test';
import { directionMessage, finalizationMessage, measurementDisplay, riskCategory, riskOptions, triageDraft, triagePatch } from '../src/pages/triage-record.js';

test('o rascunho envia somente campos alterados, conserva a versão e distingue limpeza de ausência', () => {
  const record = { version: 3, clinical: { chiefComplaint: 'Sintética', weightKg: '70.00',
    riskProtocol: 'Protocolo declarado', allergyStatus: null } };
  const draft = triageDraft(record.clinical);
  assert.equal(draft.weightKg, '70');
  assert.equal(draft.allergyStatus, '');
  assert.deepEqual(triagePatch(record, draft), { version: 3 });
  assert.deepEqual(triagePatch(record, { ...draft, allergyStatus: 'desconhecida', riskProtocol: '', weightKg: '65,25', heartRate: '70' }),
    { version: 3, allergyStatus: 'desconhecida', riskProtocol: null, weightKg: '65.25', heartRate: 70 });
  assert.throws(() => triagePatch(record, { ...draft, weightKg: '1e2' }), RangeError);
  assert.throws(() => triagePatch(record, { ...draft, heartRate: '1,5' }), RangeError);
});

test('a indicação de conclusão usa o rascunho persistido e reserva emergência para registro', () => {
  const clinical = { chiefComplaint: 'Sintética', riskClassification: 'verde', destination: 'sala_espera' };
  assert.equal(finalizationMessage(clinical), '');
  assert.match(finalizationMessage({ ...clinical, riskClassification: null }), /salve a queixa/);
  assert.match(finalizationMessage({ ...clinical, destination: 'emergencia' }), /fluxo operacional de emergência/);
  assert.match(finalizationMessage({ ...clinical, riskClassification: 'vermelho' }), /fluxo comum de espera/);
});

test('omitir zeros finais muda só a apresentação e não gera edição de medições recuperadas', () => {
  const record = { version: 8, clinical: { heightM: '1.730', weightKg: '63.30', temperatureC: '36.0', oxygenSaturationPct: '0.0' } };
  const draft = triageDraft(record.clinical);
  assert.equal(draft.heightM, '1,73');
  assert.equal(draft.weightKg, '63,3');
  assert.equal(draft.temperatureC, '36');
  assert.equal(draft.oxygenSaturationPct, '0');
  assert.deepEqual(triagePatch(record, draft), { version: 8 });
  assert.equal(measurementDisplay('1.050', 'm'), '1,05 m');
  assert.equal(measurementDisplay('1.003', 'm'), '1,003 m');
  assert.equal(measurementDisplay('100', 'mmHg'), '100 mmHg');
  assert.equal(measurementDisplay('0.0', '%'), '0 %');
  assert.equal(measurementDisplay(null, '°C'), 'Não registrado');
});

test('emergência mostra motivo somente ao solicitar conclusão e vermelho com espera avisa no direcionamento', () => {
  const emergency = { riskClassification: 'vermelho', destination: 'emergencia' };
  assert.equal(directionMessage(emergency), '');
  assert.match(directionMessage(emergency, true), /fluxo operacional de emergência/);
  assert.match(directionMessage({ ...emergency, destination: 'sala_espera' }), /fluxo comum de espera/);
  assert.equal(directionMessage({ riskClassification: 'verde', destination: 'sala_espera' }, true), '');
});

test('as medições preservam vírgula, precisão e unidades, incluindo zero e ausência', () => {
  const record = { version: 0, clinical: {} };
  const empty = triageDraft(record.clinical);
  const measurements = { ...empty, systolicBp: '120', diastolicBp: '80', temperatureC: '36,5', weightKg: '00062,50', heightM: '1,753' };
  assert.deepEqual(triagePatch(record, measurements), {
    version: 0, systolicBp: 120, diastolicBp: 80, temperatureC: '36.5', weightKg: '62.50', heightM: '1.753',
  });
  for (const invalid of [{ heightM: '1,7534' }, { weightKg: '1.234,56' }, { temperatureC: '36,54' },
    { weightKg: '12345678,01' }, { systolicBp: '9'.repeat(400) }]) {
    assert.throws(() => triagePatch(record, { ...empty, ...invalid }), RangeError);
  }
  assert.equal(measurementDisplay('1.753', 'm'), '1,753 m');
  assert.equal(measurementDisplay(120, 'mmHg'), '120 mmHg');
  assert.equal(measurementDisplay(0, 'mg/dL'), '0 mg/dL');
  assert.equal(measurementDisplay(null, 'mg/dL'), 'Não registrado');
  assert.equal(measurementDisplay('', 'mmHg'), 'Não registrado');
});

test('as categorias têm códigos e rótulos e o texto legado é mantido até uma escolha explícita', () => {
  assert.deepEqual(riskOptions.map(option => option.value), ['vermelho', 'laranja', 'amarelo', 'verde', 'azul']);
  assert.equal(riskCategory('vermelho').label, 'Vermelho — Emergência');
  assert.equal(riskCategory('Verde'), undefined);
  assert.equal(riskCategory(''), undefined);
  const record = { version: 1, clinical: { riskClassification: 'Descrição antiga', chiefComplaint: 'Sintética', destination: 'sala_espera' } };
  const draft = triageDraft(record.clinical);
  assert.deepEqual(triagePatch(record, { ...draft, narrative: 'Complemento' }), { version: 1, narrative: 'Complemento' });
  assert.deepEqual(triagePatch(record, { ...draft, riskClassification: 'azul' }), { version: 1, riskClassification: 'azul' });
  assert.deepEqual(triagePatch(record, { ...draft, riskClassification: '' }), { version: 1, riskClassification: null });
  assert.throws(() => triagePatch(record, { ...draft, riskClassification: 'Outra descrição' }), RangeError);
  assert.match(finalizationMessage(record.clinical), /classificação anterior/);
});
