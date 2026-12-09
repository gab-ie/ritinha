import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attendanceError, cancellationReasons, displayAttendanceTime } from '../src/config/attendances.js';

test('atendimento exibe dia e hora no padrão brasileiro mesmo perto da virada UTC', () => {
  assert.equal(displayAttendanceTime('2026-12-10T01:10:00.000Z'), '09/12/2026, 22:10');
  assert.equal(displayAttendanceTime(null), '—');
  assert.deepEqual(Object.keys(cancellationReasons), ['desistencia', 'registro_indevido']);
});

test('conflitos, sessão encerrada, autorização e falha de escrita têm mensagens distintas', () => {
  assert.match(attendanceError({ status: 409, code: 'ATTENDANCE_ALREADY_ACTIVE' }), /já tem um atendimento ativo/);
  assert.match(attendanceError({ status: 409, code: 'ATTENDANCE_INVALID_TRANSITION' }), /já avançou/);
  assert.match(attendanceError({ status: 401 }), /sessão foi encerrada/);
  assert.match(attendanceError({ status: 403 }), /operação não foi autorizada/);
  assert.match(attendanceError({ status: 503 }, true), /Não foi possível confirmar a operação/);
});

test('o texto de 404 identifica o recurso somente quando a API fornece o código específico', () => {
  for (const writing of [true, false]) {
    assert.equal(attendanceError({ status: 404, code: 'ATTENDANCE_NOT_FOUND' }, writing), 'Atendimento não encontrado.');
    assert.match(attendanceError({ status: 404, code: 'PATIENT_NOT_FOUND' }, writing), /^Paciente não encontrado\./);
    assert.equal(attendanceError({ status: 404, code: 'NOT_FOUND' }, writing), 'O endereço desta operação não está disponível.');
    assert.equal(attendanceError({ status: 404 }, writing), 'O endereço desta operação não está disponível.');
  }
});
