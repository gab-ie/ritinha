const { Transaction } = require('sequelize');
const { assertDatabaseIdentity, getApplicationTarget } = require('../database/sequelize');
const { DatabaseConfigurationError } = require('../config/database');
const { isSupportedHash } = require('./passwords');

class BootstrapError extends Error {}

function bootstrapError(error) {
    if (error instanceof BootstrapError || error instanceof DatabaseConfigurationError) return error;
    switch (error?.original?.code) {
    case '42P01': return new BootstrapError('Aplique a migration de usuários no ambiente selecionado.');
    case '23505': return new BootstrapError('E-mail ou username já cadastrado.');
    case '22001':
    case '23514':
    case '23502': return new BootstrapError('Confira o nome completo, o e-mail e o username.');
    default: return new BootstrapError('Falha no provisionamento. Confira a conexão e o estado do banco.');
    }
}

async function assertNoAdmin(User, transaction) {
    const existing = await User.findOne({ attributes: ['id'], where: { role: 'admin' }, transaction });
    if (existing) throw new BootstrapError('Já existe uma conta administrativa nesta instalação.');
}

async function provisionFirstAdmin(User, environment, { fullName, email, username, passwordHash }, signal) {
    const target = getApplicationTarget(environment);
    if (!isSupportedHash(passwordHash)) throw new BootstrapError('Hash de senha inválido.');
    const db = User.sequelize;
    const table = db.getQueryInterface().queryGenerator.quoteTable(User.getTableName());
    try {
        return await db.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED }, async (transaction) => {
            signal?.throwIfAborted();
            await assertDatabaseIdentity(db, target, transaction);
            await db.query(`LOCK TABLE ${table} IN SHARE ROW EXCLUSIVE MODE`, { transaction });
            await assertNoAdmin(User, transaction);
            signal?.throwIfAborted();
            const admin = await User.create({
                full_name: fullName, email, username: username || null,
                role: 'admin', is_active: true, password_hash: passwordHash
            }, { transaction });
            signal?.throwIfAborted();
            return admin.toPublic();
        });
    } catch (error) {
        throw bootstrapError(error);
    }
}

module.exports = { BootstrapError, bootstrapError, assertNoAdmin, provisionFirstAdmin };
