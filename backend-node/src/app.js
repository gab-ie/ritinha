const express = require('express');
const helmet = require('helmet');
const {
    notFound,
    errorHandler
} = require('./middlewares/errors');

const app = express();

app.disable('x-powered-by');

const isProduction = app.get('env') === 'production';

app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            'upgrade-insecure-requests': isProduction ? [] : null
        }
    },
    strictTransportSecurity: isProduction
}));
app.use(express.json({ limit: '100kb' }));

app.get('/api/health', (req, res) => {
    return res.status(200).json({
        status: 'ok'
    });
});

app.use(notFound);
app.use(errorHandler);

module.exports = app;
