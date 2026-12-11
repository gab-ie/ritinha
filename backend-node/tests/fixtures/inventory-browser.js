const assert = require('node:assert/strict');

async function verifyInventory({ send, evaluate, target, paths }, origin, { login, until, mobile, interceptRead }) {
    const admin = await login('admin');
    const useSession = headers => send('Network.setCookie', {
        name: 'rita_session', value: headers.Cookie.split('=')[1], url: origin, httpOnly: true, sameSite: 'Strict'
    });
    const visit = path => send('Page.navigate', { url: origin + path });
    const text = value => until(() => evaluate(needle => document.body?.innerText.includes(needle), value), value);
    const click = label => until(() => evaluate(needle => {
        const control = [...document.querySelectorAll('main :is(button, a)')].find(element =>
            element.textContent.trim() === needle && !element.matches(':disabled'));
        if (!control) return false;
        control.click();
        return true;
    }, label), 'acessar ' + label);
    const fill = values => until(() => evaluate(entries => {
        const fields = Object.entries(entries).map(([name, value]) =>
            [document.querySelector('main [name="' + name + '"]'), value]);
        if (fields.some(([field]) => !field || field.matches(':disabled, [inert] *'))) return false;
        for (const [field, value] of fields) {
            field.value = value;
            field.dispatchEvent(new Event('input', { bubbles: true }));
            field.dispatchEvent(new Event('change', { bubbles: true }));
            field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        }
        return true;
    }, values), 'preencher ' + Object.keys(values).join(', '));
    const value = name => evaluate(key => document.querySelector('main [name="' + key + '"]')?.value, name);
    const assertViewport = async () => assert.equal(await evaluate(() =>
        document.documentElement.scrollWidth <= window.innerWidth + 1), true);
    const count = path => paths.filter(request => request === path).length;
    const response = async (path, options = {}, headers = admin) => {
        const result = await fetch(origin + path, { ...options, headers });
        assert.equal(result.status, 200, path);
        return result.json();
    };

    await send('Emulation.setDeviceMetricsOverride', mobile
        ? { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }
        : { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false });
    await useSession(admin);
    const suffix = mobile ? 'móvel' : 'desktop';
    const cnpj = mobile ? '00000001000055' : '12abc34501de35';
    const formatted = mobile ? '00.000.001/0000-55' : '12.ABC.345/01DE-35';
    const cases = [
        { route: 'fornecedores', api: 'suppliers', action: 'Novo fornecedor', subject: 'fornecedor',
            name: 'fornecedor', fields: { razaoSocial: 'Distribuição sintética ' + suffix, cnpj, cep: '01234567',
                email: 'contato@example.invalid', municipio: 'São Teste', uf: 'SP' },
            draftField: 'nomeFantasia', display: formatted },
        { route: 'estoque', api: 'stock-items', action: 'Novo item', subject: 'item de estoque',
            name: 'item', fields: { nome: 'Insumo sintético ' + suffix, codigoInterno: mobile ? '000-mov' : '000-desk',
                categoria: 'insumo', unidade: 'kg', estoqueMinimo: '0,105' },
            draftField: 'descricao', display: '0,105' }
    ];

    for (const entry of cases) {
        const { route, api, action, subject, name, fields, draftField, display } = entry;
        const listPath = '/admin/' + route;
        await visit(listPath);
        await text(action);
        await click(action);
        await text('Cadastrar ' + subject);
        await fill(fields);
        if (fields.cnpj) assert.equal(await value('cnpj'), formatted);
        await assertViewport();
        await click('Salvar cadastro');
        await text('Cadastro salvo.');
        await text(display);
        const detailPath = await evaluate(() => location.pathname);
        assert.match(detailPath, /\/[0-9a-f-]{36}$/);
        const apiPath = '/api/' + api + '/' + detailPath.split('/').at(-1);
        await assertViewport();
        await send('Page.reload');
        await text(display);
        await click('Editar ' + name);
        await text('Editar ' + subject);
        const editPath = detailPath + '/editar';
        assert.equal(await evaluate(() => location.pathname), editPath);
        const draft = 'Descrição sintética ' + suffix;
        await fill({ [draftField]: draft });
        const reads = count(apiPath);
        const renewals = count('/api/auth/session/activity');

        const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
        try {
            await send('Target.activateTarget', { targetId });
            await until(() => evaluate(() => document.hidden), 'suspender o formulário');
            if (!mobile && fields.cnpj) {
                const other = await login('admin');
                const current = await response(apiPath, {}, other);
                await response(apiPath, { method: 'PATCH', body: JSON.stringify({
                    expectedRevision: current.revision, complemento: 'Alteração sintética em outra sessão'
                }) }, other);
            }
            await send('Target.activateTarget', { targetId: target.id });
            await until(() => evaluate(() => !document.hidden), 'voltar ao formulário');
            await text('Salvar alterações');
            await until(() => count(apiPath) > reads, 'atualizar a leitura do cadastro após revalidar');
            assert.equal(await value(draftField), draft);
            assert.equal(count('/api/auth/session/activity'), renewals);
        } finally {
            await send('Target.closeTarget', { targetId });
        }

        if (!mobile && fields.cnpj) {
            await text('Seu rascunho continua nesta tela.');
            await click('Salvar alterações');
            await text('O cadastro mudou desde a abertura.');
            assert.equal(await value(draftField), draft);
            await visit(editPath);
            await text('Editar fornecedor');
            await fill({ [draftField]: draft });
        }

        if (fields.cnpj) await fill({ email: '' });
        else await fill({ estoqueMinimo: '0' });
        await click('Salvar alterações');
        await text('Alterações salvas.');
        await text(draft);
        const saved = await response(apiPath);
        assert.equal(saved[draftField], draft);
        if (fields.cnpj) {
            assert.equal(saved.email, null);
            assert.equal(saved.cep, '01234567');
        } else {
            assert.equal(saved.estoqueMinimo, '0');
            assert.equal(Object.hasOwn(saved, 'saldo'), false);
            await text('Nenhuma movimentação registrada para este item.');
        }
        await assertViewport();
        await click('Voltar à listagem');
        const term = fields.cnpj ? formatted : fields.codigoInterno;
        await fill({ busca: term, situacao: 'ativo' });
        await click('Aplicar filtros');
        await text(fields.razaoSocial ?? fields.nome);
        await assertViewport();
        const listReads = count('/api/' + api);
        await click('Atualizar lista');
        await until(() => count('/api/' + api) > listReads, 'atualizar a lista manualmente');
        await text(fields.razaoSocial ?? fields.nome);
        assert.equal(count('/api/auth/session/activity'), renewals);
        assert.deepEqual(await evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
        assert.deepEqual(await evaluate(async () => (await indexedDB.databases()).map(database => database.name)), []);

        if (!mobile) {
            const unavailable = interceptRead('/api/' + api + '?page=1' + (fields.cnpj ? '' : '&saldos=1'), { status: 503 });
            await visit(listPath);
            await until(unavailable.started, 'simular indisponibilidade da lista');
            await unavailable.release();
            await text('Não foi possível consultar os cadastros.');
            await click('Tentar novamente');
            await text(fields.razaoSocial ?? fields.nome);
        }
    }

    for (const role of ['recepcao', 'enfermagem', 'medico']) {
        await useSession(await login(role));
        for (const { route, api, action } of cases) {
            await visit('/admin/' + route + '/novo');
            await text('Acesso não autorizado');
            assert.equal(await evaluate(needle => document.body.innerText.includes(needle), action), false);
            const status = await evaluate(async path => (await fetch('/api/' + path)).status, api);
            assert.equal(status, 403);
        }
    }
}

module.exports = { verifyInventory };
