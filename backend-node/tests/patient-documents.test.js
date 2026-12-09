const assert = require('node:assert/strict');
const { test } = require('node:test');
const { verifyCpf, verifyCns, verifyDnv } = require('../src/services/patient-documents');

test('CPF valida os dois dígitos e rejeita números repetidos', () => {
    assert.equal(verifyCpf('01234567890'), true);
    assert.equal(verifyCpf('01234567891'), false);
    assert.equal(verifyCpf('01234567880'), false);
    assert.equal(verifyCpf('11111111111'), false);
});

test('CNS distingue as numerações com prefixos 1/2 e 7/8/9', () => {
    assert.equal(verifyCns('10000000000' + '0007'), true);
    assert.equal(verifyCns('10000000006' + '0018'), true);
    assert.equal(verifyCns('700000000000005'), true);
    assert.equal(verifyCns('10000000006' + '0008'), false);
    assert.equal(verifyCns('700000000000006'), false);
});

test('DNV reconhece o formato histórico sem DV e valida os dois algoritmos documentados', () => {
    assert.equal(verifyDnv('00012345'), true);
    assert.equal(verifyDnv('43700001'), false);
    assert.equal(verifyDnv('00456958447'), true);
    assert.equal(verifyDnv('00456958448'), false);
    assert.equal(verifyDnv('30900000017'), true);
    assert.equal(verifyDnv('30900000018'), false);
});
