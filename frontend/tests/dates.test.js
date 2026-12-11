import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calendarFilterValues, displayCalendarInput, formatDateInput, parseCalendarInput } from '../src/config/dates.js';

test('datas de filtro convertem em ambas as direções e aceitam digitação sem barras', () => {
  assert.equal(formatDateInput('29022024'), '29/02/2024');
  assert.equal(parseCalendarInput(' 03042026 '), '2026-04-03');
  assert.equal(displayCalendarInput('2026-04-03'), '03/04/2026');
  assert.equal(parseCalendarInput('   '), '');
  for (const value of ['29/02/2025', '29/02/1900', '31/04/2026', '12/31/2026', '01/01/0000']) {
    assert.equal(parseCalendarInput(value), null);
  }
  assert.equal(parseCalendarInput('29/02/2000'), '2000-02-29');
});

test('data civil preserva o dia e somente horários com fuso são convertidos ao horário operacional', () => {
  assert.equal(displayCalendarInput('2026-12-10'), '10/12/2026');
  assert.equal(displayCalendarInput('2026-12-10T00:05'), '10/12/2026 00:05');
  assert.equal(displayCalendarInput('2026-12-10T00:05:00Z'), '09/12/2026, 21:05');
  assert.equal(parseCalendarInput('10122026 23:55', true), '2026-12-10T23:55');
  assert.equal(parseCalendarInput('10/12/2026 24:00', true), null);
});

test('a coleta do filtro envia ISO, conserva a limpeza e impede aplicar uma data inválida', () => {
  const input = { name: 'dataInicial', value: '02/03/2026', dataset: { calendar: 'date' } };
  const form = new FormData();
  form.set('busca', 'sintético');
  assert.deepEqual(calendarFilterValues(form, [input]), { busca: 'sintético', dataInicial: '2026-03-02' });
  input.value = '';
  assert.equal(calendarFilterValues(form, [input]).dataInicial, '');
  input.value = '31/02/2026';
  assert.equal(calendarFilterValues(form, [input]), null);
});
