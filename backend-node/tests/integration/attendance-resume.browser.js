// Execute com node e RITA_CHROME_PATH apontando para o Chrome. RITA_BROWSER_DIST pode indicar outro build do frontend.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { createReadStream } = require('node:fs');
const { access, mkdtemp, readFile, readdir, rm } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { basename, dirname, extname, join, resolve } = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { createApp } = require('../../src/app');
const { readAuthConfig } = require('../../src/config/auth');
const { withMigrationDatabase } = require('../../src/database/migrations');
const { withApplicationDatabase } = require('../../src/database/sequelize');
const { createAuthRouter } = require('../../src/http/auth');
const { createAttendancesRouter } = require('../../src/http/attendances');
const { createPatientsRouter } = require('../../src/http/patients');
const { createTriagesRouter } = require('../../src/http/triages');
const { createConsultationsRouter } = require('../../src/http/consultations');
const { createInventoryRouter } = require('../../src/http/inventory');
const { createStockRouter } = require('../../src/http/stock');
const { defineAttendance } = require('../../src/models/attendance');
const { definePatient } = require('../../src/models/patient');
const { defineTriage } = require('../../src/models/triage');
const { defineConsultation } = require('../../src/models/consultation');
const { defineUser } = require('../../src/models/user');
const { hashPassword } = require('../../src/services/passwords');
const { createSessions } = require('../../src/services/sessions');
const { verifyInventory } = require('../fixtures/inventory-browser');
const { verifyStock } = require('../fixtures/stock-browser');
const { verifyStockReports } = require('../fixtures/stock-reports-browser');

async function until(read, description) {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
        const value = await read();
        if (value) return value;
        await delay(25);
    }
    assert.fail('Tempo excedido para ' + description);
}

async function withChrome(executable, visit) {
    const temp = resolve(tmpdir());
    const profile = await mkdtemp(join(temp, 'rita-chrome-'));
    const chrome = spawn(executable, ['--headless=new', '--disable-background-networking', '--no-first-run',
        '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore', windowsHide: true });
    const closed = new Promise(done => chrome.once('close', done));
    const launchError = new Promise((_, fail) => chrome.once('error', fail));
    let socket;
    try {
        const port = await Promise.race([launchError, closed.then(() => assert.fail('O Chrome foi encerrado.')),
            until(async () => {
                const address = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
                return Number(address.split(/\s/u)[0]);
            }, 'iniciar o Chrome')]);
        const [target] = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
        socket = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise((opened, rejected) => {
            socket.addEventListener('open', opened, { once: true });
            socket.addEventListener('error', rejected, { once: true });
        });
        let sequence = 0;
        const pending = new Map();
        const paths = [];
        socket.addEventListener('close', () => {
            for (const result of pending.values()) result.reject(new Error('Conexão com o Chrome encerrada.'));
            pending.clear();
        });
        socket.addEventListener('message', event => {
            const message = JSON.parse(event.data);
            if (message.method === 'Network.requestWillBeSent') paths.push(new URL(message.params.request.url).pathname);
            const result = pending.get(message.id);
            if (!result) return;
            pending.delete(message.id);
            if (message.error) result.reject(new Error(message.error.message));
            else result.resolve(message.result);
        });
        function send(method, params = {}) {
            const id = ++sequence;
            const result = Promise.withResolvers();
            pending.set(id, result);
            socket.send(JSON.stringify({ id, method, params }));
            return result.promise;
        }
        const evaluate = async (fn, ...args) => {
            const { result, exceptionDetails } = await send('Runtime.evaluate', {
                expression: '(' + fn + ')(...' + JSON.stringify(args) + ')', returnByValue: true, awaitPromise: true
            });
            if (exceptionDetails) throw new Error(result.description);
            return result.value;
        };
        await send('Network.enable');
        await visit({ send, evaluate, target, paths });
    } finally {
        socket?.close();
        chrome.kill();
        await closed;
        assert.equal(dirname(profile), temp);
        await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
}

async function verifyPage(browser, origin, { desk, nurse, interceptRead }) {
    const { send, evaluate, target, paths } = browser;
    const { Cookie, ...deskHeaders } = desk;
    await send('Network.setCookie', { name: 'rita_session', value: Cookie.split('=')[1], url: origin, httpOnly: true, sameSite: 'Strict' });
    const post = async (path, body, headers) => {
        const res = await fetch(origin + path, { method: 'POST', headers, body: JSON.stringify(body) });
        assert.equal(res.status, 201, path);
        return res.json();
    };
    const patient = await post('/api/patients', { fullName: 'Pessoa sintética', birthDate: '2000-01-01',
        documentAbsenceReason: 'nao_possui' }, desk);
    const arrival = await post('/api/attendances', { patientId: patient.id }, desk);
    const path = '/api/attendances/' + arrival.id;
    const count = url => paths.filter(request => request === url).length;
    const includes = text => evaluate(value => document.body?.innerText.includes(value), text);
    const text = value => until(() => includes(value), value);
    const click = value => evaluate(label => {
        const button = [...document.querySelectorAll('main button')].find(item => item.textContent.trim() === label);
        if (!button || button.disabled) return false;
        button.click();
        return true;
    }, value);
    const inBackground = async action => {
        const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
        await send('Target.activateTarget', { targetId });
        await until(() => evaluate(() => document.hidden), 'ocultar os detalhes da Recepção');
        await action();
        await send('Target.activateTarget', { targetId: target.id });
        await until(() => evaluate(() => !document.hidden), 'voltar aos detalhes da Recepção');
        await send('Target.closeTarget', { targetId });
    };

    await send('Page.navigate', { url: origin + '/recepcao/atendimentos/' + arrival.id });
    await text('Aguardando triagem');
    await text('Cancelar atendimento');
    assert.equal(await click('Cancelar atendimento'), true);
    await until(() => evaluate(() => Boolean(document.querySelector('dialog[open]'))), 'abrir a confirmação');
    await inBackground(async () => {});
    await text('Aguardando triagem');
    assert.equal(await evaluate(() => Boolean(document.querySelector('dialog[open]'))), false);

    const initialReads = count(path);
    const initialChecks = count('/api/auth/session');
    try {
        const oldRead = interceptRead(path, { body: arrival });
        assert.equal(await click('Atualizar'), true);
        await until(oldRead.started, 'iniciar a leitura anterior');
        await text('Carregando atendimentos');
        assert.equal(await includes('Cancelar atendimento'), false);
        await inBackground(async () => { await post('/api/triages', { attendanceId: arrival.id }, nurse); });
        await text('Em triagem');
        assert.ok(count('/api/auth/session') > initialChecks);
        assert.ok(count(path) >= initialReads + 2);
        assert.equal(await includes('Cancelar atendimento'), false);
        await oldRead.release();
        assert.equal(await includes('Aguardando triagem'), false);

        const unavailable = interceptRead(path, { status: 503 });
        await inBackground(async () => {});
        await until(unavailable.started, 'iniciar a leitura indisponível');
        await text('Carregando atendimentos');
        assert.equal(await includes('Cancelar atendimento'), false);
        await unavailable.release();
        await text('Falha de comunicação ao consultar atendimentos');
        assert.equal(await click('Tentar novamente'), true);
        await text('Em triagem');

        const revoked = interceptRead(path);
        await inBackground(async () => {});
        await until(revoked.started, 'iniciar a leitura que será revogada');
        const logout = await fetch(origin + '/api/auth/logout', { method: 'POST', headers: { ...deskHeaders, Cookie } });
        assert.equal(logout.status, 204);
        await revoked.release();
        await text('Usuário ou E-mail');
        assert.equal(await includes('Em triagem'), false);
        assert.equal(count('/api/auth/session/activity'), 0);
    } finally {
        interceptRead.cleanup();
    }
}

async function verifyClinical({ send, evaluate, target, paths }, origin, { desk, nurse, parallelNurse, interceptRead }) {
    const request = async (url, method, headers, body, status = 201) => {
        const res = await fetch(origin + url, { method, headers, body: JSON.stringify(body) });
        assert.equal(res.status, status, url);
        return res.json();
    };
    const patient = await request('/api/patients', 'POST', desk, { fullName: 'Pessoa sintética ficha', birthDate: '2000-01-01',
        documentAbsenceReason: 'nao_possui' });
    const attendance = await request('/api/attendances', 'POST', desk, { patientId: patient.id });
    const started = await request('/api/triages', 'POST', nurse, { attendanceId: attendance.id });
    const path = '/api/triages/' + started.id;
    await send('Network.setCookie', { name: 'rita_session', value: nurse.Cookie.split('=')[1], url: origin,
        httpOnly: true, sameSite: 'Strict' });
    const text = value => until(() => evaluate(needle => document.body?.innerText.includes(needle), value), value);
    const click = label => until(() => evaluate(needle => {
        const button = [...document.querySelectorAll('button')].find(item => item.textContent.trim() === needle && !item.matches(':disabled'));
        if (!button) return false;
        button.click();
        return true;
    }, label), label);
    const value = name => evaluate(field => document.querySelector('[name="' + field + '"]')?.value, name);
    const fill = (name, next) => evaluate((field, input) => {
        const element = document.querySelector('[name="' + field + '"]');
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, input);
        element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    }, name, next);
    async function background(check) {
        const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
        await send('Target.activateTarget', { targetId });
        await until(() => evaluate(() => document.hidden), 'ocultar a ficha');
        await check();
        await send('Target.activateTarget', { targetId: target.id });
        await send('Target.closeTarget', { targetId });
    }

    await send('Page.navigate', { url: origin + '/enfermagem/ficha/' + started.id });
    await until(() => evaluate(() => Boolean(document.querySelector('input[name=chiefComplaint]:enabled'))), 'abrir a ficha');
    assert.ok(await evaluate(() => {
        const top = name => document.querySelector(`[name=${name}]`).getBoundingClientRect().top;
        const width = name => document.querySelector(`[name=${name}]`).getBoundingClientRect().width;
        return top('systolicBp') === top('heartRate') && width('measurementNotes') > width('systolicBp');
    }));
    const complaint = 'Queixa sintética primeiro preenchimento';
    await fill('chiefComplaint', complaint);
    await fill('weightKg', '000062,50');
    await fill('systolicBp', '120');
    await fill('allergyStatus', 'desconhecida');
    assert.equal(await value('riskClassification'), '');
    await fill('riskClassification', 'verde');
    assert.ok(await evaluate(() => Boolean(document.querySelector('.triage-risk-select[data-risk-category=verde]'))));
    await text('Alterações não salvas.');

    const unavailable = interceptRead('/api/auth/session', { status: 503 });
    try {
        await background(() => until(() => evaluate(() => Boolean(document.querySelector('[hidden][inert] input[name=chiefComplaint]'))),
            'manter o rascunho oculto e inerte'));
        await until(unavailable.started, 'iniciar a confirmação da sessão');
        await unavailable.release();
        await text('Sessão indisponível');
        await click('Verificar sessão');
        await text('Alterações não salvas.');
        assert.equal(await value('chiefComplaint'), complaint);
        assert.equal(await value('weightKg'), '000062,50');
        assert.equal(await value('allergyStatus'), 'desconhecida');
        assert.equal(await value('riskClassification'), 'verde');
        assert.deepEqual(await evaluate(async () => [localStorage.length, sessionStorage.length, (await indexedDB.databases()).length]), [0, 0, 0]);
        await click('Salvar rascunho');
        await text('Rascunho salvo.');
        await send('Page.reload');
        await until(async () => await value('weightKg') === '62,5', 'retomar o valor decimal persistido');
        assert.equal(await value('chiefComplaint'), complaint);
        assert.equal(await value('riskClassification'), 'verde');

        await fill('chiefComplaint', 'Alteração local sintética');
        await background(() => request(path, 'PATCH', parallelNurse, { version: 1,
            chiefComplaint: 'Alteração persistida na segunda sessão', riskClassification: 'amarelo',
            destination: 'sala_espera' }, 200));
        await text('A ficha mudou em outra sessão.');
        assert.equal(await value('chiefComplaint'), 'Alteração local sintética');
        assert.ok(await evaluate(() => document.querySelector('input[name=chiefComplaint]').matches(':disabled')));
        await click('Descartar alterações locais e carregar versão atual');
        assert.equal(await value('chiefComplaint'), 'Alteração persistida na segunda sessão');
        await fill('riskClassification', 'vermelho');
        await text('A conclusão pelo fluxo comum de espera não está disponível para a classificação vermelha.');
        await fill('destination', 'emergencia');
        const emergencyNotice = 'O fluxo operacional de emergência não está contemplado.';
        const directionText = () => evaluate(() => document.querySelector('select[name=destination]').closest('.form-section').innerText);
        assert.ok(!(await directionText()).includes(emergencyNotice));
        await click('Finalizar triagem');
        await text(emergencyNotice);
        assert.ok((await directionText()).includes(emergencyNotice));
        assert.ok(await evaluate(() => !document.body.innerText.includes('Confirmar finalização')));
        await fill('riskClassification', 'amarelo');
        await fill('destination', 'sala_espera');
        await click('Finalizar triagem');
        await click('Confirmar finalização');
        await text('Triagem finalizada e atendimento encaminhado para consulta.');
        await text('Aguardando consulta');
        await text('62,5 kg');
        await text('120 mmHg');
        await text('Não registrado');
        await text('Amarelo — Urgente');
        assert.ok(await evaluate(() => Boolean(document.querySelector('.triage-risk-label[data-risk-category=amarelo]'))));
        assert.equal(await value('chiefComplaint'), undefined);
        assert.ok(!paths.includes('/api/auth/session/activity'));
        const reception = await request('/api/attendances/' + attendance.id, 'GET', desk, undefined, 200);
        assert.equal(reception.status, 'aguardando_consulta');
        assert.equal(reception.clinical, undefined);
    } finally {
        interceptRead.cleanup();
    }
}

async function verifyNursingHistory({ send, evaluate, target, paths }, origin, { desk, nurse, parallelNurse }) {
    async function write(path, headers, data, status = 201, method = 'POST') {
        const res = await fetch(origin + path, { method, headers, body: JSON.stringify(data) });
        assert.equal(res.status, status, path);
        return res.json();
    }
    async function draft(name) {
        const patient = await write('/api/patients', desk, { fullName: name, birthDate: '2000-01-01', documentAbsenceReason: 'nao_possui' });
        const attendance = await write('/api/attendances', desk, { patientId: patient.id });
        const started = await write('/api/triages', parallelNurse, { attendanceId: attendance.id });
        return write('/api/triages/' + started.id, parallelNurse, { version: 0, chiefComplaint: 'Queixa de validação sintética',
            riskClassification: 'verde', destination: 'sala_espera', heightM: '1.730' }, 200, 'PATCH');
    }
    async function finalizeInBackground(record) {
        const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
        await send('Target.activateTarget', { targetId });
        await until(() => evaluate(() => document.hidden), 'ocultar a consulta da Enfermagem');
        try {
            await write('/api/triages/' + record.id + '/finalize', parallelNurse, { version: record.version }, 200);
        } finally {
            await send('Target.activateTarget', { targetId: target.id });
            await send('Target.closeTarget', { targetId });
        }
    }
    const text = value => until(() => evaluate(needle => document.querySelector('main')?.innerText.includes(needle), value), value);
    const count = path => paths.filter(request => request === path).length;
    const firstName = 'Pessoa sintética painel concluído';
    const secondName = 'Pessoa sintética histórico atualizado';
    const first = await draft(firstName);
    const second = await draft(secondName);
    await send('Network.setCookie', { name: 'rita_session', value: nurse.Cookie.split('=')[1], url: origin,
        httpOnly: true, sameSite: 'Strict' });
    await send('Page.navigate', { url: origin + '/enfermagem' });
    await text('Triagens concluídas hoje');
    const total = () => evaluate(() => Number([...document.querySelectorAll('.stat')]
        .find(item => item.querySelector('.stat-label').textContent === 'Triagens concluídas hoje')?.querySelector('.stat-value').textContent));
    const before = await total();
    const overviewReads = count('/api/triages/overview');
    await finalizeInBackground(first);
    await text(firstName);
    assert.equal(await total(), before + 1);
    assert.ok(count('/api/triages/overview') > overviewReads);

    await send('Page.navigate', { url: origin + '/enfermagem/registros' });
    await text(firstName);
    assert.equal(await evaluate(name => document.querySelector('main').innerText.includes(name), secondName), false);
    const historyReads = count('/api/triages/history');
    const sessions = count('/api/auth/session');
    await finalizeInBackground(second);
    await text(secondName);
    assert.ok(count('/api/triages/history') > historyReads);
    assert.ok(count('/api/auth/session') > sessions);

    await evaluate(name => [...document.querySelectorAll('tbody tr')].find(row => row.innerText.includes(name)).querySelector('a').click(), secondName);
    await text('Queixa de validação sintética');
    for (const value of ['1,73 m', 'Verde — Pouco urgente', 'Aguardando consulta', 'Concluída', 'Finalizada por']) await text(value);
    assert.equal(await evaluate(() => Boolean(document.querySelector('main [name=chiefComplaint]'))), false);
    assert.equal(await evaluate(() => [...document.querySelectorAll('main button')]
        .some(button => ['Salvar rascunho', 'Finalizar triagem'].includes(button.textContent.trim()))), false);
    assert.equal(count('/api/auth/session/activity'), 0);
}

async function verifyMedical({ send, evaluate, target, paths }, origin, { desk, nurse, doctor, anotherSession, login }) {
    const name = 'Pessoa sintética fluxo médico';
    async function enter(headers, path) {
        await send('Network.setCookie', { name: 'rita_session', value: headers.Cookie.split('=')[1],
            url: origin, httpOnly: true, sameSite: 'Strict' });
        await send('Page.navigate', { url: origin + path });
    }
    const text = value => until(() => evaluate(needle => document.body?.innerText.includes(needle), value), value);
    const click = (label, row = null) => until(() => evaluate((needle, patientName) => {
        const scope = patientName ? [...document.querySelectorAll('tbody tr')].find(item => item.innerText.includes(patientName)) : document;
        const action = scope && [...scope.querySelectorAll('button,a')].find(item => item.textContent.trim() === needle && !item.matches(':disabled'));
        if (!action) return false;
        action.click();
        return true;
    }, label, row), label);
    const value = name => evaluate(field => document.querySelector('[name="' + field + '"]')?.value, name);
    const fill = (name, next) => evaluate((field, input) => {
        const element = document.querySelector('[name="' + field + '"]');
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, input);
        element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    }, name, next);

    await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false });
    await enter(desk, '/recepcao/pacientes/novo');
    await until(() => evaluate(() => !!document.querySelector('input[name=fullName]')), 'abrir cadastro na Recepção');
    await fill('fullName', name);
    await fill('birthDate', '29/02/2000');
    await evaluate(() => document.querySelector('.reception-form input[type=checkbox]').click());
    await fill('documentAbsenceReason', 'nao_possui');
    await click('Salvar cadastro');
    await text('Paciente cadastrado.');
    await click('Registrar chegada');
    await evaluate(() => document.querySelector('[name=identidadeConferida]').click());
    await click('Confirmar chegada');
    await text('Aguardando triagem');
    const attendancePath = await evaluate(() => location.pathname);
    assert.match(attendancePath, /^\/recepcao\/atendimentos\//);

    await enter(nurse, '/enfermagem/fila');
    await click('Iniciar triagem', name);
    await until(() => evaluate(() => !!document.querySelector('input[name=chiefComplaint]:enabled')), 'abrir triagem do fluxo médico');
    const triagePath = await evaluate(() => location.pathname);
    await fill('chiefComplaint', 'Queixa sintética para a consulta');
    await fill('heightM', '1,73');
    await fill('riskClassification', 'verde');
    await fill('destination', 'sala_espera');
    await click('Salvar rascunho');
    await text('Rascunho salvo.');
    await click('Finalizar triagem');
    await click('Confirmar finalização');
    await text('Triagem finalizada e atendimento encaminhado para consulta.');

    await enter(doctor, '/medico/fila');
    await text('Risco declarado pela Enfermagem');
    const rowText = () => evaluate(name => [...document.querySelectorAll('tbody tr')]
        .find(row => row.innerText.includes(name))?.innerText, name);
    assert.match(await rowText(), /Verde — Pouco urgente/);
    assert.doesNotMatch(await rowText(), /Queixa sintética/);
    await click('Iniciar consulta', name);
    await until(() => evaluate(() => !!document.querySelector('textarea[name=reason]:enabled')), 'abrir a ficha médica');
    await text('Queixa sintética para a consulta');
    await text('1,73 m');
    assert.equal(await value('heightM'), undefined);
    assert.equal(await value('reason'), '');
    const medicalPath = await evaluate(() => location.pathname);
    const apiPath = '/api/consultations/' + medicalPath.split('/').at(-1);

    await fill('reason', 'Anamnese médica sintética');
    await fill('followUpDate', '29022028');
    await text('Alterações não salvas.');
    await click('Salvar rascunho');
    await text('Rascunho salvo.');
    await send('Page.reload');
    await until(async () => await value('followUpDate') === '29/02/2028', 'retomar a data persistida');
    assert.equal(await value('reason'), 'Anamnese médica sintética');
    await fill('reason', 'Edição local sintética');

    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    await send('Target.activateTarget', { targetId });
    await until(() => evaluate(() => document.hidden), 'ocultar a ficha médica');
    await until(() => evaluate(() => !!document.querySelector('[hidden][inert] [name=reason]')), 'proteger o rascunho durante revalidação');
    const changed = await fetch(origin + apiPath, { method: 'PATCH', headers: anotherSession, body: JSON.stringify({
        version: 1, reason: 'Valor salvo em outra sessão', instructions: 'Orientação persistida em outra sessão'
    }) });
    assert.equal(changed.status, 200);
    const checksBefore = paths.filter(path => path === '/api/auth/session').length;
    await send('Target.activateTarget', { targetId: target.id });
    await send('Target.closeTarget', { targetId });
    await text('A ficha mudou em outra sessão');
    await text('Valor salvo em outra sessão');
    assert.equal(await value('reason'), 'Edição local sintética');
    assert.ok(paths.filter(path => path === '/api/auth/session').length > checksBefore);
    assert.deepEqual(await evaluate(async () => [localStorage.length, sessionStorage.length, (await indexedDB.databases()).length]), [0, 0, 0]);
    await click('Manter minhas edições para revisar e salvar');
    assert.equal(await value('instructions'), 'Orientação persistida em outra sessão');
    await click('Salvar rascunho');
    await text('Rascunho salvo.');

    const resumedDoctor = await login('medico');
    await enter(resumedDoctor, '/medico/fila');
    await click('Continuar consulta', name);
    await until(async () => await value('reason') === 'Edição local sintética', 'retomar após novo login');
    const canFinish = () => evaluate(() => [...document.querySelectorAll('button')]
        .some(button => button.textContent.trim() === 'Finalizar atendimento' && !button.disabled));
    assert.equal(await canFinish(), false);
    const fitsViewport = () => evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    assert.ok(await fitsViewport(), 'a ficha cabe na largura de desktop');
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await until(() => evaluate(() => window.innerWidth === 390), 'ajustar visualização móvel');
    assert.ok(await fitsViewport(), 'a ficha cabe na largura móvel');
    await fill('management', 'Conduta sintética final');
    await fill('requestedExams', 'Solicitação sintética para histórico');
    await fill('certificateFrom', '01/03/2028');
    await fill('certificateTo', '02/03/2028');
    assert.equal(await canFinish(), false);
    await click('Salvar rascunho');
    await text('Rascunho salvo.');
    await enter(desk, attendancePath);
    await text('Em consulta');
    assert.equal(await evaluate(() => document.body.innerText.includes('Edição local sintética')), false);
    await enter(resumedDoctor, medicalPath);
    await click('Finalizar atendimento');
    await click('Cancelar confirmação');
    await click('Finalizar atendimento');
    await click('Confirmar finalização');
    await text('Atendimento finalizado.');
    assert.equal(await value('reason'), undefined);
    await text('Atestado demonstrativo · Sem validade jurídica');
    await text('Solicitação sintética para histórico');
    await text('01/03/2028');
    await text('29/02/2028');
    assert.ok(await fitsViewport(), 'a ficha concluída cabe na largura móvel');
    await click('Histórico de atendimentos');
    await text('Consultas concluídas por você.');
    await fill('q', name);
    await click('Aplicar filtros');
    await click('Consultar ficha', name);
    await text('Ficha concluída · Somente leitura');
    await text('1,73 m');
    assert.equal(await value('reason'), undefined);
    assert.deepEqual(await evaluate(async () => [localStorage.length, sessionStorage.length, (await indexedDB.databases()).length]), [0, 0, 0]);

    await enter(resumedDoctor, '/medico');
    await text('Consultas concluídas hoje');
    await text(name);
    await enter(resumedDoctor, '/medico/fila');
    await text('Risco declarado pela Enfermagem');
    assert.equal(await rowText(), undefined);
    assert.ok(await fitsViewport(), 'a fila cabe na largura móvel');
    await enter(desk, attendancePath);
    await text('Finalizado');
    assert.equal(await evaluate(() => document.body.innerText.includes('Solicitação sintética para histórico')), false);
    await enter(nurse, '/enfermagem/registros');
    await text(name);
    const triageId = triagePath.split('/').at(-1);
    await send('Page.navigate', { url: origin + '/enfermagem/registros/' + triageId });
    await text('Queixa sintética para a consulta');
    await text('Concluída');
    assert.ok(!paths.includes('/api/auth/session/activity'));
}

test('detalhes da Recepção refletem a triagem de outra sessão na volta à aba', async t => {
    const executable = process.env.RITA_CHROME_PATH;
    assert.ok(executable, 'Informe RITA_CHROME_PATH para executar este teste de navegador.');
    const dist = resolve(process.env.RITA_BROWSER_DIST ?? join(__dirname, '../../../frontend/dist'));
    await access(join(dist, 'index.html'));
    await withMigrationDatabase('test', async ({ sequelize: db, target }) => {
        assert.equal(target.database, 'rita_test');
        const schema = 'rita_browser_' + randomUUID().replaceAll('-', '');
        await db.query('CREATE SCHEMA ' + schema);
        try {
            await db.query('GRANT USAGE ON SCHEMA ' + schema + ' TO rita_test_app');
            const context = db.getQueryInterface();
            const migrations = join(__dirname, '../../migrations');
            for (const file of (await readdir(migrations)).filter(name => name.endsWith('.js')).sort()) {
                await require(join(migrations, file)).up({ context }, schema);
            }
            await withApplicationDatabase('test', async ({ sequelize }) => {
                const User = defineUser(sequelize).schema(schema);
                const Patient = definePatient(sequelize).schema(schema);
                const Attendance = defineAttendance(sequelize, Patient);
                const Triage = defineTriage(sequelize, Attendance, User);
                const Consultation = defineConsultation(sequelize, Attendance, User);
                const password = 'Conta sintética ' + randomUUID();
                const passwordHash = await hashPassword(password);
                for (const role of ['recepcao', 'enfermagem', 'admin', 'medico']) {
                    await User.create({ username: role, email: role + '@example.invalid', full_name: 'Pessoa ' + role,
                        role, is_active: true, password_hash: passwordHash });
                }

                let app;
                let nextRead;
                const releases = new Set();
                function interceptRead(path, response) {
                    let started = false;
                    const completed = Promise.withResolvers();
                    nextRead = { path, response, onStart: () => { started = true; }, completed };
                    releases.add(completed.resolve);
                    return {
                        started: () => started,
                        async release() {
                            completed.resolve();
                            releases.delete(completed.resolve);
                            await delay(100);
                        }
                    };
                }
                interceptRead.cleanup = () => { for (const release of releases) release(); };
                const server = createServer(async (req, res) => {
                    if (req.method === 'GET' && nextRead?.path === req.url) {
                        const { response, onStart, completed } = nextRead;
                        nextRead = undefined;
                        onStart();
                        await completed.promise;
                        if (response) {
                            res.writeHead(response.status ?? 200, { 'Content-Type': 'application/json' });
                            res.end(JSON.stringify(response.body ?? {}));
                            return;
                        }
                    }
                    if (req.url.startsWith('/api/')) return app(req, res);
                    const url = new URL(req.url, 'http://127.0.0.1').pathname;
                    const file = url.startsWith('/assets/') ? join(dist, 'assets', basename(url)) : join(dist, 'index.html');
                    const mime = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8' };
                    res.setHeader('Content-Type', mime[extname(file)] ?? 'application/octet-stream');
                    createReadStream(file).on('error', () => res.writeHead(404).end()).pipe(res);
                });
                server.listen(0, '127.0.0.1');
                await once(server, 'listening');
                try {
                    const origin = 'http://127.0.0.1:' + server.address().port;
                    const config = readAuthConfig({ AUTH_ORIGIN: origin }, server.address().port);
                    const sessions = createSessions(sequelize, config, { schema });
                    const auth = { config, getAuthContext: async () => ({ User, Patient, Attendance, Triage, Consultation, sessions }) };
                    app = createApp(createAuthRouter(auth), null, createPatientsRouter(auth),
                        createAttendancesRouter(auth), createTriagesRouter(auth), createConsultationsRouter(auth), {
                            suppliers: createInventoryRouter(auth, 'suppliers'),
                            stockItems: createInventoryRouter(auth, 'stockItems'),
                            stock: createStockRouter(auth)
                        });
                    async function login(username) {
                        const headers = { Origin: origin, 'Content-Type': 'application/json' };
                        const res = await fetch(origin + '/api/auth/login', { method: 'POST', headers,
                            body: JSON.stringify({ identifier: username, password }) });
                        assert.equal(res.status, 200);
                        return { ...headers, Cookie: res.headers.get('Set-Cookie').split(';')[0],
                            'X-CSRF-Token': (await res.json()).csrfToken };
                    }
                    const desk = await login('recepcao');
                    const nurse = await login('enfermagem');
                    await withChrome(executable, browser => verifyPage(browser, origin, { desk, nurse, interceptRead }));
                    await t.test('ficha preserva rascunho, detecta conflito, retoma o salvo e finaliza para consulta', async () => {
                        const activeDesk = await login('recepcao');
                        const parallelNurse = await login('enfermagem');
                        await withChrome(executable, browser => verifyClinical(browser, origin, {
                            desk: activeDesk, nurse, parallelNurse, interceptRead
                        }));
                    });
                    await t.test('conclusões em outra sessão atualizam painel e histórico, com ficha em leitura', async () => {
                        const activeDesk = await login('recepcao');
                        const parallelNurse = await login('enfermagem');
                        await withChrome(executable, browser => verifyNursingHistory(browser, origin, { desk: activeDesk, nurse, parallelNurse }));
                    });
                    await t.test('cadastro, triagem, consulta, revalidação, finalização e históricos em desktop e móvel', async () => {
                        const activeDesk = await login('recepcao');
                        const activeNurse = await login('enfermagem');
                        const doctor = await login('medico');
                        const anotherSession = await login('medico');
                        await withChrome(executable, browser => verifyMedical(browser, origin,
                            { desk: activeDesk, nurse: activeNurse, doctor, anotherSession, login }));
                    });
                    await t.test('filtros de datas usam formato brasileiro, validam e limpam no Chrome', async () => {
                        const admin = await login('admin');
                        await withChrome(executable, async ({ send, evaluate }) => {
                            await send('Network.setCookie', { name: 'rita_session', value: admin.Cookie.split('=')[1],
                                url: origin, httpOnly: true, sameSite: 'Strict' });
                            await send('Page.navigate', { url: origin + '/admin/relatorios' });
                            await until(() => evaluate(() => {
                                const movement = document.querySelector('input[name=tipoRelatorio][value=movimentacoes]');
                                if (!movement) return false;
                                movement.click();
                                return movement.checked;
                            }), 'selecionar o relatório de movimentações');
                            await until(() => evaluate(() => !!document.querySelector('input[name=dataInicial]')), 'abrir os filtros');
                            const edit = value => evaluate(entered => {
                                const input = document.querySelector('input[name=dataInicial]');
                                input.focus();
                                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, entered);
                                input.dispatchEvent(new Event('input', { bubbles: true }));
                                input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
                                return [input.type, input.value, input.validationMessage];
                            }, value);
                            assert.deepEqual(await edit('29022024'), ['text', '29/02/2024', '']);
                            assert.match((await edit('29022025'))[2], /DD\/MM\/AAAA/);
                            await evaluate(() => { document.querySelector('form.admin-report-form').reset(); });
                            assert.deepEqual(await evaluate(() => {
                                const input = document.querySelector('input[name=dataInicial]');
                                return [input.value, input.validationMessage];
                            }), ['', '']);
                        });
                    });
                    for (const mobile of [false, true]) {
                        await t.test('fornecedores e estoque com API real no Chrome ' + (mobile ? 'móvel' : 'desktop'), async () => {
                            await withChrome(executable, browser => verifyInventory(browser, origin, { login, until, mobile, interceptRead }));
                        });
                    }
                    for (const mobile of [false, true]) {
                        await t.test('cadastro, entrada, transferência, saída, saldos e histórico no Chrome ' + (mobile ? 'móvel' : 'desktop'), async () => {
                            await withChrome(executable, browser => verifyStock(browser, origin, { login, until, mobile, interceptRead }));
                        });
                    }
                    await t.test('visão geral e relatórios refletem movimentos e revalidação no Chrome', async () => {
                        await withChrome(executable, browser => verifyStockReports(browser, origin, { login, until, interceptRead }));
                    });
                } finally {
                    interceptRead.cleanup();
                    await new Promise((done, failed) => server.close(error => error ? failed(error) : done()));
                }
            });
        } finally {
            await db.query('DROP SCHEMA ' + schema + ' CASCADE');
        }
    });
});
