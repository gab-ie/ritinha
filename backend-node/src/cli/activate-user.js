const { readAuthConfig } = require('../config/auth');
const { withApplicationDatabase } = require('../database/sequelize');
const { defineUser } = require('../models/user');
const { createSessions } = require('../services/sessions');
const { PasswordError } = require('../services/passwords');
const { BootstrapError } = require('../services/bootstrap-admin');
const { activateUser, authenticateAdministrator, pendingAccount, UserManagementError } = require('../services/user-management');
const { requireTerminal, withTerminal } = require('./admin-input');

function terminalText(value) {
    return value.replace(/[\p{Cc}\p{Cf}]/gu, '');
}

function activateAtTerminal(User, sessions, input, output, signal) {
    return withTerminal(input, output, signal, async ({ ask, secret, newPassword, signal }) => {
        const identifier = await ask('E-mail ou username do administrador: ');
        const actor = await authenticateAdministrator(User, identifier, await secret('Senha do administrador: '));
        const target = await pendingAccount(User, await ask('E-mail ou username da conta operacional: '));
        output.write('Conta aguardando ativação: ' + terminalText(target.full_name) + ' (' + terminalText(target.email) + '), '
            + target.role + ', UUID ' + target.id + '.\n');
        if (await ask('Digite ATIVAR para confirmar a conta: ') !== 'ATIVAR') {
            throw new BootstrapError('Ativação cancelada.');
        }
        return activateUser(User, sessions, actor, target, await newPassword(), signal);
    }, 'Ativação interrompida.');
}

async function main(args, input = process.stdin, output = process.stdout) {
    if (args.length !== 1 || !['development', 'test'].includes(args[0])) {
        throw new BootstrapError('Uso: npm run users:activate -- development ou test.');
    }
    requireTerminal(input, output);
    const controller = new AbortController();
    const cancel = () => controller.abort(new BootstrapError('Ativação interrompida.'));
    const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
    if (process.platform === 'win32') signals.push('SIGBREAK');
    for (const name of signals) process.on(name, cancel);
    try {
        await withApplicationDatabase(args[0], async ({ sequelize, target }) => {
            output.write('Destino confirmado: ' + target.database + ' (' + target.username + ').\n');
            const sessions = createSessions(sequelize, readAuthConfig({}, 3000));
            await activateAtTerminal(defineUser(sequelize), sessions, input, output, controller.signal);
        });
        output.write('Conta operacional ativada. O titular já pode usar o login normal.\n');
    } catch (error) {
        if (error instanceof UserManagementError || error instanceof BootstrapError || error instanceof PasswordError) throw error;
        throw new BootstrapError('Não foi possível confirmar a ativação. Confira o ambiente, as migrations e a situação da conta.');
    } finally {
        for (const name of signals) process.off(name, cancel);
    }
}

if (require.main === module) {
    main(process.argv.slice(2)).catch((error) => {
        console.error(error.message);
        process.exitCode = 1;
    });
}

module.exports = { main, activateAtTerminal };
