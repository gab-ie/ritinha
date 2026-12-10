const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const request = require('supertest');
const { withMigrationDatabase } = require('../../src/database/migrations');
const { withApplicationDatabase } = require('../../src/database/sequelize');
const { readAuthConfig } = require('../../src/config/auth');
const { createApp } = require('../../src/app');
const { createAuthRouter } = require('../../src/http/auth');
const { createInventoryRouter } = require('../../src/http/inventory');
const { defineUser } = require('../../src/models/user');
const { createSessions } = require('../../src/services/sessions');
const { hashPassword } = require('../../src/services/passwords');

const migration = require('../../migrations/20261210030000-create-inventory-catalog');
const prerequisites = [
    require('../../migrations/20261206000000-create-users'),
    require('../../migrations/20261206010000-create-auth-sessions'),
    require('../../migrations/20261208000000-add-user-management'),
    require('../../migrations/20261208010000-add-user-access-management')
];
const suppliers = '/api/suppliers';
const items = '/api/stock-items';
// Vetor oficial alfanumérico e números sintéticos com ordem de estabelecimento 0000.
const numeric = '00000001000055';
const alpha = '12ABC34501DE35';
const supplierDraft = { razaoSocial: 'Distribuição Sintética', cnpj: numeric };
const itemDraft = { nome: 'Material sintético', codigoInterno: '001-kit', categoria: 'material', unidade: 'un' };

async function verifyRegistration(t, db, sequelize, schema) {
    const User = defineUser(sequelize).schema(schema);
    const config = readAuthConfig({}, 3000);
    const sessions = createSessions(sequelize, config, { schema });
    const context = { config, getAuthContext: async () => ({ User, sessions }) };
    const api = request(createApp(createAuthRouter(context), null, null, null, null, null, {
        suppliers: createInventoryRouter(context, 'suppliers'),
        stockItems: createInventoryRouter(context, 'stockItems')
    }));
    const password = 'Senha sintética ' + randomUUID();
    const passwordHash = await hashPassword(password);
    const accounts = {};
    const credentials = {};
    for (const username of ['admin', 'admin2', 'recepcao', 'enfermagem', 'medico']) {
        const role = username === 'admin2' ? 'admin' : username;
        accounts[username] = await User.create({ full_name: 'Conta sintética', email: username + '@example.invalid',
            username, role, is_active: true, password_hash: passwordHash });
        const login = await api.post('/api/auth/login').set('Origin', config.origin)
            .send({ identifier: username, password }).expect(200);
        credentials[username] = { cookie: login.headers['set-cookie'][0].split(';')[0], csrf: login.body.csrfToken };
    }
    function send(method, path, body, role = 'admin') {
        const operation = api[method](path);
        const auth = credentials[role];
        if (auth) operation.set('Cookie', auth.cookie);
        if (body) {
            operation.set('Origin', config.origin).send(body);
            if (auth) operation.set('X-CSRF-Token', auth.csrf);
        }
        return operation;
    }

    let supplier;
    let item;
    await t.test('quatro perfis, origem e CSRF em ambas as rotas', async () => {
        for (const [path, draft] of [[suppliers, supplierDraft], [items, itemDraft]]) {
            const recordPath = path + '/' + randomUUID();
            await send('get', path, null, null).expect(401);
            for (const role of ['recepcao', 'enfermagem', 'medico']) {
                await send('get', path, null, role).expect(403);
                await send('get', recordPath, null, role).expect(403);
                await send('post', path, draft, role).expect(403);
                await send('patch', recordPath, draft, role).expect(403);
            }
            await send('post', path, draft).unset('X-CSRF-Token').expect(403);
            await send('post', path, draft).set('Origin', 'https://example.invalid').expect(403);
            await send('get', recordPath).expect(404);
            await send('get', path + '/abc').expect(400);
            await send('get', recordPath + '?q=a').expect(400);
        }
    });

    await t.test('CNPJ nos dois formatos, contatos opcionais e zeros iniciais', async () => {
        for (const invalid of [{ cnpj: '00.000.001/0000-56' }, { cnpj: '12ABC34501DE36' }, { cnpj: '00000000000000' },
            { cnpj: 123 }, { cnpj: '12-ABC34501DE35' }, { cnpj: '12ABC34501ＤE35' }, { razaoSocial: '' },
            { telefone: '(01) 2000-0000' }, { email: 'email@@example.invalid' }, { uf: 'XX' }, { cep: '123' }]) {
            await send('post', suppliers, { ...supplierDraft, ...invalid }).expect(422);
        }
        for (const field of ['id', 'actorId', 'revision', 'createdAt', 'updatedAt', 'expectedRevision']) {
            await send('post', suppliers, { ...supplierDraft, [field]: randomUUID() }).expect(400);
        }
        const saved = await send('post', suppliers, { ...supplierDraft, cnpj: '00.000.001/0000-55',
            nomeFantasia: '  São Teste  ', telefone: '(11) 2000-0000', email: 'Sintetico@EXAMPLE.INVALID',
            cep: '01234-567', numero: '0', municipio: 'São Teste', uf: 'sp' }).expect(201);
        supplier = saved.body;
        assert.equal(saved.headers.location, suppliers + '/' + supplier.id);
        assert.equal(saved.headers['cache-control'], 'no-store');
        assert.deepEqual([supplier.cnpj, supplier.nomeFantasia, supplier.telefone, supplier.email, supplier.cep, supplier.uf, supplier.numero],
            [numeric, 'São Teste', '1120000000', 'Sintetico@example.invalid', '01234567', 'SP', '0']);
        assert.equal(supplier.complemento, null);
        assert.equal(supplier.situacao, 'ativo');
        await send('get', suppliers + '/' + supplier.id).expect(200, supplier);
        await send('post', suppliers, supplierDraft).expect(409);
        const official = (await send('post', suppliers, { razaoSocial: 'Exemplo de teste', cnpj: '12.abc.345/01de-35' }).expect(201)).body;
        assert.equal(official.cnpj, alpha);
    });

    await t.test('a unicidade no banco protege os dois cadastros concorrentes', async () => {
        for (const [path, first, second] of [
            [suppliers, { razaoSocial: 'Fornecimento sintético', cnpj: '000TESTE000053' },
                { razaoSocial: 'Distribuição sintética paralela', cnpj: '00.0te.ste/0000-53' }],
            [items, { ...itemDraft, codigoInterno: 'kit-concorrente' }, { ...itemDraft, codigoInterno: 'KIT-CONCORRENTE' }]
        ]) {
            const responses = await Promise.all([send('post', path, first), send('post', path, second, 'admin2')]);
            assert.deepEqual(responses.map(result => result.status).sort(), [201, 409]);
        }
    });

    await t.test('mínimo decimal exato, unidade indivisível e código estável, sem saldo', async () => {
        for (const invalid of [{ unidade: 'peça' }, { categoria: 'livre' }, { estoqueMinimo: '-1' }, { estoqueMinimo: '1.2' },
            { unidade: 'kg', estoqueMinimo: '1.0000' }, { estoqueMinimo: '1000000000' }, { estoqueMinimo: 1 },
            { unidade: 'kg', estoqueMinimo: '1e2' }]) {
            await send('post', items, { ...itemDraft, ...invalid }).expect(422);
        }
        for (const field of ['saldo', 'fornecedorId', 'quantidadeInicial']) {
            await send('post', items, { ...itemDraft, [field]: 0 }).expect(400);
        }
        const saved = await send('post', items, { ...itemDraft, unidade: 'kg', estoqueMinimo: '0000.105', controleLoteValidade: 'lote' })
            .expect(201);
        item = saved.body;
        assert.equal(item.codigoInterno, '001-KIT');
        assert.equal(item.estoqueMinimo, '0.105');
        assert.ok(!Object.hasOwn(item, 'saldo'));
        await send('get', items + '/' + item.id).expect(200, item);
        const recordPath = items + '/' + item.id;
        await send('patch', recordPath, { expectedRevision: item.revision, codigoInterno: 'ALTERADO' }).expect(400);
        await send('patch', recordPath, { expectedRevision: item.revision, unidade: 'un' }).expect(422);
        const zero = (await send('patch', recordPath, { expectedRevision: item.revision, unidade: 'un', estoqueMinimo: '0' }).expect(200)).body;
        assert.equal(zero.estoqueMinimo, '0');
        item = (await send('patch', recordPath, { expectedRevision: zero.revision, estoqueMinimo: null, situacao: 'inativo' }).expect(200)).body;
        assert.equal(item.estoqueMinimo, null);
        assert.equal(item.situacao, 'inativo');
    });

    await t.test('PATCH preserva omissões, limpa campos e recusa uma revisão obsoleta', async () => {
        const path = suppliers + '/' + supplier.id;
        await send('patch', path, { nomeFantasia: null }).expect(400);
        const old = supplier;
        const responses = await Promise.all([
            send('patch', path, { expectedRevision: old.revision, nomeFantasia: null }),
            send('patch', path, { expectedRevision: old.revision, logradouro: 'Rua Sintética' }, 'admin2')
        ]);
        assert.deepEqual(responses.map(result => result.status).sort(), [200, 409]);
        const winner = responses.find(result => result.status === 200).body;
        await send('get', path).expect(200, winner);
        supplier = (await send('patch', path, { expectedRevision: winner.revision, nomeFantasia: null, situacao: 'inativo' }).expect(200)).body;
        assert.equal(supplier.nomeFantasia, null);
        assert.equal(supplier.telefone, old.telefone);
        assert.notEqual(supplier.revision, old.revision);
        await send('patch', path, { expectedRevision: supplier.revision, situacao: 'inativo' }).expect(200, supplier);
        await send('patch', path, { expectedRevision: supplier.revision, cnpj: alpha }).expect(409);
        await send('delete', path).expect(404);
    });

    await t.test('busca normalizada, filtros, projeções e paginação estável', async () => {
        const search = await send('get', suppliers + '?q=' + encodeURIComponent('00.000.001/0000-55') +
            '&situacao=inativo&uf=SP&municipio=' + encodeURIComponent('São')).expect(200);
        assert.deepEqual(search.body.items.map(row => row.id), [supplier.id]);
        assert.ok(!Object.hasOwn(search.body.items[0], 'logradouro'));
        const first = (await send('get', suppliers + '?limit=1').expect(200)).body;
        const second = (await send('get', suppliers + '?limit=1&page=2').expect(200)).body;
        assert.equal(first.total, 3);
        assert.notEqual(first.items[0].id, second.items[0].id);
        const stock = (await send('get', items + '?q=001-kit&categoria=material&unidade=un&situacao=inativo').expect(200)).body;
        assert.deepEqual(stock.items.map(row => row.id), [item.id]);
        await send('get', items + '?page=0').expect(400);
        await send('get', items + '?limit=51').expect(400);
        await send('get', items + '?categoria=material&categoria=insumo').expect(422);
        await send('get', suppliers + '?extra=1').expect(400);
        assert.equal((await send('get', items + '?q=%25').expect(200)).body.total, 0);
    });

    await t.test('auditoria contém só campos alterados e falha nas gravações de forma atômica', async () => {
        const events = schema + '.inventory_registration_events';
        const rows = await db.query('SELECT actor_id, operation, occurred_at, changed_fields FROM ' + events + ' WHERE supplier_id = $id',
            { bind: { id: supplier.id }, type: 'SELECT' });
        assert.ok(rows.every(row => [accounts.admin.id, accounts.admin2.id].includes(row.actor_id) && row.occurred_at instanceof Date));
        assert.equal(rows.filter(row => row.operation === 'updated').length, 2);
        assert.ok(rows.some(row => row.operation === 'updated' && row.changed_fields.includes('situacao')));
        assert.ok(!JSON.stringify(rows).includes(numeric));
        assert.ok(!JSON.stringify(rows).includes(supplier.email));

        const grant = 'INSERT (actor_id, supplier_id, stock_item_id, operation, changed_fields) ON ' + events;
        await db.query('REVOKE ' + grant + ' FROM rita_test_app');
        try {
            await send('post', suppliers, { razaoSocial: 'Rollback sintético', cnpj: '00TESTE2000017' }).expect(500);
            await send('patch', items + '/' + item.id, { expectedRevision: item.revision, nome: 'Rollback sintético' }).expect(500);
            assert.equal((await send('get', suppliers + '?q=Rollback').expect(200)).body.total, 0);
            await send('get', items + '/' + item.id).expect(200, item);
        } finally {
            await db.query('GRANT ' + grant + ' TO rita_test_app');
        }
    });

    await t.test('papel da aplicação não apaga, não lê auditoria e não altera código ou ID', async () => {
        for (const sql of ['SELECT * FROM ' + schema + '.inventory_registration_events',
            'UPDATE ' + schema + '.inventory_registration_events SET operation = operation',
            'DELETE FROM ' + schema + '.suppliers', 'TRUNCATE ' + schema + '.stock_items',
            'UPDATE ' + schema + ".stock_items SET codigo_interno = 'NOVO'",
            'UPDATE ' + schema + '.suppliers SET id = gen_random_uuid()']) {
            await assert.rejects(sequelize.query(sql), error => error.original?.code === '42501');
        }
        await assert.rejects(sequelize.query('UPDATE ' + schema + '.stock_items SET estoque_minimo = 0.0001'),
            error => error.original?.code === '23514');
        const secret = credentials.admin.cookie.split('=')[1];
        assert.ok(await sessions.find(secret));
        await sessions.revoke(secret);
        await send('get', suppliers).expect(401);
    });
}

test('cadastros administrativos persistentes e migration em esquema descartável do rita_test', async t => {
    await withMigrationDatabase('test', async ({ sequelize: db, target }) => {
        assert.equal(target.database, 'rita_test');
        const schema = 'rita_catalog_' + randomUUID().replaceAll('-', '');
        const context = db.getQueryInterface();
        await db.query('CREATE SCHEMA ' + schema);
        try {
            await db.query('GRANT USAGE ON SCHEMA ' + schema + ' TO rita_test_app');
            for (const prerequisite of prerequisites) await prerequisite.up({ context }, schema);
            await t.test('reverte esquema vazio e volta a aplicar a migration', async () => {
                await migration.up({ context }, schema);
                await migration.down({ context }, schema);
                await migration.up({ context }, schema);
            });
            await withApplicationDatabase('test', ({ sequelize }) => verifyRegistration(t, db, sequelize, schema));
            await t.test('bloqueia reversão quando já existem cadastros', async () => {
                await assert.rejects(migration.down({ context }, schema), /Reversão bloqueada/);
                const [row] = await db.query('SELECT count(*)::int AS count FROM ' + schema + '.suppliers', { type: 'SELECT' });
                assert.equal(row.count, 3);
            });
        } finally {
            await db.query('DROP SCHEMA ' + schema + ' CASCADE');
        }
    });
});
