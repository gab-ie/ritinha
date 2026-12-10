import assert from 'node:assert/strict';
import { test } from 'node:test';
import { displayCnpj, displayMinimum, displayPhone, displayPostalCode, inventoryPayload } from '../src/pages/inventory-fields.js';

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

test('envia apenas mudanças do formulário e distingue limpar de omitir', () => {
  assert.deepEqual(inventoryPayload([['cnpj', '00.000.001/0000-55'], ['razaoSocial', ' São Teste '], ['telefone', ' ']],
    { cnpj: '00.000.001/0000-55', razaoSocial: 'São Teste', telefone: '(11) 2000-0000' }), { telefone: null });
  assert.deepEqual(inventoryPayload([['estoqueMinimo', '0,125']]), { estoqueMinimo: '0.125' });
  assert.deepEqual(inventoryPayload([['estoqueMinimo', '0']]), { estoqueMinimo: '0' });
  for (const value of ['-1', '0,1234', '1.234,5', '1e2']) {
    assert.throws(() => inventoryPayload([['estoqueMinimo', value]]), RangeError);
  }
});
