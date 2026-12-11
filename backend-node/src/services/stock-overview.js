const { select } = require('./inventory');

const operationalDay = "(statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date";
const expiryWindowDays = 30;
const belowMinimum = "i.situacao = 'ativo' AND i.estoque_minimo > coalesce(b.available, 0)";
const nearExpiry = `p.physical > 0 AND l.expires_on BETWEEN ${operationalDay} AND (${operationalDay} + ${expiryWindowDays})`;
const expiredStock = `p.physical > 0 AND l.expires_on < ${operationalDay}`;

function availableByItem(table) {
    return `SELECT item_id, sum(available) AS available FROM ${table('stock_positions')} GROUP BY item_id`;
}

async function stockOverview(User, table, transaction) {
    const [overview] = await select(User, `
        WITH low AS (
            SELECT i.id, i.nome AS produto, i.unidade, trim_scale(i.estoque_minimo)::text AS "estoqueMinimo",
                trim_scale(b.available)::text AS "saldoDisponivel"
            FROM ${table('stock_items')} i LEFT JOIN (${availableByItem(table)}) b ON b.item_id = i.id
            WHERE ${belowMinimum}
        ), upcoming AS (
            SELECT l.id, i.id AS "itemId", i.nome AS produto, l.lot_number AS "numeroLote",
                l.expires_on::text AS validade, i.unidade, trim_scale(sum(p.physical))::text AS "saldoFisico"
            FROM ${table('stock_positions')} p JOIN ${table('stock_lots')} l ON l.id = p.lot_id
            JOIN ${table('stock_items')} i ON i.id = p.item_id
            WHERE ${nearExpiry}
            GROUP BY l.id, i.id
            ORDER BY validade, produto, id LIMIT 10
        ), recent AS (
            SELECT m.id, m.item_id AS "itemId", i.nome AS produto, m.kind AS tipo, m.exit_reason AS "motivoSaida",
                trim_scale(m.quantity)::text AS quantidade, m.unit AS unidade, m.recorded_at AS "dataHora"
            FROM ${table('stock_movements')} m JOIN ${table('stock_items')} i ON i.id = m.item_id
            WHERE m.recorded_at >= ((${operationalDay} - 6)::timestamp AT TIME ZONE 'America/Sao_Paulo')
              AND m.recorded_at < ((${operationalDay} + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
        )
        SELECT ${operationalDay}::text AS "dataOperacional", ${expiryWindowDays} AS "diasParaVencimento",
            json_build_object(
                'itens', (SELECT count(*)::int FROM ${table('stock_items')}),
                'estoqueBaixo', (SELECT count(*)::int FROM low),
                'movimentacoes', (SELECT count(*)::int FROM recent),
                'fornecedores', (SELECT count(*)::int FROM ${table('suppliers')} WHERE situacao = 'ativo')
            ) AS indicadores,
            coalesce((SELECT json_agg(recent_rows ORDER BY "dataHora" DESC, id DESC)
                FROM (SELECT * FROM recent ORDER BY "dataHora" DESC, id DESC LIMIT 10) recent_rows), '[]'::json) AS movimentacoes,
            json_build_object(
                'estoqueBaixo', coalesce((SELECT json_agg(low_rows ORDER BY produto, id)
                    FROM (SELECT * FROM low ORDER BY produto, id LIMIT 10) low_rows), '[]'::json),
                'vencimento', coalesce((SELECT json_agg(upcoming ORDER BY validade, produto, id) FROM upcoming), '[]'::json)
            ) AS alertas
    `, {}, transaction);
    return overview;
}

module.exports = { operationalDay, belowMinimum, nearExpiry, expiredStock, availableByItem, stockOverview };
