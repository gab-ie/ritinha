const { createHash } = require('node:crypto');
const { AttendanceError, acceptFields, pagination } = require('./attendances');
const { validDate } = require('./consultation-fields');
const { validateId, text, exactDecimal, countUnits, catalogs } = require('./inventory-fields');
const { tableName, select, withActor, escapePattern } = require('./inventory');
const { operationalDay, belowMinimum, nearExpiry, expiredStock, availableByItem, stockOverview } = require('./stock-overview');

const kinds = ['entrada', 'saida', 'transferencia'];
const reasons = ['consumo', 'perda', 'avaria', 'vencimento'];
const sectors = ['recepcao', 'enfermagem', 'medico', 'admin'];
const conflicts = {
    stock_item_inactive: 'O item está inativo.',
    stock_supplier_inactive: 'O fornecedor está inativo.',
    stock_unit_conflict: 'A unidade do item mudou. Consulte o cadastro atualizado.',
    stock_lot_control: 'O lote e a validade devem seguir o controle cadastrado para o item.',
    stock_lot_expired: 'O lote está vencido e só admite baixa administrativa.',
    stock_lot_not_expired: 'A baixa por vencimento exige um lote vencido.',
    stock_insufficient: 'Saldo insuficiente na posição de origem.'
};

const movementColumns = `m.id, m.kind AS tipo, m.item_id AS "itemId", i.nome AS produto, i.codigo_interno AS "codigoInterno",
    m.lot_id AS "loteId", l.lot_number AS "numeroLote", l.expires_on::text AS validade,
    trim_scale(m.quantity)::text AS quantidade, m.unit AS unidade,
    m.origin_id AS "localOrigemId", o.name AS origem, m.destination_id AS "localDestinoId", d.name AS destino,
    m.exit_reason AS "motivoSaida", m.consumer_sector AS "setorConsumidor", m.recorded_at AS "dataHora"`;
const positionColumns = `p.item_id AS "itemId", i.nome AS produto, i.codigo_interno AS "codigoInterno",
    p.lot_id AS "loteId", l.lot_number AS "numeroLote", l.expires_on::text AS validade,
    p.location_id AS "localId", loc.name AS local, i.unidade, trim_scale(p.physical)::text AS "saldoFisico",
    trim_scale(p.available)::text AS "saldoDisponivel",
    coalesce(l.expires_on < (statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date, false) AS vencido`;

function invalid(message) {
    throw new AttendanceError(422, 'INVALID_STOCK_DATA', message);
}

function optionalText(value, max, label) {
    return value === undefined ? null : text(value, max, label);
}

function date(value, label) {
    if (!validDate(value)) invalid('Informe ' + label + ' no formato AAAA-MM-DD.');
    return value;
}

function movementInput(kind, input) {
    const fields = ['itemId', 'quantidade', 'unidadeEsperada', 'chave', 'referencia', 'observacao'];
    if (kind !== 'entrada') fields.push('localOrigemId', 'loteId');
    if (kind !== 'saida') fields.push('localDestinoId');
    if (kind === 'entrada') fields.push('fornecedorId', 'numeroLote', 'validade');
    if (kind === 'saida') fields.push('motivoSaida', 'setorConsumidor');
    acceptFields(input, fields, 'STOCK_FIELDS_NOT_ALLOWED');
    const quantity = exactDecimal(input.quantidade);
    if (!quantity || quantity === '0') invalid('Informe uma quantidade positiva com até nove dígitos inteiros e três casas decimais.');
    const data = {
        kind, quantity, item: validateId(input.itemId, 'Identificador do item'),
        key: validateId(input.chave, 'Chave de confirmação'),
        unit: text(input.unidadeEsperada, 3, 'a unidade esperada do item', true),
        reference: optionalText(input.referencia, 100, 'a referência'),
        note: optionalText(input.observacao, 500, 'a observação'),
        lot: null, lotNumber: null, expiry: null, supplier: null,
        origin: null, destination: null, reason: null, sector: null
    };
    if (kind !== 'saida') data.destination = validateId(input.localDestinoId, 'Local de destino');
    if (kind !== 'entrada') {
        data.origin = validateId(input.localOrigemId, 'Local de origem');
        data.lot = validateId(input.loteId, 'Agrupamento de estoque');
    }
    if (kind === 'transferencia' && data.origin === data.destination) invalid('Selecione locais de origem e destino diferentes.');
    if (kind === 'entrada') {
        data.supplier = validateId(input.fornecedorId, 'Identificador do fornecedor');
        data.lotNumber = optionalText(input.numeroLote, 80, 'o número do lote');
        data.expiry = input.validade == null ? null : date(input.validade, 'a validade');
    }
    if (kind === 'saida') {
        if (!reasons.includes(input.motivoSaida)) invalid('Selecione um motivo de saída.');
        data.reason = input.motivoSaida;
        if (data.reason === 'consumo') {
            if (!sectors.includes(input.setorConsumidor)) invalid('Selecione o setor consumidor.');
            data.sector = input.setorConsumidor;
        } else if (input.setorConsumidor != null || !data.note) {
            invalid('Informe a justificativa da baixa administrativa.');
        }
    }
    return data;
}

function movementFrom(table) {
    return `FROM ${table('stock_movements')} m
        JOIN ${table('stock_items')} i ON i.id = m.item_id
        JOIN ${table('stock_lots')} l ON l.id = m.lot_id
        LEFT JOIN ${table('stock_locations')} o ON o.id = m.origin_id
        LEFT JOIN ${table('stock_locations')} d ON d.id = m.destination_id`;
}

async function movementDetail(User, table, id, transaction) {
    const [movement] = await select(User, `SELECT ${movementColumns}, m.actor_id AS "responsavelId",
        u.full_name AS responsavel, m.supplier_id AS "fornecedorId", s.razao_social AS fornecedor,
        m.reference AS referencia, m.note AS observacao
        ${movementFrom(table)}
        JOIN ${table('users')} u ON u.id = m.actor_id
        LEFT JOIN ${table('suppliers')} s ON s.id = m.supplier_id
        WHERE m.id = $id`, { id }, transaction);
    if (!movement) throw new AttendanceError(404, 'STOCK_MOVEMENT_NOT_FOUND', 'Movimentação não encontrada.');
    return movement;
}

async function entryLot(User, table, item, data, transaction) {
    const lotRequired = ['lote', 'lote_validade'].includes(item.controle_lote_validade);
    const expiryRequired = ['validade', 'lote_validade'].includes(item.controle_lote_validade);
    if (Boolean(data.lotNumber) !== lotRequired || Boolean(data.expiry) !== expiryRequired) {
        invalid('Preencha lote e validade conforme o controle indicado no cadastro do item.');
    }
    const bind = { item: data.item, lotNumber: data.lotNumber, expiry: data.expiry };
    const condition = data.lotNumber ? 'lot_number = $lotNumber'
        : 'lot_number IS NULL AND expires_on IS NOT DISTINCT FROM $expiry::date';
    const [lot] = await select(User, `SELECT id, expires_on::text AS expiry FROM ${table('stock_lots')}
        WHERE item_id = $item AND ${condition}`, bind, transaction);
    if (lot) {
        if (lot.expiry !== data.expiry) {
            throw new AttendanceError(409, 'STOCK_LOT_METADATA_CONFLICT', 'O lote já foi registrado com outra validade.');
        }
        return lot.id;
    }
    const [created] = await select(User, `INSERT INTO ${table('stock_lots')} (item_id, lot_number, expires_on)
        VALUES ($item, $lotNumber, $expiry) RETURNING id`, bind, transaction);
    return created.id;
}

async function createMovement(User, table, kind, body, actor, transaction) {
    const data = movementInput(kind, body);
    const digest = createHash('sha256').update(JSON.stringify(data)).digest('hex');
    const [previous] = await select(User, `SELECT id, request_digest FROM ${table('stock_movements')}
        WHERE actor_id = $actor AND request_key = $key`, { actor, key: data.key }, transaction);
    if (previous) {
        if (previous.request_digest !== digest) {
            throw new AttendanceError(409, 'STOCK_REQUEST_CONFLICT', 'A chave de confirmação já foi usada em outra operação.');
        }
        return { replay: true, movement: await movementDetail(User, table, previous.id, transaction) };
    }
    const [item] = await select(User, `SELECT unidade, situacao, controle_lote_validade
        FROM ${table('stock_items')} WHERE id = $item FOR UPDATE`, { item: data.item }, transaction);
    if (!item) throw new AttendanceError(404, 'STOCK_ITEM_NOT_FOUND', 'Item não encontrado.');
    if (item.situacao !== 'ativo') throw new AttendanceError(409, 'stock_item_inactive', conflicts.stock_item_inactive);
    if (item.unidade !== data.unit) throw new AttendanceError(409, 'stock_unit_conflict', conflicts.stock_unit_conflict);
    if (countUnits.includes(item.unidade) && data.quantity.includes('.')) invalid('A unidade selecionada exige uma quantidade inteira.');
    if (kind === 'entrada') data.lot = await entryLot(User, table, item, data, transaction);

    const [created] = await select(User, `INSERT INTO ${table('stock_movements')}
        (item_id, lot_id, actor_id, supplier_id, origin_id, destination_id, kind, quantity, unit,
         exit_reason, consumer_sector, reference, note, request_key, request_digest)
        VALUES ($item, $lot, $actor, $supplier, $origin, $destination, $kind, $quantity, $unit,
                $reason, $sector, $reference, $note, $key, $digest) RETURNING id`, { ...data, actor, digest }, transaction);
    return { replay: false, movement: await movementDetail(User, table, created.id, transaction) };
}

function stockRows(table, resource) {
    if (resource === 'movements' || resource === 'reportMovements') return {
        fields: movementColumns, from: movementFrom(table),
        order: '"dataHora" DESC, id DESC',
        filters: { itemId: 'm.item_id = $itemId', localId: '(m.origin_id = $localId OR m.destination_id = $localId)' },
        search: ['i.nome', 'i.codigo_interno', 'l.lot_number', 'm.reference']
    };
    if (resource === 'lots') return {
        fields: `l.id, l.item_id AS "itemId", i.nome AS produto, l.lot_number AS "numeroLote",
            l.expires_on::text AS validade, l.created_at AS "criadoEm"`,
        from: `FROM ${table('stock_lots')} l JOIN ${table('stock_items')} i ON i.id = l.item_id`,
        order: 'produto, validade NULLS LAST, id',
        filters: { itemId: 'l.item_id = $itemId' }, search: ['i.nome', 'i.codigo_interno', 'l.lot_number']
    };
    if (resource === 'reportPositions') return {
        fields: `i.id AS "itemId", i.nome AS produto, i.codigo_interno AS "codigoInterno", i.categoria, i.unidade,
            i.situacao, trim_scale(i.estoque_minimo)::text AS "estoqueMinimo",
            coalesce(${belowMinimum}, false) AS "abaixoMinimo",
            coalesce(${expiredStock}, false) AS vencido,
            p.lot_id AS "loteId", l.lot_number AS "numeroLote", l.expires_on::text AS validade,
            p.location_id AS "localId", loc.name AS local, trim_scale(p.physical)::text AS "saldoFisico",
            trim_scale(p.available)::text AS "saldoDisponivel"`,
        from: `FROM ${table('stock_items')} i LEFT JOIN ${table('stock_positions')} p ON p.item_id = i.id
            LEFT JOIN ${table('stock_lots')} l ON l.id = p.lot_id
            LEFT JOIN ${table('stock_locations')} loc ON loc.id = p.location_id
            LEFT JOIN (${availableByItem(table)}) b ON b.item_id = i.id`,
        order: 'produto, "itemId", local, validade NULLS LAST, "loteId", "localId"',
        filters: { itemId: 'i.id = $itemId', localId: 'p.location_id = $localId' },
        search: ['i.nome', 'i.codigo_interno', 'l.lot_number']
    };
    return {
        fields: positionColumns,
        from: `FROM ${table('stock_positions')} p JOIN ${table('stock_items')} i ON i.id = p.item_id
            JOIN ${table('stock_lots')} l ON l.id = p.lot_id JOIN ${table('stock_locations')} loc ON loc.id = p.location_id`,
        order: 'produto, local, validade NULLS LAST, "loteId", "localId"',
        filters: { itemId: 'p.item_id = $itemId', localId: 'p.location_id = $localId', loteId: 'p.lot_id = $loteId' },
        search: ['i.nome', 'i.codigo_interno', 'l.lot_number']
    };
}

async function listStock(User, table, resource, query, transaction) {
    const { fields, from, order, filters, search } = stockRows(table, resource);
    const movements = resource === 'movements' || resource === 'reportMovements';
    const positionReport = resource === 'reportPositions';
    const movementReport = resource === 'reportMovements';
    const allowed = ['q', 'page', 'limit', ...Object.keys(filters)];
    if (movements) allowed.push('tipo', 'dataInicial', 'dataFinal');
    if (resource === 'positions') allowed.push('comSaldo');
    if (positionReport || movementReport) allowed.push('categoria');
    if (positionReport) allowed.push('situacaoEstoque');
    if (movementReport) allowed.push('motivoSaida', 'setorConsumidor');
    acceptFields(query, allowed, 'STOCK_FIELDS_NOT_ALLOWED');
    const page = pagination(query.page, 1, 10000);
    const limit = pagination(query.limit, 20, 50);
    const bind = { limit, offset: (page - 1) * limit };
    const conditions = [];
    for (const [key, clause] of Object.entries(filters)) {
        if (!Object.hasOwn(query, key)) continue;
        bind[key] = validateId(query[key], 'Identificador do filtro');
        conditions.push(clause);
    }
    if (query.q !== undefined) {
        const q = text(query.q, 120, 'o termo de pesquisa');
        if (q) {
            bind.pattern = escapePattern(q);
            conditions.push('(' + search.map(column => column + ' ILIKE $pattern').join(' OR ') + ')');
        }
    }
    if (query.comSaldo !== undefined) {
        if (query.comSaldo !== '1') invalid('Use comSaldo=1 para filtrar posições com saldo físico.');
        conditions.push('p.physical > 0');
    }
    if (query.categoria !== undefined) {
        bind.category = catalogs.stockItems.fields.categoria(query.categoria);
        conditions.push('i.categoria = $category');
    }
    if (query.situacaoEstoque !== undefined) {
        const situations = { abaixo_minimo: belowMinimum, vencido: expiredStock, proximo_vencimento: nearExpiry };
        if (typeof query.situacaoEstoque !== 'string' || !Object.hasOwn(situations, query.situacaoEstoque)) {
            invalid('Selecione uma situação de estoque.');
        }
        conditions.push(situations[query.situacaoEstoque]);
    }
    if (query.motivoSaida !== undefined) {
        if (!reasons.includes(query.motivoSaida) || (query.tipo !== undefined && query.tipo !== 'saida')) {
            invalid('Selecione um motivo válido para as saídas.');
        }
        bind.reason = query.motivoSaida;
        conditions.push('m.exit_reason = $reason');
    }
    if (query.setorConsumidor !== undefined) {
        if (!sectors.includes(query.setorConsumidor) || (query.tipo !== undefined && query.tipo !== 'saida')
            || (query.motivoSaida !== undefined && query.motivoSaida !== 'consumo')) {
            invalid('O setor consumidor se aplica às saídas por consumo.');
        }
        bind.sector = query.setorConsumidor;
        conditions.push('m.consumer_sector = $sector');
    }
    if (movements) {
        if (query.tipo !== undefined) {
            if (!kinds.includes(query.tipo)) invalid('Selecione um tipo de movimentação.');
            bind.kind = query.tipo;
            conditions.push('m.kind = $kind');
        }
        if (query.dataInicial !== undefined) {
            bind.start = date(query.dataInicial, 'a data inicial');
            conditions.push("m.recorded_at >= ($start::date::timestamp AT TIME ZONE 'America/Sao_Paulo')");
        }
        if (query.dataFinal !== undefined) {
            bind.end = date(query.dataFinal, 'a data final');
            conditions.push("m.recorded_at < (($end::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')");
        }
        if (bind.start && bind.end && bind.start > bind.end) invalid('A data inicial deve ser anterior ou igual à data final.');
    }

    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
    const [result] = await select(User, `WITH matches AS (SELECT ${fields} ${from} ${where}),
        page_rows AS (SELECT * FROM matches ORDER BY ${order} LIMIT $limit OFFSET $offset)
        SELECT ${positionReport ? operationalDay + '::text AS "dataOperacional",' : ''}
               coalesce((SELECT json_agg(page_rows ORDER BY ${order}) FROM page_rows), '[]'::json) AS items,
               (SELECT count(*) FROM matches)::int AS total`, bind, transaction);
    return { ...result, page, limit };
}

async function runStock(User, auth, permission, { resource, id, query, kind, body }) {
    const table = name => tableName(User, name);
    try {
        return await withActor(User, auth, permission, async transaction => {
            if (kind) return createMovement(User, table, kind, body, auth.user.id, transaction);
            if (id !== undefined) {
                return movementDetail(User, table, validateId(id, 'Identificador da movimentação'), transaction);
            }
            if (resource === 'locations') {
                return select(User, `SELECT id, code AS codigo, name AS nome FROM ${table('stock_locations')}
                    ORDER BY CASE WHEN code = 'principal' THEN 0 ELSE 1 END, name, id`, {}, transaction);
            }
            if (resource === 'overview') return stockOverview(User, table, transaction);
            return listStock(User, table, resource, query, transaction);
        });
    } catch (error) {
        const code = error.original?.constraint;
        if (Object.hasOwn(conflicts, code)) throw new AttendanceError(409, code, conflicts[code]);
        if (error.original?.code === '23503') {
            throw new AttendanceError(422, 'STOCK_REFERENCE_NOT_FOUND', 'Confira o lote, o fornecedor e os locais informados.');
        }
        throw error;
    }
}

module.exports = { kinds, runStock };
