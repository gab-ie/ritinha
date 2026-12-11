const {
    describeMigrationError,
    validateMigrationCommand,
    withMigrationDatabase
} = require('./migrations');

function printMigrations(label, names) {
    console.log(`${label} (${names.length})`);
    for (const name of names) {
        console.log(`- ${name}`);
    }
}

async function main([environment, command, name, ...extra]) {
    if (extra.length) {
        console.error('Quantidade de argumentos inválida.');
        process.exitCode = 1;
        return;
    }
    validateMigrationCommand(environment, command, name);

    const result = await withMigrationDatabase(environment,
        ({ run }) => run(command, { name }),
        { readOnly: command === 'status' });

    if (command === 'status') {
        printMigrations('Aplicadas', result.executed);
        printMigrations('Pendentes', result.pending);
    } else {
        printMigrations(command === 'up' ? 'Aplicadas' : 'Revertidas', result);
    }
}

if (require.main === module) {
    main(process.argv.slice(2)).catch((error) => {
        console.error(describeMigrationError(error));
        process.exitCode = 1;
    });
}
