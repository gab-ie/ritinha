import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generatePath } from 'react-router';
import { nursingPaths } from '../src/config/navigation.js';
import { triageError } from '../src/config/triages.js';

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
