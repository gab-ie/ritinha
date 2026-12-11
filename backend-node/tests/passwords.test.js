const assert = require('node:assert/strict');
const { test } = require('node:test');
const { hashPassword, verifyPassword, PasswordError } = require('../src/services/passwords');

test('Argon2id usa o perfil esperado e salt aleatório a cada geração', async () => {
    const password = '  frase sintética de teste  ';
    const first = await hashPassword(password);
    const second = await hashPassword(password);
    assert.match(first, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    assert.notEqual(first.split('$')[4], second.split('$')[4]);
    assert.equal(await verifyPassword(first, password), true);
    assert.equal(await verifyPassword(second, password), true);
    assert.equal(await verifyPassword(first, password.trim()), false);
    assert.equal(await verifyPassword(first, password.normalize('NFD')), false);
});

test('os limites de 15 e 128 contam pontos de código Unicode e preservam espaços', async () => {
    for (const password of [' '.repeat(15), '🩺'.repeat(128)]) {
        assert.equal(await verifyPassword(await hashPassword(password), password), true);
    }
    const encoded = await hashPassword('a'.repeat(128));
    for (const invalid of [undefined, null, 123, {}, Buffer.from('abc'), '', '🩺'.repeat(14), 'a'.repeat(129),
        '🩺'.repeat(129), 'a'.repeat(15) + '\ud800']) {
        await assert.rejects(() => hashPassword(invalid), PasswordError);
        assert.equal(await verifyPassword(encoded, invalid), false);
    }
});

test('verificação recusa senha incorreta, formato inválido, outra variante e custo inesperado', async () => {
    const password = 'frase de teste sintética';
    const encoded = await hashPassword(password);
    assert.equal(await verifyPassword(encoded, password + '!'), false);
    for (const invalid of [null, 123, '', password, encoded.slice(0, -1), encoded.replace('argon2id', 'argon2i'),
        encoded.replace('19456', '99999'), encoded.replace('v=19', 'v=16'), encoded.slice(0, -1) + 'B']) {
        assert.equal(await verifyPassword(invalid, password), false);
    }
});
