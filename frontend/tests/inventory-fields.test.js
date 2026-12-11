import assert from 'node:assert/strict';
import { test } from 'node:test';
import { displayCnpj, displayMinimum, displayPhone, displayPostalCode, inventoryPayload, lotLabel, parseInventoryDecimal } from '../src/pages/inventory-fields.js';

test('formata CNPJ numérico e alfanumérico, telefone, CEP e decimal sem perder zeros', () => {
  assert.equal(displayCnpj('00000001000055'), '00.000.001/0000-55');
  assert.equal(displayCnpj('12abc34501de35'), '12.ABC.345/01DE-35');
  assert.equal(displayCnpj('12abc34501de350'), '12abc34501de350');
  assert.equal(displayPhone('1120000000'), '(11) 2000-0000');
  assert.equal(displayPostalCode('01234567'), '01234-567');
  assert.equal(displayMinimum('0.105'), '0,105');
  assert.equal(displayMinimum('0'), '0');
  assert.equal(displayMinimum(null), undefined);
});

test('movimentação conserva a quantidade como texto e a validade como data civil', () => {
  assert.equal(parseInventoryDecimal('00010,125'), '00010.125');
  assert.equal(parseInventoryDecimal('0'), '0');
  for (const value of ['1,2345', '1.000,00', '1e2', '-1', '1000000000']) {
    assert.equal(parseInventoryDecimal(value), null);
  }
  assert.equal(lotLabel({ numeroLote: null, validade: '2026-12-10' }), 'Sem número de lote · 10/12/2026');
  assert.equal(lotLabel({ numeroLote: '000-A', validade: null }), '000-A');
});

test('envia apenas mudanças do formulário e distingue limpar de omitir', () => {
  assert.deepEqual(inventoryPayload([['cnpj', '00.000.001/0000-55'], ['razaoSocial', ' São Teste '], ['telefone', ' ']],
    { cnpj: '00.000.001/0000-55', razaoSocial: 'São Teste', telefone: '(11) 2000-0000' }), { telefone: null });
  assert.deepEqual(inventoryPayload([['estoqueMinimo', '0,125']]), { estoqueMinimo: '0.125' });
  assert.deepEqual(inventoryPayload([['estoqueMinimo', '0']]), { estoqueMinimo: '0' });
  for (const value of ['-1', '0,1234', '1.234,5', '1e2']) {
    assert.throws(() => inventoryPayload([['estoqueMinimo', value]]), RangeError);
  }
});
