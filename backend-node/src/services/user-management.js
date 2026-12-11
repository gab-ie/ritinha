const { Op, literal } = require('sequelize');
const { hasPermission } = require('../config/permissions');
const { accountStatus, accountTransaction, findAccount, operationalRoles, sameAccess, validIdentifier } = require('./accounts');
const { isSupportedHash, verifyPassword } = require('./passwords');

const states = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));
const fields = [
    'id', 'full_name', 'email', 'username', 'role', 'is_active', 'disabled_at',
    'professional_council', 'professional_registration', 'professional_state', 'created_at', 'updated_at'
];
const statuses = {
    pending: { is_active: false, disabled_at: null },
    active: { is_active: true, disabled_at: null },
    disabled: { is_active: false, disabled_at: { [Op.ne]: null } }
};

class UserManagementError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

function invalid(message) {
    return new UserManagementError(422, 'INVALID_USER_DATA', message);
}

function acceptFields(value, allowed) {
    if (!value || typeof value !== 'object' || Array.isArray(value)
            || Object.keys(value).some((key) => !allowed.includes(key))) {
        throw new UserManagementError(400, 'USER_FIELDS_NOT_ALLOWED', 'A requisição contém campos não permitidos.');
    }
}

function text(value, max, message) {
    if (typeof value !== 'string' || !value.isWellFormed()) throw invalid(message);
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > max || /\p{Cc}/u.test(trimmed)) throw invalid(message);
    return trimmed;
}

function registration(value) {
    if (value === null) return { professional_council: null, professional_registration: null, professional_state: null };
    acceptFields(value, ['council', 'number', 'state']);
    const message = 'Informe conselho, número e UF válidos para o registro profissional.';
    const council = text(value.council, 16, message).toUpperCase();
    const number = text(value.number, 40, message);
    const state = text(value.state, 2, message).toUpperCase();
    if (!/^[A-Z][A-Z0-9]{1,15}$/.test(council) || !/^[A-Za-z0-9][A-Za-z0-9 ./-]{0,39}$/.test(number)
            || !states.has(state)) throw invalid(message);
    return { professional_council: council, professional_registration: number, professional_state: state };
}

function userData(input, creating) {
    const editable = ['fullName', 'professionalRegistration'];
    acceptFields(input, creating ? [...editable, 'email', 'username', 'role'] : editable);
    if (!Object.keys(input).length) throw invalid('Informe os dados que deseja salvar.');
    const data = {};
    if (creating || Object.hasOwn(input, 'fullName')) data.full_name = text(input.fullName, 160, 'Informe o nome completo.');
    if (Object.hasOwn(input, 'professionalRegistration')) Object.assign(data, registration(input.professionalRegistration));
    if (!creating) return data;

    data.email = text(input.email, 254, 'Informe um e-mail válido.');
    if (!/^[^@\s]+@[^@\s]+$/.test(data.email)) throw invalid('Informe um e-mail válido.');
    data.username = input.username == null ? null : text(input.username, 64, 'Informe um nome de usuário válido.');
    if (data.username?.includes('@')) throw invalid('O nome de usuário não pode conter @.');
    if (!operationalRoles.includes(input.role)) throw invalid('Selecione um dos três perfis operacionais.');
    return { ...data, role: input.role, is_active: false };
}

function accountId(value) {
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
        throw new UserManagementError(400, 'INVALID_USER_ID', 'Identificador de usuário inválido.');
    }
    return value.toLowerCase();
}

function view(user) {
    return {
        id: user.id, fullName: user.full_name, email: user.email, username: user.username,
        role: user.role, status: accountStatus(user),
        professionalRegistration: user.professional_council ? {
            council: user.professional_council, number: user.professional_registration, state: user.professional_state
        } : null,
        createdAt: user.created_at, updatedAt: user.updated_at
    };
}

function notFound() {
    return new UserManagementError(404, 'USER_NOT_FOUND', 'Usuário não encontrado.');
}

function integer(value, fallback, max) {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || Number(value) > max) {
        throw new UserManagementError(400, 'INVALID_PAGINATION', 'Parâmetros de paginação inválidos.');
    }
    return Number(value);
}

async function listUsers(User, input) {
    acceptFields(input, ['q', 'role', 'status', 'page', 'limit']);
    const { q, role, status } = input;
    const page = integer(input.page, 1, 10000);
    const limit = integer(input.limit, 20, 50);
    const where = {};
    if (role !== undefined) {
        if (![...operationalRoles, 'admin'].includes(role)) throw invalid('Filtro de perfil inválido.');
        where.role = role;
    }
    if (status !== undefined) {
        if (typeof status !== 'string' || !Object.hasOwn(statuses, status)) throw invalid('Filtro de situação inválido.');
        Object.assign(where, statuses[status]);
    }
    let bind;
    if (q !== undefined) {
        const query = text(q, 120, 'Informe um termo de pesquisa válido.');
        const pattern = '%' + query.replace(/[\\%_]/g, '\\$&') + '%';
        bind = { pattern };
        where[Op.and] = literal('("full_name" ILIKE $pattern OR "username" ILIKE $pattern OR "email" ILIKE $pattern)');
    }
    const { rows, count } = await User.findAndCountAll({
        attributes: fields, where, bind, order: [['full_name', 'ASC'], ['id', 'ASC']],
        offset: (page - 1) * limit, limit
    });
    return { items: rows.map(view), page, limit, total: count };
}

async function getUser(User, id) {
    const user = await User.findByPk(accountId(id), { attributes: fields });
    if (!user) throw notFound();
    return view(user);
}

function withHttpActor(User, auth, permission, targetId, work) {
    const actorId = auth.user.id;
    return accountTransaction(User, targetId ? [actorId, targetId] : [actorId], fields, async (locked, transaction) => {
        const actor = locked.find(user => user.id === actorId);
        if (!actor?.is_active || (await auth.sessions.find(auth.secret, transaction))?.user_id !== actorId) {
            throw new UserManagementError(401, 'SESSION_REQUIRED', 'Autentique-se novamente para continuar.');
        }
        if (!hasPermission(actor.role, permission)) {
            throw new UserManagementError(403, 'PERMISSION_DENIED', 'Você não tem permissão para esta operação.');
        }
        const target = locked.find(user => user.id === targetId);
        if (targetId && !target) throw notFound();
        return work(actorId, target, transaction);
    });
}

function recordEvent(User, actorId, userId, operation, details, transaction) {
    const db = User.sequelize;
    const generator = db.getQueryInterface().queryGenerator;
    const audit = generator.quoteTable({ schema: User.getTableName().schema, tableName: 'user_admin_events' });
    return db.query('INSERT INTO ' + audit + ' (actor_id, user_id, operation, details) VALUES ($actor, $user, $operation, $details::jsonb)', {
        bind: { actor: actorId, user: userId, operation, details: JSON.stringify(details) }, transaction
    });
}

async function writeUser(User, auth, permission, input, id) {
    const creating = id === undefined;
    const targetId = creating ? undefined : accountId(id);
    const data = userData(input, creating);
    try {
        return await withHttpActor(User, auth, permission, targetId, async (actorId, target, transaction) => {
            let user;
            let details;
            if (creating) {
                user = await User.create(data, { transaction, returning: fields });
                details = { role: user.role };
            } else {
                user = target;
                const changedFields = Object.keys(data).filter((field) => user.get(field) !== data[field]);
                if (!changedFields.length) return view(user);
                await user.update(data, { transaction, returning: fields, fields: changedFields });
                details = { fields: [
                    ...(changedFields.includes('full_name') ? ['fullName'] : []),
                    ...(changedFields.some((field) => field.startsWith('professional_')) ? ['professionalRegistration'] : [])
                ] };
            }
            await recordEvent(User, actorId, user.id, creating ? 'user_created' : 'user_updated', details, transaction);
            return view(user);
        });
    } catch (error) {
        if (error.original?.code === '23505' && ['users_email_key', 'users_username_key'].includes(error.original.constraint)) {
            throw new UserManagementError(409, 'USER_IDENTIFIER_IN_USE', 'E-mail ou nome de usuário já cadastrado.');
        }
        throw error;
    }
}

function conflict() {
    return new UserManagementError(409, 'USER_STATE_CONFLICT', 'A situação da conta não permite esta operação.');
}

function assertOperational(user) {
    if (!operationalRoles.includes(user.role)) {
        throw new UserManagementError(403, 'ADMIN_ACCOUNT_PROTECTED', 'As contas administrativas são protegidas.');
    }
}

async function applyAccess(User, sessions, actorId, target, changes, operation, transaction) {
    const before = { role: target.role, status: accountStatus(target) };
    await target.update(changes, { transaction, returning: fields });
    await sessions.revokeForUser(target.id, transaction);
    const after = { role: target.role, status: accountStatus(target) };
    await recordEvent(User, actorId, target.id, operation, { before, after }, transaction);
    return view(target);
}

function changeRole(User, auth, permission, input, id) {
    acceptFields(input, ['role']);
    if (!operationalRoles.includes(input.role)) throw invalid('Selecione um dos três perfis operacionais.');
    return withHttpActor(User, auth, permission, accountId(id), (actorId, target, transaction) => {
        assertOperational(target);
        if (target.role === input.role) return view(target);
        return applyAccess(User, auth.sessions, actorId, target, { role: input.role }, 'user_role_changed', transaction);
    });
}

function changeStatus(User, auth, permission, input, id) {
    acceptFields(input, ['action']);
    if (!['disable', 'reopen_activation'].includes(input.action)) throw invalid('Selecione uma ação válida.');
    return withHttpActor(User, auth, permission, accountId(id), (actorId, target, transaction) => {
        assertOperational(target);
        const status = accountStatus(target);
        if (input.action === 'disable') {
            if (status === 'disabled') return view(target);
            return applyAccess(User, auth.sessions, actorId, target, { is_active: false, disabled_at: literal('statement_timestamp()') },
                'user_disabled', transaction);
        }
        if (status !== 'disabled') throw conflict();
        return applyAccess(User, auth.sessions, actorId, target, { disabled_at: null, password_hash: null },
            'user_activation_reopened', transaction);
    });
}

const activationPermission = 'usuarios.ativacao.executar';

function invalidAdministrator() {
    return new UserManagementError(403, 'ACTIVATION_AUTH_REQUIRED', 'Não foi possível autenticar um administrador ativo.');
}

async function authenticateAdministrator(User, identifier, password) {
    const actor = validIdentifier(identifier) && await findAccount(User.scope('authentication'), identifier);
    if (!actor?.is_active || !hasPermission(actor.role, activationPermission)
            || !await verifyPassword(actor.password_hash, password)) throw invalidAdministrator();
    return actor;
}

async function pendingAccount(User, identifier) {
    const account = validIdentifier(identifier) && await findAccount(User, identifier,
        { attributes: [...fields, 'access_revision'] });
    if (!account) throw notFound();
    assertOperational(account);
    if (accountStatus(account) !== 'pending') throw conflict();
    return account;
}

function activateUser(User, sessions, actor, target, passwordHash, signal) {
    if (!isSupportedHash(passwordHash)) throw invalid('Senha protegida inválida.');
    return accountTransaction(User, [actor.id, target.id], [...fields, 'access_revision', 'password_hash'],
        async (locked, transaction) => {
            signal?.throwIfAborted();
            const currentActor = locked.find(user => user.id === actor.id);
            const current = locked.find(user => user.id === target.id);
            if (!sameAccess(currentActor, actor) || !currentActor.is_active
                    || currentActor.password_hash !== actor.password_hash || !hasPermission(currentActor.role, activationPermission)) {
                throw invalidAdministrator();
            }
            if (!current) throw notFound();
            assertOperational(current);
            if (!sameAccess(current, target) || accountStatus(current) !== 'pending') throw conflict();
            const activated = await applyAccess(User, sessions, actor.id, current,
                { is_active: true, password_hash: passwordHash }, 'user_activated', transaction);
            signal?.throwIfAborted();
            return activated;
        });
}

module.exports = { listUsers, getUser, writeUser, changeRole, changeStatus, authenticateAdministrator, pendingAccount,
    activateUser, UserManagementError };
