const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readdir } = require('node:fs/promises');
const { join } = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const request = require('supertest');
const { withMigrationDatabase } = require('../../src/database/migrations');
const { withApplicationDatabase } = require('../../src/database/sequelize');
const { readAuthConfig } = require('../../src/config/auth');
const { createApp } = require('../../src/app');
const { createAuthRouter } = require('../../src/http/auth');
const { createInventoryRouter } = require('../../src/http/inventory');
const { createStockRouter } = require('../../src/http/stock');
const { defineUser } = require('../../src/models/user');
const { createSessions } = require('../../src/services/sessions');
const { hashPassword } = require('../../src/services/passwords');

const apiPath = '/api/stock';
const movementPath = apiPath + '/movements';
const migrationDirectory = join(__dirname, '../../migrations');
const stockMigration = require('../../migrations/20261210040000-create-stock-movements');
const itemPath = '/api/stock-items';
const supplierPath = '/api/suppliers';

async function exercise(t, db, sequelize, schema) {
    const User = defineUser(sequelize).schema(schema);
    const config = readAuthConfig({}, 3000);
    const sessions = createSessions(sequelize, config, { schema });
    const context = { config, getAuthContext: async () => ({ User, sessions }) };
    const api = request(createApp(createAuthRouter(context), null, null, null, null, null, {
        suppliers: createInventoryRouter(context, 'suppliers'),
        stockItems: createInventoryRouter(context, 'stockItems'),
        stock: createStockRouter(context)
    }));
    const password = 'Senha sintética ' + randomUUID();
    const hash = await hashPassword(password);
    const accounts = {};
    const auth = {};
    for (const username of ['admin', 'admin2', 'recepcao', 'enfermagem', 'medico']) {
        accounts[username] = await User.create({ full_name: 'Conta sintética', email: username + '@example.invalid',
            username, role: username === 'admin2' ? 'admin' : username, is_active: true, password_hash: hash });
        const login = await api.post('/api/auth/login').set('Origin', config.origin).send({ identifier: username, password }).expect(200);
        auth[username] = { cookie: login.headers['set-cookie'][0].split(';')[0], csrf: login.body.csrfToken };
    }

    function send(method, path, data, username = 'admin') {
        const operation = api[method](path);
        if (auth[username]) operation.set('Cookie', auth[username].cookie);
        if (data) {
            operation.set('Origin', config.origin).send(data);
            if (auth[username]) operation.set('X-CSRF-Token', auth[username].csrf);
        }
        return operation;
    }

    const get = path => send('get', path).expect(200).then(res => res.body);
    const newItem = (codigoInterno, extra = {}) => send('post', itemPath, {
        codigoInterno, nome: 'Material administrativo ' + codigoInterno, categoria: 'material', unidade: 'un', ...extra
    }).expect(201).then(res => res.body);
    const post = (kind, body, user) => send('post', movementPath + '/' + kind, body, user);
    const rows = (sql, bind = {}) => db.query(sql, { bind, type: 'SELECT' });
    const adminSql = (sql, bind = {}) => db.query(sql, { bind });
    const locationList = await get(apiPath + '/locations');
    const [{ id: main }, { id: support }] = locationList;
    const [{ today, yesterday, tomorrow, day30, day31 }] = await rows(`SELECT day::text AS today,
        (day-1)::text AS yesterday, (day+1)::text AS tomorrow, (day+30)::text AS day30, (day+31)::text AS day31
        FROM (SELECT (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date AS day) d`);
    const reportPositions = apiPath + '/reports/positions';
    const reportMovements = apiPath + '/reports/movements';
    await t.test('visão geral e relatórios têm autorização administrativa e estados vazios reais', async () => {
        for (const path of [apiPath + '/overview', reportPositions, reportMovements]) {
            await send('get', path, null, 'anônimo').expect(401);
            for (const role of ['recepcao', 'enfermagem', 'medico']) await send('get', path, null, role).expect(403);
        }
        const overview = await get(apiPath + '/overview');
        assert.deepEqual(overview.indicadores, { itens: 0, estoqueBaixo: 0, movimentacoes: 0, fornecedores: 0 });
        assert.deepEqual(overview.alertas, { estoqueBaixo: [], vencimento: [] });
        assert.deepEqual(overview.movimentacoes, []);
        assert.deepEqual((await get(reportPositions)).items, []);
        assert.deepEqual((await get(reportMovements)).items, []);
        await send('get', apiPath + '/overview?dataInicial=' + today).expect(400);
    });
    const supplier = (await send('post', supplierPath, { razaoSocial: 'Fornecedor sintético', cnpj: '00000001000055' }).expect(201)).body;
    const item = await newItem('001', { unidade: 'kg', controleLoteValidade: 'lote_validade' });
    const plain = await newItem('002');
    const expirationOnly = await newItem('003', { controleLoteValidade: 'validade' });
    const lotOnly = await newItem('004', { controleLoteValidade: 'lote' });
    const entry = (record, extra = {}) => ({
        itemId: record.id, unidadeEsperada: record.unidade, fornecedorId: supplier.id,
        localDestinoId: main, chave: randomUUID(), quantidade: '1', ...extra
    });
    const from = (record, lot, extra = {}) => ({
        itemId: record.id, unidadeEsperada: record.unidade, loteId: lot,
        localOrigemId: main, chave: randomUUID(), quantidade: '1', ...extra
    });
    const positions = record => get(apiPath + '/positions?itemId=' + record.id).then(res => res.items);
    const totals = record => get(itemPath + '/' + record.id + '?saldos=1');
    let firstMovement;
    let firstLot;

    await t.test('restrições dos quatro perfis, origem, CSRF e campos controlados', async () => {
        for (const role of ['recepcao', 'enfermagem', 'medico']) {
            for (const path of ['/locations', '/lots', '/positions', '/movements', '/movements/' + randomUUID()]) {
                await send('get', apiPath + path, null, role).expect(403);
            }
            for (const kind of ['entrada', 'saida', 'transferencia']) await post(kind, entry(item), role).expect(403);
        }
        await send('get', movementPath, null, 'anônimo').expect(401);
        await post('entrada', entry(item)).unset('X-CSRF-Token').expect(403);
        await post('entrada', entry(item)).set('Origin', 'https://example.invalid').expect(403);
        await post('entrada', entry(item, { actorId: randomUUID() })).expect(400);
        await post('entrada', entry(item, { dataHora: today })).expect(400);
        await send('get', movementPath + '/inválido').expect(400);
        await send('get', movementPath + '/' + randomUUID()).expect(404);
        assert.deepEqual(locationList.map(loc => loc.codigo), ['principal', 'apoio']);
        assert.equal((await totals(item)).saldoFisico, null);
        assert.deepEqual(await positions(item), []);
    });

    await t.test('rejeita entrada inválida e preserva data civil, precisão e autoria', async () => {
        for (const quantidade of ['0', '-1', '0.0001', '1e3', '1000000000', 1.5]) {
            await post('entrada', entry(item, { numeroLote: 'A-01', validade: today, quantidade })).expect(422);
        }
        await post('entrada', entry(plain, { quantidade: '1.01' })).expect(422);
        await post('entrada', entry(plain, { unidadeEsperada: 'kg' })).expect(409);
        await post('entrada', entry(item, { numeroLote: 'A-01', validade: '2026-02-29' })).expect(422);
        await post('entrada', entry(item, { numeroLote: 'A-01' })).expect(422);
        await post('entrada', entry(item, { numeroLote: 'Vencido', validade: yesterday })).expect(409);
        await post('entrada', entry(item, { numeroLote: 'Sem local', validade: today, localDestinoId: randomUUID() })).expect(422);
        const inputs = entry(item, { numeroLote: ' A-01 ', validade: today, quantidade: '10.125', referencia: 'Doc sintético A' });
        const created = await post('entrada', inputs).expect(201);
        firstMovement = created.body;
        firstLot = firstMovement.loteId;
        assert.equal(created.headers.location, movementPath + '/' + firstMovement.id);
        assert.equal(firstMovement.responsavelId, accounts.admin.id);
        assert.equal(firstMovement.numeroLote, 'A-01');
        assert.equal(firstMovement.validade, today);
        assert.equal(firstMovement.unidade, 'kg');
        assert.equal(firstMovement.quantidade, '10.125');
        assert.equal(firstMovement.fornecedorId, supplier.id);
        await send('get', movementPath + '/' + firstMovement.id).expect(200, firstMovement);
        await post('entrada', { ...inputs, quantidade: '010.125' }).expect(200, firstMovement);
        await post('entrada', { ...inputs, quantidade: '11' }).expect(409);
        await post('entrada', entry(item, { numeroLote: 'A-01', validade: tomorrow })).expect(409);
        assert.equal((await totals(item)).saldoDisponivel, '10.125');
    });

    await t.test('lote ausente, lote numerado e agrupamento por validade têm identidades próprias', async () => {
        const [a, b] = await Promise.all([post('entrada', entry(plain)), post('entrada', entry(plain), 'admin2')]);
        assert.deepEqual([a.status, b.status], [201, 201]);
        assert.equal(a.body.loteId, b.body.loteId);
        assert.equal(a.body.numeroLote, null);
        assert.equal(a.body.validade, null);
        assert.equal((await totals(plain)).saldoFisico, '2');
        await post('entrada', entry(plain, { numeroLote: 'inventado' })).expect(422);
        const x = (await post('entrada', entry(expirationOnly, { validade: today })).expect(201)).body;
        const y = (await post('entrada', entry(expirationOnly, { validade: tomorrow })).expect(201)).body;
        assert.equal(x.numeroLote, null);
        assert.notEqual(x.loteId, y.loteId);
        const numbered = (await post('entrada', entry(lotOnly, { numeroLote: 'A-01' })).expect(201)).body;
        assert.notEqual(numbered.loteId, firstLot);
        await post('transferencia', from(item, numbered.loteId, { localDestinoId: support })).expect(409);
        const lots = await get(apiPath + '/lots?itemId=' + item.id);
        assert.deepEqual(lots.items.map(lot => lot.id), [firstLot]);
    });

    await t.test('transferência mantém o total e consumo reduz o saldo exato', async () => {
        await post('transferencia', from(item, firstLot, { localDestinoId: main })).expect(422);
        const bad = await post('transferencia', from(item, firstLot, { localDestinoId: support, quantidade: '100' })).expect(409);
        assert.equal(bad.body.error.code, 'stock_insufficient');
        const move = (await post('transferencia', from(item, firstLot, { localDestinoId: support, quantidade: '3.125' })).expect(201)).body;
        assert.equal(move.validade, today);
        assert.equal(move.loteId, firstLot);
        assert.equal((await totals(item)).saldoFisico, '10.125');
        const balances = new Map((await positions(item)).map(row => [row.localId, row.saldoFisico]));
        assert.deepEqual([balances.get(main), balances.get(support)], ['7', '3.125']);
        await post('saida', from(item, firstLot, { motivoSaida: 'consumo' })).expect(422);
        await post('saida', from(item, firstLot, { motivoSaida: 'avaria' })).expect(422);
        await post('saida', from(item, firstLot, { motivoSaida: 'vencimento', observacao: 'Sintético' })).expect(409);
        await post('saida', from(item, firstLot, { localOrigemId: support, quantidade: '0.125',
            motivoSaida: 'consumo', setorConsumidor: 'admin' })).expect(201);
        assert.equal((await totals(item)).saldoFisico, '10');
        assert.equal((await totals(item)).saldoDisponivel, '10');
    });

    await t.test('lote que venceu conserva saldo físico e admite baixa administrativa', async () => {
        const age = await newItem('VENCIDO', { unidade: 'l', controleLoteValidade: 'validade' });
        const [expired] = await rows(`INSERT INTO ${schema}.stock_lots (item_id, expires_on)
            VALUES ($item, $yesterday) RETURNING id`, { item: age.id, yesterday });
        // Fixture histórica sintética. Simula uma entrada realizada antes do vencimento.
        await db.transaction(async transaction => {
            await db.query(`ALTER TABLE ${schema}.stock_movements DISABLE TRIGGER stock_movement_guard`, { transaction });
            await db.query(`INSERT INTO ${schema}.stock_movements
                (item_id, lot_id, actor_id, supplier_id, destination_id, kind, quantity, unit, recorded_at, request_key, request_digest)
                VALUES ($item, $lot, $actor, $supplier, $main, 'entrada', 2.25, 'l',
                    $yesterday::date::timestamp AT TIME ZONE 'America/Sao_Paulo', $key, repeat('0',64))`,
            { bind: { item: age.id, lot: expired.id, actor: accounts.admin.id, supplier: supplier.id, main,
                yesterday, key: randomUUID() }, transaction });
            await db.query(`ALTER TABLE ${schema}.stock_movements ENABLE TRIGGER stock_movement_guard`, { transaction });
        });
        let current = await totals(age);
        assert.deepEqual([current.saldoFisico, current.saldoDisponivel, current.validadeMaisProxima], ['2.25', '0', null]);
        const expiredQuery = reportPositions + '?situacaoEstoque=vencido&itemId=' + age.id;
        const expiredRows = (await get(expiredQuery)).items;
        assert.deepEqual(expiredRows.map(row => [row.saldoFisico, row.saldoDisponivel, row.validade]), [['2.25', '0', yesterday]]);
        assert.equal((await get(reportMovements + '?itemId=' + age.id + '&dataFinal=' + yesterday)).total, 1);
        assert.equal((await get(reportMovements + '?itemId=' + age.id + '&dataInicial=' + today)).total, 0);
        await post('transferencia', from(age, expired.id, { localDestinoId: support })).expect(409);
        await post('saida', from(age, expired.id, { motivoSaida: 'consumo', setorConsumidor: 'admin' })).expect(409);
        await post('saida', from(age, expired.id, { motivoSaida: 'vencimento', observacao: 'Baixa sintética', quantidade: '2.25' })).expect(201);
        current = await totals(age);
        assert.deepEqual([current.saldoFisico, current.saldoDisponivel], ['0', '0']);
        assert.equal((await get(expiredQuery)).total, 0);
        await send('patch', itemPath + '/' + age.id, { expectedRevision: current.revision, situacao: 'inativo' }).expect(200);
        await post('entrada', entry(age, { validade: tomorrow })).expect(409);
    });

    await t.test('concorrência de saídas, transferências opostas e reenvio persistente', async () => {
        const concurrent = await newItem('CONC', { controleLoteValidade: 'lote' });
        const receiveNumbered = () => entry(concurrent, { numeroLote: 'LT-CONC' });
        const entries = await Promise.all([post('entrada', receiveNumbered()), post('entrada', receiveNumbered(), 'admin2')]);
        assert.deepEqual(entries.map(res => res.status), [201, 201]);
        assert.equal(entries[0].body.loteId, entries[1].body.loteId);
        const exhaust = () => from(concurrent, entries[0].body.loteId, {
            quantidade: '2', motivoSaida: 'consumo', setorConsumidor: 'admin'
        });
        const competingExits = await Promise.all([post('saida', exhaust()), post('saida', exhaust(), 'admin2')]);
        assert.deepEqual(competingExits.map(res => res.status).sort(), [201, 409]);
        assert.equal((await totals(concurrent)).saldoFisico, '0');

        const move = (origem, destino) => from(item, firstLot, { localOrigemId: origem, localDestinoId: destino });
        const opposite = await Promise.all([post('transferencia', move(main, support)), post('transferencia', move(support, main), 'admin2')]);
        assert.deepEqual(opposite.map(res => res.status), [201, 201]);
        const consume = () => from(item, firstLot, { quantidade: '6', motivoSaida: 'consumo', setorConsumidor: 'admin' });
        const race = await Promise.all([post('saida', consume()), post('transferencia', { ...move(main, support), quantidade: '6' }, 'admin2')]);
        assert.deepEqual(race.map(res => res.status).sort(), [201, 409]);
        const requestBody = entry(plain, { quantidade: '2' });
        const retries = await Promise.all([post('entrada', requestBody), post('entrada', requestBody)]);
        assert.deepEqual(retries.map(res => res.status).sort(), [200, 201]);
        assert.equal(retries[0].body.id, retries[1].body.id);
        assert.equal((await totals(plain)).saldoFisico, '4');
        assert.ok((await positions(item)).every(row => !row.saldoFisico.startsWith('-')));
    });

    await t.test('transferências da mesma origem confirmam somente o saldo que cabe e auditam cada sucesso', async () => {
        const record = await newItem('ORIGEM-COMUM');
        const seed = (await post('entrada', entry(record, { quantidade: '8' })).expect(201)).body;
        const transfer = (quantity, user) => post('transferencia', from(record, seed.loteId, {
            quantidade: quantity, localDestinoId: support
        }), user);
        const compatible = await Promise.all([transfer('2', 'admin'), transfer('2', 'admin2')]);
        assert.deepEqual(compatible.map(response => response.status), [201, 201]);
        const competing = await Promise.all([transfer('3', 'admin'), transfer('3', 'admin2')]);
        assert.deepEqual(competing.map(response => response.status).sort(), [201, 409]);
        assert.equal(competing.find(response => response.status === 409).body.error.code, 'stock_insufficient');
        const balances = new Map((await positions(record)).map(row => [row.localId, [row.saldoFisico, row.saldoDisponivel]]));
        assert.deepEqual([balances.get(main), balances.get(support)], [['1', '1'], ['7', '7']]);
        const confirmed = [seed.id, ...[...compatible, ...competing].filter(response => response.status === 201).map(response => response.body.id)];
        assert.equal(new Set(confirmed).size, 4);
        const saved = await rows(`SELECT m.id, e.movement_id FROM ${schema}.stock_movements m
            LEFT JOIN ${schema}.stock_movement_events e ON e.movement_id = m.id WHERE m.item_id = $item`, { item: record.id });
        assert.deepEqual(saved.map(row => row.id).sort(), confirmed.slice().sort());
        assert.ok(saved.every(row => row.id === row.movement_id));
    });

    await t.test('indicadores e relatórios conciliam posições, unidades, janelas e tipos de operação', async () => {
        const before = await get(apiPath + '/overview');
        const record = await newItem('REL-001', { unidade: 'kg', controleLoteValidade: 'lote_validade', estoqueMinimo: '5' });
        const inactive = await newItem('REL-INATIVO', { estoqueMinimo: '10' });
        await send('patch', itemPath + '/' + inactive.id, { expectedRevision: inactive.revision, situacao: 'inativo' }).expect(200);
        const untracked = await get(reportPositions + '?situacaoEstoque=abaixo_minimo&itemId=' + record.id);
        assert.deepEqual(untracked.items.map(row => [row.saldoFisico, row.saldoDisponivel, row.localId]), [[null, null, null]]);
        const received = (await post('entrada', entry(record, { numeroLote: 'REL-HOJE', validade: today, quantidade: '2.125' })).expect(201)).body;
        await post('transferencia', from(record, received.loteId, { localDestinoId: support, quantidade: '0.125' })).expect(201);
        await post('saida', from(record, received.loteId, { quantidade: '0.25', motivoSaida: 'consumo', setorConsumidor: 'admin' })).expect(201);
        await post('saida', from(record, received.loteId, { quantidade: '0.375', motivoSaida: 'avaria', observacao: 'Baixa sintética' })).expect(201);
        const near = (await post('entrada', entry(record, { numeroLote: 'REL-LIMITE', validade: day30 })).expect(201)).body;
        await post('entrada', entry(record, { numeroLote: 'REL-FORA', validade: day31 })).expect(201);

        const after = await get(apiPath + '/overview');
        assert.deepEqual(after.indicadores, {
            itens: before.indicadores.itens + 2, estoqueBaixo: before.indicadores.estoqueBaixo + 1,
            movimentacoes: before.indicadores.movimentacoes + 6, fornecedores: before.indicadores.fornecedores
        });
        assert.equal(after.diasParaVencimento, 30);
        const alerts = after.alertas.estoqueBaixo.filter(row => row.id === record.id || row.id === inactive.id);
        assert.deepEqual(alerts.map(row => [row.id, row.saldoDisponivel, row.unidade]), [[record.id, '3.5', 'kg']]);
        assert.deepEqual(after.alertas.vencimento.filter(row => row.itemId === record.id).map(row => row.id), [received.loteId, near.loteId]);
        assert.equal(after.movimentacoes.filter(row => row.itemId === record.id).length, 6);

        const query = reportPositions + '?q=rel-001&categoria=material&situacaoEstoque=abaixo_minimo';
        const a = await get(query + '&limit=1');
        const b = await get(query + '&limit=1&page=2');
        assert.equal(a.dataOperacional, today);
        assert.equal(a.total, 4);
        assert.notDeepEqual(a.items, b.items);
        const localized = await get(query + '&localId=' + support);
        assert.deepEqual(localized.items.map(row => [row.saldoFisico, row.saldoDisponivel, row.unidade]), [['0.125', '0.125', 'kg']]);
        const nearRows = await get(reportPositions + '?situacaoEstoque=proximo_vencimento&itemId=' + record.id);
        assert.equal(nearRows.total, 3);
        assert.ok(nearRows.items.every(row => row.loteId === near.loteId || row.loteId === received.loteId));

        const history = reportMovements + '?q=rel-001&categoria=material&dataInicial=' + today + '&dataFinal=' + today;
        assert.equal((await get(history)).total, 6);
        const transfers = (await get(history + '&tipo=transferencia&localId=' + support)).items;
        const consumption = (await get(history + '&motivoSaida=consumo&setorConsumidor=admin')).items;
        const losses = (await get(history + '&tipo=saida&motivoSaida=avaria')).items;
        assert.deepEqual(transfers.map(row => [row.quantidade, row.motivoSaida]), [['0.125', null]]);
        assert.deepEqual(consumption.map(row => [row.quantidade, row.setorConsumidor]), [['0.25', 'admin']]);
        assert.deepEqual(losses.map(row => [row.quantidade, row.setorConsumidor]), [['0.375', null]]);
        assert.deepEqual(Object.keys(consumption[0]).sort(), ['id','tipo','itemId','produto','codigoInterno','loteId','numeroLote','validade',
            'quantidade','unidade','localOrigemId','origem','localDestinoId','destino','motivoSaida','setorConsumidor','dataHora'].sort());
        assert.equal((await get(reportMovements + '?q=rel-001&dataInicial=' + tomorrow)).total, 0);
        await send('get', reportMovements + '?dataInicial=' + tomorrow + '&dataFinal=' + today).expect(422);
        await send('get', reportMovements + '?tipo=transferencia&motivoSaida=consumo').expect(422);
        await send('get', reportPositions + '?dataFinal=' + today).expect(400);
        await send('get', reportPositions + '?categoria=qualquer').expect(422);
        await send('get', reportPositions + '?limit=51').expect(400);
    });

    await t.test('catálogo protege unidade e controles, fornecedor inativo conserva histórico', async () => {
        for (const change of [{ unidade: 'g' }, { controleLoteValidade: 'validade' }, { situacao: 'inativo' }]) {
            await send('patch', itemPath + '/' + item.id, { expectedRevision: item.revision, ...change }).expect(409);
        }
        const changingUnit = await newItem('UNIDADE');
        const itemLock = await db.transaction();
        let competingEntry;
        try {
            await db.query(`UPDATE ${schema}.stock_items SET unidade = 'm' WHERE id = $id`,
                { bind: { id: changingUnit.id }, transaction: itemLock });
            competingEntry = post('entrada', entry(changingUnit), 'admin2').then(result => result.status);
            await delay(40);
            await itemLock.commit();
            assert.equal(await competingEntry, 409);
            assert.deepEqual(await positions(changingUnit), []);
        } finally {
            if (!itemLock.finished) await itemLock.rollback();
            await competingEntry;
        }
        const pending = await newItem('AUDIT');
        const permission = 'INSERT (movement_id) ON ' + schema + '.stock_movement_events';
        const before = await positions(plain);
        const transfer = from(plain, before[0].loteId, { localDestinoId: support });
        await adminSql('REVOKE ' + permission + ' FROM rita_test_app');
        try {
            await post('entrada', entry(pending)).expect(500);
            await post('transferencia', transfer).expect(500);
            assert.deepEqual(await positions(plain), before);
            assert.deepEqual((await get(apiPath + '/lots?itemId=' + pending.id)).items, []);
        } finally {
            await adminSql('GRANT ' + permission + ' TO rita_test_app');
        }
        await post('transferencia', transfer).expect(201);
        const locked = await db.transaction();
        let inFlight;
        try {
            await db.query(`UPDATE ${schema}.suppliers SET situacao = 'inativo' WHERE id = $id`,
                { bind: { id: supplier.id }, transaction: locked });
            inFlight = post('entrada', entry(plain), 'admin2').then(result => result.status);
            await delay(40);
            await locked.commit();
            assert.equal(await inFlight, 409);
        } finally {
            if (!locked.finished) await locked.rollback();
            await inFlight;
        }
        assert.equal((await get(movementPath + '/' + firstMovement.id)).fornecedorId, supplier.id);
        await post('saida', from(plain, before[0].loteId, { motivoSaida: 'perda', observacao: 'Baixa sintética' })).expect(201);
    });

    await t.test('histórico filtrado e paginado, trilha obrigatória, privilégios e sessão revogada', async () => {
        const page = await get(movementPath + '?q=001&tipo=transferencia&limit=1&localId=' + main);
        assert.equal(page.items.length, 1);
        assert.ok(page.total >= 3);
        const next = await get(movementPath + '?q=001&tipo=transferencia&limit=1&page=2&localId=' + main);
        assert.notEqual(page.items[0].id, next.items[0].id);
        assert.equal((await get(movementPath + '?q=Doc+sint%C3%A9tico+A&dataInicial=' + today + '&dataFinal=' + today)).total, 1);
        await send('get', movementPath + '?dataInicial=' + tomorrow + '&dataFinal=' + today).expect(422);
        await send('get', movementPath + '?limit=51').expect(400);
        assert.equal(Object.hasOwn(page.items[0], 'requestDigest'), false);
        const [audit] = await rows(`SELECT (SELECT count(*) FROM ${schema}.stock_movements)::int AS moves,
            (SELECT count(*) FROM ${schema}.stock_movement_events)::int AS events`);
        assert.equal(audit.moves, audit.events);
        for (const sql of ['SELECT * FROM ' + schema + '.stock_movement_events',
            'DELETE FROM ' + schema + '.stock_movements', 'UPDATE ' + schema + '.stock_movements SET quantity = 10',
            'TRUNCATE ' + schema + '.stock_movements', 'UPDATE ' + schema + '.stock_lots SET expires_on = NULL',
            'DELETE FROM ' + schema + '.stock_locations']) {
            await assert.rejects(sequelize.query(sql), error => error.original?.code === '42501');
        }
        await assert.rejects(sequelize.transaction({ isolationLevel: 'REPEATABLE READ' }, transaction =>
            sequelize.query(`UPDATE ${schema}.stock_items SET situacao = 'inativo' WHERE id = $item`,
                { bind: { item: item.id }, transaction })), error => error.original?.code === '25001');
        await send('patch', movementPath + '/' + firstMovement.id, { quantidade: '1' }).expect(404);
        const accountLock = await db.transaction();
        let pending;
        try {
            await db.query(`SELECT id FROM ${schema}.users WHERE id = $id FOR UPDATE`, {
                bind: { id: accounts.admin2.id }, transaction: accountLock
            });
            pending = post('saida', from(plain, (await positions(plain))[0].loteId, { motivoSaida: 'perda', observacao: 'Sintético' }),
                'admin2').then(res => res.status);
            await delay(40);
            await sessions.revoke(auth.admin2.cookie.split('=')[1]);
            await accountLock.commit();
            assert.equal(await pending, 401);
        } finally {
            if (!accountLock.finished) await accountLock.rollback();
            await pending;
        }
    });
}

test('movimentações imutáveis e saldos derivados em esquema descartável de rita_test', async t => {
    await withMigrationDatabase('test', async ({ sequelize: db, target }) => {
        assert.equal(target.database, 'rita_test');
        const schema = 'rita_stock_' + randomUUID().replaceAll('-', '');
        const context = db.getQueryInterface();
        await db.query('CREATE SCHEMA ' + schema);
        try {
            await db.query('GRANT USAGE ON SCHEMA ' + schema + ' TO rita_test_app');
            const migrations = (await readdir(migrationDirectory)).filter(name => name.endsWith('.js')).sort();
            assert.equal(migrations.length, 12);
            for (const file of migrations.slice(0, -1)) await require(join(migrationDirectory, file)).up({ context }, schema);
            await t.test('décima segunda migration reverte vazia e reaplica os dois locais', async () => {
                await stockMigration.up({ context }, schema);
                await stockMigration.down({ context }, schema);
                await stockMigration.up({ context }, schema);
            });
            await withApplicationDatabase('test', ({ sequelize }) => exercise(t, db, sequelize, schema));
            await t.test('reversão recusa apagar lotes e movimentações', async () => {
                await assert.rejects(stockMigration.down({ context }, schema), /Reversão bloqueada/);
            });
        } finally {
            await db.query('DROP SCHEMA ' + schema + ' CASCADE');
        }
    });
});
