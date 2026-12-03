const assert = require('node:assert/strict');
const { test } = require('node:test');

const configPath = require.resolve('../src/config/env');

function loadConfig(port) {
    const previousPort = process.env.PORT;
    const previousModule = require.cache[configPath];
    delete require.cache[configPath];

    try {
        if (port === undefined) {
            delete process.env.PORT;
        } else {
            process.env.PORT = port;
        }
        return require(configPath);
    } finally {
        if (previousPort === undefined) {
            delete process.env.PORT;
        } else {
            process.env.PORT = previousPort;
        }
        if (previousModule === undefined) {
            delete require.cache[configPath];
        } else {
            require.cache[configPath] = previousModule;
        }
    }
}

test('PORT ausente usa a porta 3000 e o host de loopback', () => {
    assert.deepEqual(loadConfig(undefined), { port: 3000, host: '127.0.0.1' });
});

test('PORT aceita dígitos decimais e os limites da faixa', () => {
    for (const [input, port] of [['1', 1], ['08080', 8080], ['65535', 65535]]) {
        assert.deepEqual(loadConfig(input), { port, host: '127.0.0.1' });
    }
});

test('PORT rejeita valores fora da faixa ou com formato inválido', () => {
    const invalidPorts = ['', '0', '65536', '-1', 'abc', '12.5', '0xBB8',
        '3e3', '+3000', ' 3000', '3000 ', '3000\n'];

    for (const port of invalidPorts) {
        assert.throws(() => loadConfig(port), { code: 'INVALID_PORT' }, JSON.stringify(port));
    }
});
