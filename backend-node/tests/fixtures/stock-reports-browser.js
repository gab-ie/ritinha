const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

async function verifyStockReports({ send, evaluate, target, paths }, origin, { login, until, interceptRead }) {
    const admin = await login('admin');
    const other = await login('admin');
    const visit = route => send('Page.navigate', { url: origin + route });
    const includes = phrase => evaluate(value => document.body?.innerText.includes(value), phrase);
    const text = phrase => until(() => includes(phrase), phrase);
    const click = name => until(() => evaluate(label => {
        const button = [...document.querySelectorAll('main button')].find(el =>
            el.textContent.trim() === label && !el.matches(':disabled, [inert] *'));
        if (!button) return false;
        button.click();
        return true;
    }, name), name);
    const select = name => until(() => evaluate(value => {
        const radio = document.querySelector('input[name=tipoRelatorio][value="' + value + '"]');
        if (!radio) return false;
        radio.click();
        return radio.checked;
    }, name), 'selecionar relatório ' + name);
    const field = (name, value) => until(() => evaluate((key, data) => {
        const el = document.querySelector('main [name="' + key + '"]');
        if (!el || el.matches(':disabled, [inert] *') ||
            (el.tagName === 'SELECT' && ![...el.options].some(option => option.value === data))) return false;
        el.value = data;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        return true;
    }, name, value), 'preencher ' + name);
    const stats = () => evaluate(() => Object.fromEntries([...document.querySelectorAll('.admin-overview-stats .stat')].map(stat =>
        [stat.querySelector('.stat-label').textContent, Number(stat.querySelector('.stat-value').textContent)])));
    const table = () => evaluate(() => [...document.querySelectorAll('main .data-table tbody tr')].map(row => row.innerText));
    const layout = async expectScroll => assert.equal(await evaluate(overflow => {
        const scroll = document.querySelector('main .data-table')?.closest('.table-scroll');
        return document.documentElement.scrollWidth <= window.innerWidth + 1 && scroll &&
            getComputedStyle(scroll).overflowX === 'auto' && (!overflow || scroll.scrollWidth > scroll.clientWidth);
    }, expectScroll), true);
    const api = async (path, body) => {
        const response = await fetch(origin + path, { headers: other, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
        assert.equal(response.status, body ? 201 : 200, path);
        return response.json();
    };

    async function inBackground(work) {
        const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
        try {
            await send('Target.activateTarget', { targetId });
            await until(() => evaluate(() => document.hidden), 'suspensão da aba');
            await work();
            await send('Target.activateTarget', { targetId: target.id });
            await until(() => evaluate(() => !document.hidden), 'retorno à aba');
        } finally {
            await send('Target.closeTarget', { targetId });
        }
    }

    await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Network.setCookie', { name: 'rita_session', value: admin.Cookie.split('=')[1], url: origin,
        httpOnly: true, sameSite: 'Strict' });
    const { dataOperacional } = await api('/api/stock/overview');
    const day = dataOperacional.split('-').reverse().join('/');
    const supplier = await api('/api/suppliers', { razaoSocial: 'Fornecedor sintético de relatório', cnpj: '00000004000099' });
    const item = await api('/api/stock-items', { nome: 'Papel sintético do relatório', codigoInterno: 'REL-CHROME',
        categoria: 'material', unidade: 'kg', controleLoteValidade: 'lote_validade', estoqueMinimo: '5' });
    const [main, support] = await api('/api/stock/locations');
    const common = { itemId: item.id, unidadeEsperada: 'kg' };

    const unavailable = interceptRead('/api/stock/overview', { status: 503 });
    await visit('/admin');
    await until(unavailable.started, 'iniciar consulta indisponível de indicadores');
    await unavailable.release();
    await text('Não foi possível consultar o estoque.');
    assert.deepEqual(await stats(), {});
    await click('Tentar novamente');
    await text(item.nome);
    const before = await stats();
    const renewals = paths.filter(request => request === '/api/auth/session/activity').length;
    let received;
    await inBackground(async () => {
        received = await api('/api/stock/movements/entrada', {
            ...common, quantidade: '6.125', chave: randomUUID(), fornecedorId: supplier.id,
            localDestinoId: main.id, numeroLote: 'REL-C', validade: dataOperacional,
        });
    });
    await until(async () => (await stats())['Movimentações recentes'] === before['Movimentações recentes'] + 1, 'recontar movimentos');
    assert.equal((await stats())['Estoque baixo'], before['Estoque baixo'] - 1);
    await click('Próximos do vencimento');
    await text('REL-C · ' + day + ' · 6,125 kg');
    await layout(false);

    await visit('/admin/relatorios');
    await text('Resultado do relatório');
    await field('q', item.codigoInterno);
    await click('Gerar relatório');
    await until(async () => (await table()).length === 1 && (await table())[0].includes('6,125 kg'), 'filtrar a posição atual');
    await field('q', 'rascunho em memória');
    const move = { ...common, loteId: received.loteId };
    await inBackground(async () => {
        await api('/api/stock/movements/transferencia', { ...move, localOrigemId: main.id,
            localDestinoId: support.id, quantidade: '1', chave: randomUUID() });
        await api('/api/stock/movements/saida', { ...move, localOrigemId: support.id, setorConsumidor: 'admin',
            motivoSaida: 'consumo', quantidade: '0.375', chave: randomUUID() });
    });
    await text('0,625 kg');
    assert.ok((await table()).some(row => row.includes('5,125 kg')));
    assert.equal(await evaluate(() => document.querySelector('input[name=q]').value), 'rascunho em memória');

    await select('movimentacoes');
    await field('q', item.codigoInterno);
    await field('operacao', 'consumo');
    await field('setorConsumidor', 'admin');
    await field('dataInicial', day);
    await field('dataFinal', day);
    await click('Gerar relatório');
    await text('Saída para consumo');
    await until(async () => (await table()).length === 1 && (await table())[0].includes('0,375 kg'), 'filtrar consumo e período');
    assert.equal((await table())[0].includes('Transferência'), false);
    assert.equal(paths.filter(request => request === '/api/auth/session/activity').length, renewals);

    for (const width of [900, 390]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width === 390 });
        await layout(true);
    }
    await click('Limpar filtros');
    await select('posicao');
    await field('q', 'produto sintético inexistente');
    await click('Gerar relatório');
    await text('Nenhum resultado para os filtros');

    await visit('/admin');
    await text('Alertas de estoque');
    await layout(true);
    await click('Atualizar visão geral');
    await until(async () => (await stats())['Movimentações recentes'] === before['Movimentações recentes'] + 3, 'atualizar os indicadores manualmente');
}

module.exports = { verifyStockReports };
