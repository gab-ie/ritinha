function notFound(req, res) {
    return res.status(404).json({
        error: {
            code: 'NOT_FOUND',
            message: 'Recurso não encontrado.'
        }
    });
}

function errorHandler(error, req, res, next) {
    if (res.headersSent) {
        // O Express pode registrar o erro delegado antes de encerrar a conexão.
        const responseError = new Error('Falha após o envio dos cabeçalhos.');
        responseError.stack = undefined;
        return next(responseError);
    }

    if (error.type === 'entity.parse.failed') {
        return res.status(400).json({
            error: {
                code: 'INVALID_JSON',
                message: 'O corpo da requisição contém JSON inválido.'
            }
        });
    }

    if (error.type === 'entity.too.large') {
        return res.status(413).json({
            error: {
                code: 'PAYLOAD_TOO_LARGE',
                message: 'O corpo da requisição excede o limite permitido.'
            }
        });
    }

    console.error('Erro interno inesperado.');

    return res.status(500).json({
        error: {
            code: 'INTERNAL_ERROR',
            message: 'Ocorreu um erro interno no servidor.'
        }
    });
}

module.exports = {
    notFound,
    errorHandler
};
