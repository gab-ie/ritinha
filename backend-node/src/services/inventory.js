const { QueryTypes } = require('sequelize');
const { accountTransaction } = require('./accounts');
const { AttendanceError, acceptFields, authorizeActor, pagination } = require('./attendances');
const { catalogs, registrationData, validateId, validateMinimum } = require('./inventory-fields');

const column = field => field.replace(/[A-Z]/g, char => '_' + char.toLowerCase());

function tableName(User, name) {
    return User.sequelize.getQueryInterface().queryGenerator.quoteTable({ schema: User.getTableName().schema, tableName: name });
}

function projection(fields) {
    return ['id', ...fields].map(field => {
        const sql = field === 'estoqueMinimo' ? 'trim_scale(estoque_minimo)::text' : column(field);
        return `${sql} AS "${field}"`;
    }).join(', ');
}

function select(User, sql, bind, transaction) {
    return User.sequelize.query(sql, { bind, transaction, type: QueryTypes.SELECT });
}

function withActor(User, auth, permission, work) {
    const actorId = auth.user.id;
    return accountTransaction(User, [actorId], ['id', 'role', 'is_active'], async ([actor], transaction) => {
        await authorizeActor(actor, auth, transaction, [permission]);
        const result = await work(transaction);
        if ((await auth.sessions.find(auth.secret, transaction))?.user_id !== actorId) {
            throw new AttendanceError(401, 'SESSION_REQUIRED', 'Autentique-se novamente para continuar.');
        }
        return result;
    });
}

function escapePattern(value) {
    return '%' + value.replace(/[\\%_]/g, '\\$&') + '%';
}

function listRecords(User, catalog, input, transaction) {
    acceptFields(input, ['q', 'page', 'limit', ...catalog.filters], 'INVENTORY_FIELDS_NOT_ALLOWED');
    const page = pagination(input.page, 1, 10000);
    const limit = pagination(input.limit, 20, 50);
    const bind = { limit, offset: (page - 1) * limit };
    const filters = [];
    for (const field of catalog.filters) {
        if (!Object.hasOwn(input, field)) continue;
        const value = catalog.fields[field](input[field]);
        if (value === null) throw new AttendanceError(422, 'INVALID_INVENTORY_FILTER', 'Informe um filtro válido.');
        if (field === 'municipio') {
            bind.municipio = escapePattern(value);
            filters.push('municipio ILIKE $municipio');
        } else {
            bind[field] = value;
            filters.push(`${column(field)} = $${field}`);
        }
    }
    if (input.q !== undefined) {
        const { q } = input;
        if (typeof q !== 'string' || !q.isWellFormed() || /[\p{Cc}\u2028\u2029]/u.test(q) || [...q.trim()].length > 120) {
            throw new AttendanceError(422, 'INVALID_INVENTORY_SEARCH', 'Informe um termo de pesquisa com até 120 caracteres válidos.');
        }
        if (q.trim()) {
            bind.pattern = escapePattern(q.trim());
            const matches = catalog.search.map(field => field + ' ILIKE $pattern');
            if (catalog === catalogs.suppliers && /^[A-Za-z0-9./-]+$/.test(q.trim())) {
                const compact = q.trim().replace(/[./-]/g, '');
                if (compact) {
                    bind.document = escapePattern(compact.toUpperCase());
                    matches.push('cnpj LIKE $document');
                }
            }
            filters.push('(' + matches.join(' OR ') + ')');
        }
    }
    const table = tableName(User, catalog.table);
    const where = filters.length ? 'WHERE ' + filters.join(' AND ') : '';
    const order = `"${catalog.list[0]}", id`;
    return select(User, `
        WITH matches AS (
            SELECT ${projection(catalog.list)} FROM ${table} ${where}
        ), results AS (
            SELECT ${['id', ...catalog.list].map(field => '"' + field + '"').join(', ')}
            FROM matches ORDER BY ${order} LIMIT $limit OFFSET $offset
        )
        SELECT coalesce((SELECT json_agg(results ORDER BY ${order}) FROM results), '[]'::json) AS items,
               (SELECT count(*) FROM matches)::int AS total
    `, bind, transaction).then(([result]) => ({ ...result, page, limit }));
}

function detailProjection(catalog) {
    return projection([...Object.keys(catalog.fields), 'revision', 'createdAt', 'updatedAt']);
}

async function getRecord(User, catalog, id, transaction, lock = false) {
    const [record] = await select(User, `SELECT ${detailProjection(catalog)}
        FROM ${tableName(User, catalog.table)} WHERE id = $id${lock ? ' FOR UPDATE' : ''}`, { id }, transaction);
    if (!record) throw new AttendanceError(404, 'INVENTORY_NOT_FOUND', 'Cadastro não encontrado.');
    return record;
}

async function writeRecord(User, catalog, actorId, id, input, transaction) {
    const { data, expectedRevision } = registrationData(catalog, input, id === undefined);
    const table = tableName(User, catalog.table);
    const returning = detailProjection(catalog);
    const previous = id ? await getRecord(User, catalog, id, transaction, true) : null;
    if (previous && previous.revision !== expectedRevision) {
        throw new AttendanceError(409, 'INVENTORY_EDIT_CONFLICT', 'O cadastro mudou desde a abertura. Consulte os dados atuais antes de reaplicar as alterações.');
    }

    const merged = { ...previous, ...data };
    if (catalog === catalogs.stockItems) validateMinimum(merged.unidade, merged.estoqueMinimo);
    const changes = Object.keys(data).filter(field => data[field] !== (previous?.[field] ?? null));
    if (!changes.length) return previous;

    const bind = Object.fromEntries(changes.map(field => [field, data[field]]));
    const sql = previous
        ? `UPDATE ${table} SET ${changes.map(field => `${column(field)} = $${field}`).join(', ')},
                updated_at = statement_timestamp(), revision = pg_catalog.gen_random_uuid() WHERE id = $id`
        : `INSERT INTO ${table} (${changes.map(column).join(', ')}) VALUES (${changes.map(field => '$' + field).join(', ')})`;
    if (previous) bind.id = id;
    const [saved] = await select(User, `${sql} RETURNING ${returning}`, bind, transaction);
    await User.sequelize.query(`INSERT INTO ${tableName(User, 'inventory_registration_events')}
        (actor_id, ${catalog.auditId}, operation, changed_fields) VALUES ($actor, $id, $operation, $changes::text[])`, {
        bind: { actor: actorId, id: saved.id, operation: previous ? 'updated' : 'created', changes }, transaction
    });
    return saved;
}

async function addBalances(User, records, transaction) {
    if (!records.length) return records;
    const rows = await select(User, `
        SELECT p.item_id AS id, trim_scale(sum(p.physical))::text AS "saldoFisico",
               trim_scale(sum(p.available))::text AS "saldoDisponivel",
               min(l.expires_on) FILTER (WHERE p.available > 0)::text AS "validadeMaisProxima"
        FROM ${tableName(User, 'stock_positions')} p
        JOIN ${tableName(User, 'stock_lots')} l ON l.id = p.lot_id
        WHERE p.item_id = ANY($ids::uuid[]) GROUP BY p.item_id
    `, { ids: records.map(record => record.id) }, transaction);
    const balances = new Map(rows.map(row => [row.id, row]));
    return records.map(record => ({ ...record, saldoFisico: null, saldoDisponivel: null, validadeMaisProxima: null,
        ...balances.get(record.id) }));
}

async function runCatalog(User, catalog, action, permission, auth, { id, query, body, balances }) {
    const target = id === undefined ? undefined : validateId(id, 'Identificador do cadastro');
    try {
        return await withActor(User, auth, permission, async transaction => {
            if (action === 'list') {
                const result = await listRecords(User, catalog, query, transaction);
                if (balances) result.items = await addBalances(User, result.items, transaction);
                return result;
            }
            if (action === 'detail') {
                const record = await getRecord(User, catalog, target, transaction);
                return balances ? (await addBalances(User, [record], transaction))[0] : record;
            }
            return writeRecord(User, catalog, auth.user.id, target, body, transaction);
        });
    } catch (error) {
        if (error.original?.constraint === 'stock_item_history') {
            throw new AttendanceError(409, 'STOCK_ITEM_HISTORY', 'A unidade e o controle de lote e validade ficam fixos após a primeira movimentação.');
        }
        if (error.original?.constraint === 'stock_item_has_balance') {
            throw new AttendanceError(409, 'STOCK_ITEM_HAS_BALANCE', 'O item tem saldo físico e precisa permanecer ativo.');
        }
        if (error.original?.code === '23505' && error.original.constraint === catalog.duplicate) {
            throw new AttendanceError(409, 'INVENTORY_IDENTIFIER_IN_USE', catalog.duplicateMessage);
        }
        throw error;
    }
}

module.exports = { runCatalog, tableName, select, withActor, escapePattern };
