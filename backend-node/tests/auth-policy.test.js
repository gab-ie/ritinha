const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readAuthConfig } = require('../src/config/auth');
const { createLoginLimits } = require('../src/services/login-limits');

const MINUTE = 60_000;

test('política institucional valida limites e exige origem HTTPS em produção', () => {
    const defaults = readAuthConfig({}, 3000);
    assert.equal(defaults.idleMs, 30 * MINUTE);
    assert.equal(defaults.absoluteMs, 720 * MINUTE);
    assert.equal(defaults.warningMs, 5 * MINUTE);
    assert.equal(defaults.origin, 'http://127.0.0.1:3000');
    for (const minutes of [15, 60]) {
        assert.equal(readAuthConfig({ SESSION_IDLE_MINUTES: String(minutes) }, 3000).idleMs, minutes * MINUTE);
    }
    for (const invalid of ['0', '', '14', '61', '30.5', 'off', ' 30', '30\n', '030']) {
        assert.throws(() => readAuthConfig({ SESSION_IDLE_MINUTES: invalid }, 3000), /15 e 60/);
    }
    for (const origin of [undefined, 'http://localhost:3000', 'https://rita.example.invalid/sub', 'null']) {
        assert.throws(() => readAuthConfig({ NODE_ENV: 'production', AUTH_ORIGIN: origin }, 3000), /HTTPS/);
    }
    assert.equal(readAuthConfig({
        NODE_ENV: 'production', AUTH_ORIGIN: 'https://rita.example.invalid'
    }, 3000).secure, true);
});

test('a janela, o sucesso e a restrição temporária delimitam as falhas por conta', () => {
    let now = 0;
    const limit = createLoginLimits(() => now);
    const fail = () => limit.forAccount('conta').finish('failure', true);
    for (let i = 0; i < 4; i++) fail();
    now += 15 * MINUTE;
    for (let i = 0; i < 4; i++) fail();
    limit.forAccount('conta').finish('success', true);
    for (let i = 0; i < 5; i++) fail();
    assert.deepEqual(limit.forAccount('conta'), { retryAfter: 60 });
    now += 59_000;
    assert.deepEqual(limit.forAccount('conta'), { retryAfter: 1 });
    now += 1000;
    assert.equal(typeof limit.forAccount('conta').finish, 'function');
});

test('limite por origem permite outra origem e libera a origem compartilhada em 30 segundos', () => {
    let now = 0;
    const limit = createLoginLimits(() => now);
    for (let i = 0; i < 60; i++) limit.fromOrigin('origem').finish('failure');
    assert.deepEqual(limit.fromOrigin('origem'), { retryAfter: 30 });
    limit.fromOrigin('outra').finish('success');
    now += 29_000;
    assert.deepEqual(limit.fromOrigin('origem'), { retryAfter: 1 });
    now += 1000;
    limit.fromOrigin('origem').finish('success');
});

test('limites reservam vagas antes de verificar e liberam em caso de erro', () => {
    const limit = createLoginLimits(() => 0);
    const firstFour = Array.from({ length: 4 }, () => limit.fromOrigin('origem'));
    assert.deepEqual(limit.fromOrigin('outra'), { retryAfter: 1 });
    firstFour.forEach((entry) => entry.finish());
    limit.fromOrigin('outra').finish('success');

    const account = Array.from({ length: 5 }, () => limit.forAccount('conta'));
    assert.deepEqual(limit.forAccount('conta'), { retryAfter: 1 });
    account.forEach((entry) => entry.finish());
    limit.forAccount('conta').finish('success', true);
});

test('os contadores têm capacidade limitada e recuperam espaço após a expiração', () => {
    let now = 0;
    const limit = createLoginLimits(() => now);
    for (let i = 0; i < 4096; i++) {
        limit.forAccount(`conta-${i}`).finish('failure');
        limit.fromOrigin(`origem-${i}`).finish('failure');
    }
    assert.deepEqual(limit.forAccount('nova'), { retryAfter: 30 });
    assert.deepEqual(limit.fromOrigin('nova'), { retryAfter: 30 });
    now += 5 * MINUTE;
    limit.fromOrigin('nova').finish('failure');
    assert.deepEqual(limit.forAccount('nova'), { retryAfter: 30 });
    now += 10 * MINUTE;
    limit.forAccount('nova').finish('failure');
});
