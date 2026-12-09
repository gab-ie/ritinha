import assert from 'node:assert/strict';
import { test } from 'node:test';
import { displayBirthDate, formatPatientField, parseBirthDate, patientPayload } from '../src/pages/patient-fields.js';

test('formatos de apresentação preservam zeros, entradas parciais e caracteres inválidos', () => {
  for (const [name, raw, display] of [
    ['cpf', '01234567890', '012.345.678-90'],
    ['cns', '700000000000005', '700 0000 0000 0005'],
    ['dnv', '30900000017', '30-90000001-7'],
    ['dnv', '00012345', '00012345'],
    ['postalCode', '01234567', '01234-567'],
    ['phone', '1120000000', '(11) 2000-0000'],
    ['phone', '11900000000', '(11) 90000-0000'],
  ]) {
    assert.equal(formatPatientField(name, raw), display);
    assert.equal(formatPatientField(name, display), display);
    assert.equal(formatPatientField(name, raw + 'a'), raw + 'a');
    if (name !== 'phone') assert.equal(formatPatientField(name, raw.slice(0, -1)), raw.slice(0, -1));
  }
  assert.equal(formatPatientField('fullName', '  Érica d’Ávila-Sá '), '  Érica d’Ávila-Sá ');
  assert.equal(formatPatientField('cpf', '012.345.678-90 extra'), '012.345.678-90 extra');
});

test('payload cadastral envia apenas os campos alterados no PATCH e deixa o backend normalizar', () => {
  const form = new FormData();
  form.set('fullName', '  Érica d’Ávila-Sá ');
  form.set('phone', '');
  form.set('cpf', '012.345.678-90a');
  form.set('state', ' ');
  assert.deepEqual(patientPayload(form, false, new Set(['phone'])), { phone: null });
  assert.deepEqual(patientPayload(form, false, new Set(['fullName', 'state', 'cpf'])), {
    fullName: '  Érica d’Ávila-Sá ', state: ' ', cpf: '012.345.678-90a',
  });
  assert.deepEqual(patientPayload(form, false, new Set()), {});
});

test('a mudança da opção sem CPF limpa o campo condicionado mesmo quando o controle está desabilitado', () => {
  const edited = new Set(['cpf', 'documentAbsenceReason']);
  const withCpf = new FormData();
  withCpf.set('cpf', '01234567890');
  assert.deepEqual(patientPayload(withCpf, false, edited), { cpf: '01234567890', documentAbsenceReason: null });
  const withoutCpf = new FormData();
  withoutCpf.set('documentAbsenceReason', 'nao_possui');
  assert.deepEqual(patientPayload(withoutCpf, true, edited), { documentAbsenceReason: 'nao_possui', cpf: null });
  assert.deepEqual(patientPayload(withoutCpf, true, new Set()), {});
});

test('a data alterna entre o padrão brasileiro do formulário e o ISO da API', () => {
  assert.equal(displayBirthDate('2004-02-29'), '29/02/2004');
  assert.equal(displayBirthDate(null), '');
  assert.equal(formatPatientField('birthDate', '29022004'), '29/02/2004');
  assert.equal(formatPatientField('birthDate', '2902200'), '2902200');
  assert.equal(formatPatientField('birthDate', ''), '');
  assert.equal(parseBirthDate(' 29/02/2004 ', '2026-12-09'), '2004-02-29');
  assert.equal(parseBirthDate('29022004', '2026-12-09'), '2004-02-29');
});

test('valida datas completas, anos bissextos e o limite de hoje', () => {
  const today = '2026-12-09';
  for (const invalid of [
    '', ' ', '29/02', '2902200', '31/04/2020', '29/02/2025', '29/02/1900',
    '09/13/2020', '00/01/2020', '01/01/0000', '10/12/2026', '29a022004',
  ]) assert.equal(parseBirthDate(invalid, today), null, invalid);
  assert.equal(parseBirthDate('29/02/2000', today), '2000-02-29');
  assert.equal(parseBirthDate('09/12/2026', today), today);
});

test('edição preserva a data omitida ou redigitada e rejeita excluir a data obrigatória', () => {
  const original = '2004-02-29';
  const form = new FormData();
  form.set('birthDate', displayBirthDate(original));
  form.set('fullName', 'Paciente sintético');
  assert.deepEqual(patientPayload(form, false, new Set(['fullName']), original), { fullName: 'Paciente sintético' });
  form.set('birthDate', '29022004');
  assert.deepEqual(patientPayload(form, false, new Set(['birthDate']), original), {});
  form.set('birthDate', '');
  assert.throws(() => patientPayload(form, false, new Set(['birthDate']), original), /DD\/MM\/AAAA/);
  form.set('birthDate', '01/03/2004');
  assert.deepEqual(patientPayload(form, false, new Set(['birthDate']), original), { birthDate: '2004-03-01' });
});
