const { col, fn, where, Transaction } = require('sequelize');

const operationalRoles = Object.freeze(['recepcao', 'enfermagem', 'medico']);

function accountStatus(user) {
    return user.is_active ? 'active' : user.disabled_at ? 'disabled' : 'pending';
}

function validIdentifier(value) {
    return typeof value === 'string' && value.length <= 512 && value.isWellFormed()
        && !value.includes('\0') && Boolean(value.trim());
}

function findAccount(User, identifier, options) {
    const field = identifier.includes('@') ? 'email' : 'username';
    const normalized = fn('lower', fn('regexp_replace', identifier, '^[[:space:]]+|[[:space:]]+$', '', 'g'));
    return User.findOne({ ...options, where: where(col(field), normalized) });
}

function accountTransaction(User, ids, attributes, work) {
    return User.sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED }, async (transaction) => {
        const locked = await User.findAll({
            attributes, where: { id: ids }, order: [['id', 'ASC']], lock: transaction.LOCK.UPDATE, transaction
        });
        return work(locked, transaction);
    });
}

function sameAccess(current, observed) {
    return current?.id === observed.id && current.access_revision === observed.access_revision
        && current.role === observed.role && current.is_active === observed.is_active;
}

module.exports = { operationalRoles, accountStatus, validIdentifier, findAccount, accountTransaction, sameAccess };
