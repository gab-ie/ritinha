const { withApplicationDatabase } = require('../database/sequelize');
const { defineUser } = require('../models/user');
const { PasswordError } = require('../services/passwords');
const { BootstrapError, bootstrapError, assertNoAdmin, provisionFirstAdmin } = require('../services/bootstrap-admin');
const { readAdminDetails, requireTerminal } = require('./admin-input');

async function main(args, input = process.stdin, output = process.stdout) {
    if (args.length !== 1 || !['development', 'test'].includes(args[0])) {
        throw new BootstrapError('Uso: npm run users:bootstrap-admin -- development ou test.');
    }
    requireTerminal(input, output);
    const controller = new AbortController();
    const cancel = () => controller.abort(new BootstrapError('Provisionamento interrompido.'));
    const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
    if (process.platform === 'win32') signals.push('SIGBREAK');
    for (const name of signals) process.on(name, cancel);
    try {
        await withApplicationDatabase(args[0], async ({ sequelize, target }) => {
            const User = defineUser(sequelize);
            await assertNoAdmin(User);
            output.write(`Destino confirmado: ${target.database} (${target.username}).\n`);
            const details = await readAdminDetails(input, output, controller.signal);
            await provisionFirstAdmin(User, args[0], details, controller.signal);
        });
        output.write('Primeiro administrador criado.\n');
    } catch (error) {
        if (error instanceof PasswordError) throw error;
        throw bootstrapError(error);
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

module.exports = { main };
