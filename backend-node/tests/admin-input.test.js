const assert = require('node:assert/strict');
const { once } = require('node:events');
const { PassThrough } = require('node:stream');
const { test } = require('node:test');
const { readAdminDetails } = require('../src/cli/admin-input');
const { main } = require('../src/cli/bootstrap-admin');
const { verifyPassword } = require('../src/services/passwords');

function terminal() {
    const input = new PassThrough();
    const output = new PassThrough();
    input.isTTY = output.isTTY = true;
    input.isRaw = false;
    input.setRawMode = (enabled) => { input.isRaw = enabled; };
    let transcript = '';
    output.on('data', (chunk) => { transcript += chunk.toString(); });
    return {
        input, output, transcript: () => transcript,
        async waitFor(prompt) {
            while (!transcript.includes(prompt)) {
                await once(output, 'data', { signal: AbortSignal.timeout(2000) });
            }
        }
    };
}

async function enterIdentity(tty) {
    for (const [prompt, answer] of [['Nome completo', 'Pessoa Sintética'], ['E-mail', 'teste@example.invalid'],
        ['Username', '']]) {
        await tty.waitFor(prompt);
        tty.input.write(answer + '\r');
    }
    await tty.waitFor('Senha: ');
}

test('a entrada oculta devolve somente dados cadastrais e hash, preservando a senha exata', async () => {
    const tty = terminal();
    const password = '  segredo sintético 🩺  ';
    const reading = readAdminDetails(tty.input, tty.output);
    await enterIdentity(tty);
    tty.input.write(password + '\r');
    await tty.waitFor('Confirme a senha: ');
    tty.input.write(password + '\r');
    const result = await reading;
    assert.deepEqual(Object.keys(result).sort(), ['email', 'fullName', 'passwordHash', 'username']);
    assert.equal(await verifyPassword(result.passwordHash, password), true);
    assert.equal(tty.transcript().includes('segredo'), false);
    assert.equal(tty.transcript().includes(result.passwordHash), false);
    assert.equal(tty.input.isRaw, false);
    assert.equal(tty.input.isPaused(), true);
});

test('divergência, Ctrl+C, fim da entrada e sinal externo restauram o terminal', async () => {
    for (const action of ['mismatch', 'ctrl-c', 'eof', 'signal']) {
        const tty = terminal();
        const controller = new AbortController();
        const rejected = assert.rejects(() => readAdminDetails(tty.input, tty.output, controller.signal),
            action === 'mismatch' ? /confirmação/ : /interrompido/);
        await enterIdentity(tty);
        tty.input.write('segredo sintético');
        if (action === 'mismatch') {
            tty.input.write('\r');
            await tty.waitFor('Confirme a senha: ');
            tty.input.write('outra frase sintética\r');
        } else if (action === 'ctrl-c') tty.input.write('\x03');
        else if (action === 'eof') tty.input.end();
        else controller.abort();
        await rejected;
        assert.equal(tty.input.isRaw, false);
        assert.equal(tty.transcript().includes('segredo'), false);
        assert.equal(tty.transcript().includes('outra frase'), false);
    }
});

test('o comando exige ambiente explícito, recusa argumentos extras e exige leitura oculta', async () => {
    const tty = terminal();
    for (const args of [[], ['production'], ['test', 'argumento-indevido']]) {
        await assert.rejects(() => main(args, tty.input, tty.output), /Uso:/);
    }
    tty.input.isTTY = false;
    await assert.rejects(() => main(['test'], tty.input, tty.output), /terminal interativo/);
    tty.input.isTTY = true;
    tty.input.setRawMode = () => {};
    await assert.rejects(() => readAdminDetails(tty.input, tty.output), /desativar o eco/);
    assert.equal(tty.transcript(), '');
});

test('texto colado após a identificação não aparece no terminal nem preenche a próxima pergunta', async () => {
    const tty = terminal();
    tty.input.isRaw = true;
    tty.input.resume();
    const rejected = assert.rejects(() => readAdminDetails(tty.input, tty.output), /interrompido|Aguarde/);
    await tty.waitFor('Nome completo');
    tty.input.write('Pessoa Sintética\rsegredo indevido\r');
    await rejected;
    assert.equal(tty.transcript().includes('segredo'), false);
    assert.equal(tty.input.isRaw, true);
    assert.equal(tty.input.readableFlowing, true);
});
