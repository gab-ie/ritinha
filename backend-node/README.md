# Backend do Sistema Rita

Este diretório contém a fundação da API HTTP do Sistema Rita. Ele reúne a configuração do processo, a aplicação Express, os middlewares básicos de segurança e tratamento de erros e os testes automatizados.

## Ambiente

Use Node.js **26.13.1** e npm **11.20.0**, versões de referência para esta fundação. O código usa JavaScript com CommonJS. O lockfile resolve Express **5.3.0**, Helmet **8.3.0** e Supertest **7.3.2**. Os testes usam também os módulos nativos `node:test` e `node:assert/strict`.

A partir da raiz do repositório, instale as versões fixadas no lockfile com o comando a seguir. É necessário acesso ao registro npm ou a um cache com os pacotes.

```sh
cd backend-node
npm ci
```

## Configuração e execução local

Dentro de `backend-node/`, copie `.env.example` para `.env` se o arquivo local ainda não existir. No PowerShell, use `Copy-Item .env.example .env`. Em um shell POSIX, use `cp .env.example .env`.

`PORT` aceita somente dígitos decimais e deve representar um inteiro entre `1` e `65535`. Quando a variável está ausente, a porta é `3000`. O servidor escuta somente em `127.0.0.1`. O Node.js carrega `.env` nativamente se o arquivo existir. Mantenha o arquivo local fora do Git.

| Comando | Finalidade |
| --- | --- |
| `npm start` | Inicia a API HTTP local. |
| `npm run dev` | Inicia a API e reinicia o processo quando o Node.js detecta alterações nos arquivos observados. |
| `npm test` | Executa a suíte com `node --test` e o isolamento padrão do Node.js. |
| `npm audit` | Consulta vulnerabilidades conhecidas nas dependências. |

Os testes HTTP abrem portas temporárias em loopback. A suíte é independente do `.env` local e de um servidor iniciado manualmente.

Em sessões restritas do Codex, o runner padrão pode receber `spawn EPERM` ao criar subprocessos. Nesse ambiente, é possível executar a suíte no mesmo processo com `node --test --test-isolation=none`. Esse contorno é apenas para a sessão de validação. O script do projeto continua sendo `node --test`.

## Estrutura

| Caminho | Responsabilidade |
| --- | --- |
| `src/app.js` | Configura o Express, os middlewares e a rota de health check. |
| `src/server.js` | Inicia o listener HTTP e trata falhas de configuração e escuta. |
| `src/config/env.js` | Valida a porta e define o host de loopback. |
| `src/middlewares/errors.js` | Padroniza erros HTTP e delega falhas após o envio dos cabeçalhos. |
| `tests/http.test.js` | Verifica respostas HTTP, cabeçalhos de segurança e tratamento de falhas. |
| `tests/env.test.js` | Verifica os valores aceitos, rejeitados e padrão da configuração. |
| `.env.example` e `.env` | Modelo versionável e configuração local ignorada pelo Git. |
| `package.json` e `package-lock.json` | Scripts, declarações de dependências e versões resolvidas. |

## Health check

Com a porta padrão, faça uma requisição a `http://127.0.0.1:3000/api/health` usando `GET`. A aplicação retorna HTTP **200** com o JSON abaixo.

```json
{"status":"ok"}
```

O health check verifica apenas se a aplicação HTTP responde. Ele não verifica a disponibilidade do banco de dados.

## Respostas de erro

Antes do envio dos cabeçalhos, as falhas tratadas usam este formato JSON.

```json
{"error":{"code":"NOT_FOUND","message":"Recurso não encontrado."}}
```

| HTTP | Código | Situação |
| --- | --- | --- |
| 400 | `INVALID_JSON` | Corpo JSON inválido. |
| 404 | `NOT_FOUND` | Rota inexistente. |
| 413 | `PAYLOAD_TOO_LARGE` | Corpo JSON acima de 100 KiB. |
| 500 | `INTERNAL_ERROR` | Falha interna inesperada. |

Após o envio dos cabeçalhos, o middleware delega um erro com mensagem fixa e sem a stack da exceção original. O manipulador padrão do Express encerra a conexão sem escrever uma segunda resposta HTTP. [Guia de tratamento de erros do Express](https://expressjs.com/en/guide/error-handling/#the-default-error-handler)

## Segurança e escopo atual

- O Helmet aplica cabeçalhos de segurança, incluindo CSP, `X-Content-Type-Options` e `X-Frame-Options`. HSTS e a diretiva CSP `upgrade-insecure-requests` são habilitados em `NODE_ENV=production`. A execução local usa HTTP e a terminação TLS fica para a implantação.
- O Express omite `X-Powered-By` e limita o parser JSON a 100 KiB.
- As respostas de erro e os diagnósticos HTTP usam mensagens controladas. O middleware evita devolver ou registrar corpos de requisição e detalhes da exceção original.
- A API está na etapa de fundação. Persistência, integração com PostgreSQL, autenticação, sessões, CORS, rate limiting e rotas de negócio ainda não foram implementados.
