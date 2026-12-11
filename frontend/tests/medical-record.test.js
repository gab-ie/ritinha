import assert from 'node:assert/strict';
import { test } from 'node:test';
import { consultationHistoryPath, consultationQueuePath } from '../src/config/consultations.js';
import { medicalDraft, medicalPatch } from '../src/pages/medical-record.js';

test('consulta médica converte a data civil e registra somente campos alterados', () => {
  const record = { version: 3, clinical: { reason: 'Relato sintético', followUpDate: '2028-02-29', instructions: null } };
  const draft = medicalDraft(record.clinical);
  assert.deepEqual(draft, { reason: 'Relato sintético', followUpDate: '29/02/2028', instructions: '' });
  assert.deepEqual(medicalPatch(record, draft), { version: 3 });
  assert.deepEqual(medicalPatch(record, { ...draft, reason: '', followUpDate: '30042028' }),
    { version: 3, reason: null, followUpDate: '2028-04-30' });
  assert.throws(() => medicalPatch(record, { ...draft, followUpDate: '29/02/2029' }), RangeError);
});

test('fila combina paginação, situação e pesquisa literal codificada', () => {
  assert.equal(consultationQueuePath({ q: 'Nome & %', status: 'em_consulta', page: 2 }), '/queue?page=2&q=Nome+%26+%25&status=em_consulta');
  assert.equal(consultationQueuePath({ q: '', status: '', page: 1 }), '/queue?page=1');
});

test('período do atestado e retorno preservam datas civis e distinguem limpeza e omissão', () => {
  const record = { version: 4, clinical: { followUpDate: '2028-03-02', certificateFrom: '2028-02-29', certificateTo: '2028-03-01' } };
  const draft = medicalDraft(record.clinical);
  assert.deepEqual(draft, { followUpDate: '02/03/2028', certificateFrom: '29/02/2028', certificateTo: '01/03/2028' });
  assert.deepEqual(medicalPatch(record, draft), { version: 4 });
  assert.deepEqual(medicalPatch(record, { ...draft, certificateFrom: '', certificateTo: '' }),
    { version: 4, certificateFrom: null, certificateTo: null });
  assert.equal(consultationHistoryPath({ page: 2, from: '2028-02-29', q: 'Nome & %' }),
    '/history?page=2&q=Nome+%26+%25&from=2028-02-29');
});
