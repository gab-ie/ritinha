const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { test } = require('node:test');
const express = require('express');
const request = require('supertest');
const app = require('../src/app');
const { errorHandler } = require('../src/middlewares/errors');

async function client(t, application = app) {
    const server = createServer(application).listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise((resolve) => server.close(resolve)));
    return request(server);
}

test('health check responde 200 com JSON e cabeçalhos de segurança', async (t) => {
    const http = await client(t);
    const response = await http.get('/api/health')
        .expect(200)
        .expect('Content-Type', /^application\/json\b/)
        .expect({ status: 'ok' });

    const headers = response.headers;
    const csp = headers['content-security-policy'];
    assert.match(csp, /(?:^|;)default-src 'self'(?:;|$)/);
    assert.equal(headers['x-content-type-options'], 'nosniff');
    assert.equal(headers['x-frame-options'], 'SAMEORIGIN');
    assert.equal(headers['referrer-policy'], 'no-referrer');
    assert.equal(headers['cross-origin-opener-policy'], 'same-origin');
    assert.equal(headers['cross-origin-resource-policy'], 'same-origin');
    assert.equal(headers['x-powered-by'], undefined);

    if (app.get('env') === 'production') {
        assert.match(csp, /(?:^|;)upgrade-insecure-requests(?:;|$)/);
        assert.match(headers['strict-transport-security'], /^max-age=\d+/);
    } else {
        assert.doesNotMatch(csp, /upgrade-insecure-requests/);
        assert.equal(headers['strict-transport-security'], undefined);
    }
});

test('rota inexistente responde 404 com JSON padronizado', async (t) => {
    const http = await client(t);
    await http.get('/api/ausente')
        .expect(404)
        .expect('Content-Type', /^application\/json\b/)
        .expect({
            error: { code: 'NOT_FOUND', message: 'Recurso não encontrado.' }
        });
});

test('JSON inválido responde 400 sem devolver nem registrar o corpo', async (t) => {
    const http = await client(t);
    const log = t.mock.method(console, 'error', () => {});
    await http.post('/api/ausente')
        .type('json')
        .send('{"marcador":"dado-sintetico"')
        .expect(400)
        .expect('Content-Type', /^application\/json\b/)
        .expect({
            error: {
                code: 'INVALID_JSON',
                message: 'O corpo da requisição contém JSON inválido.'
            }
        });
    assert.equal(log.mock.callCount(), 0);
});

test('parser aceita JSON no limite e responde 413 um byte acima', async (t) => {
    const http = await client(t);
    const log = t.mock.method(console, 'error', () => {});
    const limit = 100 * 1024;
    const overhead = Buffer.byteLength(JSON.stringify({ data: '' }));
    const payload = 'x'.repeat(limit - overhead);

    await http.post('/api/ausente').send({ data: payload }).expect(404);
    await http.post('/api/ausente').send({ data: payload + 'x' })
        .expect(413)
        .expect('Content-Type', /^application\/json\b/)
        .expect({
            error: {
                code: 'PAYLOAD_TOO_LARGE',
                message: 'O corpo da requisição excede o limite permitido.'
            }
        });
    assert.equal(log.mock.callCount(), 0);
});

test('erro inesperado responde 500 e registra somente a mensagem genérica', async (t) => {
    const isolatedApp = express();
    isolatedApp.get('/falha', () => {
        throw new Error('detalhe interno sintético');
    });
    isolatedApp.use(errorHandler);

    const http = await client(t, isolatedApp);
    const log = t.mock.method(console, 'error', () => {});
    await http.get('/falha')
        .expect(500)
        .expect('Content-Type', /^application\/json\b/)
        .expect({
            error: {
                code: 'INTERNAL_ERROR',
                message: 'Ocorreu um erro interno no servidor.'
            }
        });
    assert.deepEqual(log.mock.calls.map(({ arguments: args }) => args), [
        ['Erro interno inesperado.']
    ]);
});

test('após enviar os cabeçalhos, o Express encerra a conexão e registra um erro sanitizado',
    { timeout: 5000 }, async (t) => {
        const isolatedApp = express();
        isolatedApp.set('env', 'development');
        isolatedApp.get('/resposta-parcial', (req, res) => {
            res.flushHeaders();
            throw new Error('detalhe interno sintético');
        });
        isolatedApp.use(errorHandler);

        const http = await client(t, isolatedApp);
        const { promise: logged, resolve: captureLog } = Promise.withResolvers();
        const log = t.mock.method(console, 'error', (...args) => captureLog(args));

        await assert.rejects(http.get('/resposta-parcial').timeout(2000), {
            code: 'ECONNRESET'
        });
        const args = await logged;
        assert.equal(log.mock.callCount(), 1);
        assert.equal(args.length, 1);
        const [loggedError] = args;
        assert.ok(loggedError instanceof Error);
        assert.equal(loggedError.message, 'Falha após o envio dos cabeçalhos.');
        assert.equal(loggedError.stack, undefined);
        assert.equal(loggedError.cause, undefined);
    });
