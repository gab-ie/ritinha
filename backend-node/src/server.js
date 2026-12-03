const app = require('./app');

function start() {
    let config;

    try {
        config = require('./config/env');
    } catch (error) {
        if (error.code !== 'INVALID_PORT') {
            throw error;
        }

        console.error('Erro de configuração:', error.message);
        process.exitCode = 1;
        return;
    }

    app.listen(config.port, config.host, (error) => {
        if (error) {
            if (typeof error.errno !== 'number') {
                throw error;
            }

            const message = error.code === 'EADDRINUSE'
                ? 'A porta está ocupada (EADDRINUSE).'
                : `Não foi possível abrir o listener (${error.code}).`;
            console.error('Erro ao iniciar o servidor:', message);
            process.exitCode = 1;
            return;
        }

        console.log(
            `API do Sistema Rita: http://${config.host}:${config.port}`
        );
    });
}

start();
