import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generatePath } from 'react-router';
import { nursingPaths } from '../src/config/navigation.js';
import { triageError, triageHistoryPath } from '../src/config/triages.js';
import { parseCalendarInput } from '../src/config/dates.js';

test('ficha usa o UUID da triagem e diferencia conflitos, acesso restrito e recurso ausente', () => {
  const triageId = '3ba4c2ea-d35a-4ab2-a527-fb70cbde5fe9';
  assert.equal(generatePath(nursingPaths.form, { triageId }), '/enfermagem/ficha/' + triageId);
  assert.match(triageError({ code: 'TRIAGE_ALREADY_ASSIGNED', status: 409 }, true), /Outro profissional/);
  assert.match(triageError({ code: 'ATTENDANCE_INVALID_TRANSITION', status: 409 }, true), /saiu da fila/);
  assert.match(triageError({ code: 'TRIAGE_ACCESS_DENIED', status: 403 }), /profissional responsável/);
  assert.match(triageError({ code: 'TRIAGE_NOT_FOUND', status: 404 }), /Ficha de triagem não encontrada/);
  assert.match(triageError({ code: 'ATTENDANCE_NOT_FOUND', status: 404 }), /Atendimento não encontrado/);
  assert.match(triageError(new Error(), true), /Atualize a fila/);
});

test('histórico conserva datas civis, busca e página na consulta da Enfermagem', () => {
  const filters = { q: 'Nome & social', from: parseCalendarInput('02/11/2026'), to: parseCalendarInput('03/11/2026'), page: 2 };
  assert.equal(triageHistoryPath(filters), '/history?page=2&q=Nome+%26+social&from=2026-11-02&to=2026-11-03');
  assert.equal(triageHistoryPath({ q: '', from: '', to: '', page: 1 }), '/history?page=1');
  assert.equal(generatePath(nursingPaths.record, { triageId: 'ficha' }), '/enfermagem/registros/ficha');
});
