const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

async function verifyStock({ send, evaluate, target, paths }, origin, { login, until, mobile, interceptRead }) {
    const admin = await login('admin');
    await send('Network.setCookie', { name: 'rita_session', value: admin.Cookie.split('=')[1], url: origin,
        httpOnly: true, sameSite: 'Strict' });
    await send('Emulation.setDeviceMetricsOverride', mobile
        ? { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }
        : { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false });
    const visit = route => send('Page.navigate', { url: origin + route });
    const text = phrase => until(() => evaluate(value => document.body?.innerText.includes(value), phrase), phrase);
    const click = label => until(() => evaluate(value => {
        const button = [...document.querySelectorAll('main :is(button,a)')].find(el =>
            el.textContent.trim() === value && !el.matches(':disabled, [inert] *'));
        if (!button) return false;
        button.click();
        return true;
    }, label), label);
    const fill = values => until(() => evaluate(entries => {
        const changes = Object.entries(entries).map(([name, value]) => [document.querySelector('main [name="' + name + '"]'), value]);
        if (changes.some(([field, value]) => !field || field.matches(':disabled, [inert] *') ||
            (field.tagName === 'SELECT' && ![...field.options].some(option => option.value === value)))) return false;
        for (const [field, value] of changes) {
            field.value = value;
            field.dispatchEvent(new Event('input', { bubbles: true }));
            field.dispatchEvent(new Event('change', { bubbles: true }));
            field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        }
        return true;
    }, values), 'preencher ' + Object.keys(values).join(', '));
    const path = () => evaluate(() => location.pathname);
    const validWidth = async () => assert.equal(await evaluate(() =>
        document.documentElement.scrollWidth <= window.innerWidth + 1), true);
    const tableLayout = async (selector, overflow) => {
        await until(() => evaluate(css => !!document.querySelector(css + ' tbody tr'), selector), 'linhas da tabela');
        await validWidth();
        const layout = await evaluate(css => {
            const scroll = document.querySelector(css + ' .table-scroll');
            const link = scroll.querySelector('.button');
            return [getComputedStyle(scroll).overflowX, scroll.scrollWidth > scroll.clientWidth,
                getComputedStyle(scroll.querySelector('td')).overflowWrap, getComputedStyle(link).whiteSpace];
        }, selector);
        assert.deepEqual(layout, ['auto', overflow, 'break-word', 'nowrap']);
    };
    const get = async route => {
        const res = await fetch(origin + route, { headers: admin });
        assert.equal(res.status, 200, route);
        return res.json();
    };
    const suffix = mobile ? 'móvel' : 'desktop';
    const name = 'Material administrativo ' + suffix;
    await visit('/admin/fornecedores/novo');
    await text('Cadastrar fornecedor');
    await fill({ razaoSocial: 'Fornecedor sintético ' + suffix, cnpj: mobile ? '00000002000008' : '00000003000044' });
    await click('Salvar cadastro');
    await text('Cadastro salvo.');
    const supplier = (await path()).split('/').at(-1);

    await visit('/admin/estoque/novo');
    await text('Cadastrar item de estoque');
    await fill({ nome: name, codigoInterno: mobile ? '724-MOV' : '724-DESK',
        categoria: 'material', unidade: 'kg', controleLoteValidade: 'lote_validade' });
    await click('Salvar cadastro');
    await text('Nenhuma movimentação registrada para este item.');
    const item = (await path()).split('/').at(-1);
    const [main, support] = await get('/api/stock/locations');
    const expiryInput = '31/12/2099';
    const movement = '/admin/movimentacoes/nova';
    const now = type => movement + '?tipo=' + type + '&itemId=' + item;

    await visit(now('entrada'));
    await text('Registrar movimentação');
    await fill({ itemId: item, quantidade: '10,125', localDestinoId: main.id, fornecedorId: supplier });
    await fill({ numeroLote: 'LT-001', validade: expiryInput, referencia: 'Registro sintético 72' });
    const lookups = paths.filter(request => request === '/api/stock/locations').length;
    const renewals = paths.filter(request => request === '/api/auth/session/activity').length;
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    try {
        await send('Target.activateTarget', { targetId });
        await until(() => evaluate(() => document.hidden), 'suspensão da aba');
        await send('Target.activateTarget', { targetId: target.id });
        await until(() => evaluate(() => !document.hidden), 'retorno à aba');
        await until(() => paths.filter(request => request === '/api/stock/locations').length > lookups, 'revalidar consultas');
        assert.deepEqual(await evaluate(() => ['quantidade', 'numeroLote', 'validade', 'referencia'].map(name =>
            document.querySelector('main [name="' + name + '"]').value)), ['10,125', 'LT-001', expiryInput, 'Registro sintético 72']);
        assert.equal(paths.filter(request => request === '/api/auth/session/activity').length, renewals);
    } finally {
        await send('Target.closeTarget', { targetId });
    }
    await validWidth();
    await click('Revisar movimentação');
    await text('Confirmar entrada');
    await click('Confirmar movimentação');
    await text('Movimentação registrada.');
    await text(expiryInput);
    const [inserted] = (await get('/api/stock/movements?itemId=' + item)).items;
    assert.equal(inserted.quantidade, '10.125');

    await visit(now('transferencia'));
    await text('Local de origem');
    await fill({ itemId: item, quantidade: '3,125', localOrigemId: main.id });
    await fill({ localDestinoId: support.id, loteId: inserted.loteId });
    await text('Disponível 10,125 kg');
    await click('Revisar movimentação');
    await text('Confirmar transferência');
    await click('Confirmar movimentação');
    await text('Movimentação registrada.');
    assert.equal((await get('/api/stock-items/' + item + '?saldos=1')).saldoFisico, '10.125');

    await visit(now('saida'));
    await text('Motivo da saída');
    await fill({ itemId: item, quantidade: '4', localOrigemId: support.id, motivoSaida: 'consumo' });
    await fill({ setorConsumidor: 'admin', loteId: inserted.loteId });
    await click('Revisar movimentação');
    await click('Confirmar movimentação');
    await text('Saldo insuficiente');
    assert.equal(await evaluate(() => document.querySelector('main [name="quantidade"]').value), '4');
    await fill({ quantidade: '0,125' });
    await click('Revisar movimentação');
    await click('Confirmar movimentação');
    await text('Movimentação registrada.');
    await text('Administração');
    await validWidth();

    await click('Ver item');
    await text('Lotes e saldos por local');
    await text('3 kg');
    await text('7 kg');
    await validWidth();
    await send('Page.reload');
    await text('Saldo físico total');
    await text('10 kg');
    const totals = await get('/api/stock-items/' + item + '?saldos=1');
    assert.deepEqual([totals.saldoFisico, totals.saldoDisponivel], ['10', '10']);

    await visit('/admin/movimentacoes');
    await text('Histórico de movimentações');
    await fill({ busca: name, tipo: 'transferencia', localId: support.id });
    await click('Aplicar filtros');
    await until(() => evaluate(product => {
        const items = [...document.querySelectorAll('main tbody tr')];
        return items.length === 1 && items[0].innerText.includes(product) && items[0].innerText.includes('Transferência');
    }, name), 'histórico filtrado');
    await tableLayout('.admin-table-movimentacoes', mobile);
    await click('Ver detalhes');
    await text('Estoque principal');
    await text('Estoque de apoio');
    await text('3,125 kg');
    assert.deepEqual(await evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
    assert.deepEqual(await evaluate(async () => (await indexedDB.databases()).map(db => db.name)), []);

    if (!mobile) {
        await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 900, deviceScaleFactor: 1, mobile: false });
        await visit('/admin/movimentacoes');
        await tableLayout('.admin-table-movimentacoes', true);
    }
    await visit('/admin/estoque');
    await tableLayout('.admin-table-estoque', true);
    if (!mobile) {
        await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
        await tableLayout('.admin-table-estoque', false);
    }

    await visit(now('transferencia'));
    await fill({ itemId: item, quantidade: '1', localOrigemId: support.id });
    await fill({ localDestinoId: main.id, loteId: inserted.loteId, referencia: 'Rascunho sintético' });
    await text('Físico 3 kg · Disponível 3 kg');
    const positionPath = '/api/stock/positions?' + new URLSearchParams({ itemId: item, localId: support.id, loteId: inserted.loteId });
    const old = interceptRead(positionPath, { body: await get(positionPath) });
    const background = await send('Target.createTarget', { url: 'about:blank' });
    try {
        await send('Target.activateTarget', { targetId: background.targetId });
        await until(() => evaluate(() => document.hidden), 'ocultar formulário');
        await send('Target.activateTarget', { targetId: target.id });
        await until(old.started, 'iniciar consulta anterior ao conflito');
        const other = await login('admin');
        const debit = await fetch(origin + '/api/stock/movements/saida', {
            method: 'POST', headers: other, body: JSON.stringify({
                itemId: item, localOrigemId: support.id, loteId: inserted.loteId, chave: randomUUID(),
                unidadeEsperada: 'kg', quantidade: '3', motivoSaida: 'consumo', setorConsumidor: 'admin'
            })
        });
        assert.equal(debit.status, 201);
        const activityBefore = paths.filter(request => request === '/api/auth/session/activity').length;
        await click('Revisar movimentação');
        await click('Confirmar movimentação');
        await text('Saldo insuficiente na posição de origem');
        await text('Físico 0 kg · Disponível 0 kg · Posição sem saldo físico');
        await old.release();
        await text('Físico 0 kg · Disponível 0 kg');
        assert.equal(paths.filter(request => request === '/api/auth/session/activity').length, activityBefore);
        assert.deepEqual(await evaluate(() => ['quantidade', 'localOrigemId', 'localDestinoId', 'loteId', 'referencia'].map(name =>
            document.querySelector('main [name="' + name + '"]').value)), ['1', support.id, main.id, inserted.loteId, 'Rascunho sintético']);
    } finally {
        await old.release();
        await send('Target.closeTarget', { targetId: background.targetId });
    }
}

module.exports = { verifyStock };
