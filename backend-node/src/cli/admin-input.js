const { createInterface } = require('node:readline/promises');
const { Writable } = require('node:stream');
const { hashPassword } = require('../services/passwords');
const { BootstrapError } = require('../services/bootstrap-admin');

function requireTerminal(input, output) {
    if (!input.isTTY || !output.isTTY || typeof input.setRawMode !== 'function') {
        throw new BootstrapError('A leitura oculta da senha exige um terminal interativo.');
    }
}

async function withTerminal(input, output, signal, interact, interrupted = 'Provisionamento interrompido.') {
    requireTerminal(input, output);
    const wasRaw = input.isRaw;
    const wasFlowing = input.readableFlowing;
    const interruption = new AbortController();
    const cancel = () => interruption.abort(new BootstrapError(interrupted));
    const stop = signal ? AbortSignal.any([signal, interruption.signal]) : interruption.signal;
    let reader;
    const display = new Writable({
        write(chunk, encoding, done) {
            // Só perguntas cadastrais têm prompt. Isso também silencia texto colado entre perguntas.
            if (reader?.getPrompt()) output.write(chunk, encoding);
            done();
        }
    });
    display.on('error', cancel);
    output.on('error', cancel);
    try {
        stop.throwIfAborted();
        reader = createInterface({ input, output: display, prompt: '', terminal: true, historySize: 0 });
        if (!input.isRaw) throw new BootstrapError('Não foi possível desativar o eco do terminal.');
        reader.on('SIGINT', cancel);
        reader.on('SIGTSTP', cancel);
        reader.on('close', cancel);
        reader.on('error', cancel);
        reader.on('line', cancel);
        const ask = (label) => {
            stop.throwIfAborted();
            if (reader.line) throw new BootstrapError('Aguarde cada pergunta antes de digitar.');
            return reader.question(label, { signal: stop });
        };
        async function secret(label) {
            output.write(label);
            const value = await ask('');
            output.write('\n');
            return value;
        }
        async function newPassword() {
            const password = await secret('Senha: ');
            if (password !== await secret('Confirme a senha: ')) throw new BootstrapError('A confirmação da senha diverge.');
            const passwordHash = await hashPassword(password);
            stop.throwIfAborted();
            return passwordHash;
        }
        return await interact({ ask, secret, newPassword, signal: stop });
    } catch (error) {
        if (stop.aborted) throw new BootstrapError(interrupted);
        throw error;
    } finally {
        reader?.off('close', cancel);
        reader?.close();
        if (!!input.isRaw !== !!wasRaw) input.setRawMode(!!wasRaw);
        if (wasFlowing) input.resume();
        else input.pause();
        output.off('error', cancel);
        display.end();
    }
}

function readAdminDetails(input, output, signal) {
    return withTerminal(input, output, signal, async ({ ask, newPassword }) => ({
        fullName: await ask('Nome completo: '),
        email: await ask('E-mail: '),
        username: await ask('Username (opcional): '),
        passwordHash: await newPassword()
    }));
}

module.exports = { readAdminDetails, requireTerminal, withTerminal };
