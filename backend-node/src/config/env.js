const rawPort = process.env.PORT ?? '3000';
const port = /^[0-9]+$/.test(rawPort) ? Number(rawPort) : NaN;

if (!Number.isInteger(port) || port < 1 || port > 65535) {
    const error = new Error('PORT deve conter somente dígitos decimais e representar uma porta de 1 a 65535.');
    error.code = 'INVALID_PORT';
    throw error;
}

module.exports = Object.freeze({
    port,
    host: '127.0.0.1'
});
