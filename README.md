# Sistema Rita

O Rita é um sistema acadêmico e demonstrativo de gestão de policlínicas. Os fluxos concluídos cobrem autenticação, usuários, pacientes, chegada, triagem, atendimento médico e históricos, fornecedores, estoque, movimentações, indicadores e relatórios. Use dados sintéticos.

A aplicação atual usa Node.js, Express, Sequelize, PostgreSQL, React e Vite. A pasta `backend/` preserva a implementação inicial em Django. Ela não participa da execução, da instalação nem dos testes da aplicação atual.

## Pré-requisitos

| Recurso | Versão verificada |
| --- | --- |
| Node.js | 26.13.1 |
| npm | 11.20.0 |
| PostgreSQL | 18.3 |
| Google Chrome | 158.0.8127.108, para os testes de navegador |

As verificações foram feitas no Windows com Express 5.3.0, Sequelize 6.37.8, driver `pg` 8.23.1, React 19.3.1 e Vite 8.3.8. Use `npm.cmd` em PowerShell quando a política de execução bloquear `npm.ps1`. Em outros shells, use `npm`. O PostgreSQL precisa estar acessível às contas técnicas e o npm precisa de acesso ao registro ou de um cache com todos os pacotes dos lockfiles.

## Arquivos necessários

| Caminho | Conteúdo |
| --- | --- |
| `backend-node/src/` | API, configuração de sessão e banco, permissões, serviços e comandos de administração |
| `backend-node/migrations/` | Doze migrations oficiais, executadas pelo Umzug |
| `backend-node/tests/` | Testes unitários, integrações PostgreSQL, fixtures sintéticas e cenários Chrome |
| `frontend/src/`, `frontend/public/`, `frontend/index.html` | Interface React e recursos públicos |
| `frontend/vite.config.js`, `frontend/eslint.config.js`, `frontend/tests/` | Configurações de desenvolvimento e testes do frontend |
| `package.json` e `package-lock.json` em `backend-node/` e `frontend/` | Dependências, versões resolvidas e comandos |
| `backend-node/.env*.example` | Modelos públicos de configuração para aplicação e migrações |

Os arquivos necessários à reprodução estão no repositório. Cada instalação fornece um PostgreSQL próprio, senhas novas para as contas técnicas, quatro arquivos de ambiente locais conforme os ambientes usados e as senhas das contas sintéticas criadas para a demonstração. Os arquivos de ambiente privados, os bancos existentes e as dependências instaladas são locais a cada máquina.

## 1. Instalar as dependências

Execute a partir da raiz de uma cópia do repositório. O `npm ci` usa o lockfile e substitui o `node_modules` da pasta em que for executado. Para verificar uma instalação já em uso, faça a instalação numa cópia nova do conteúdo versionado.

```powershell
Set-Location backend-node
npm.cmd ci
Set-Location ../frontend
npm.cmd ci
Set-Location ..
```

## 2. Preparar o PostgreSQL e o ambiente

Prepare `rita_dev` para a execução local ou `rita_test` para testes e demonstrações isoladas. Use as instruções SQL do backend em uma instância nova ou expressamente destinada à instalação. O migrator é dono do banco e cria os objetos. A conta de aplicação tem `CONNECT`, `USAGE` no esquema e privilégios de objeto atribuídos pelas migrations. Use senhas distintas e papéis de login sem privilégios administrativos. [Preparação do PostgreSQL e dos papéis](backend-node/README.md#preparar-postgresql-18-em-outra-máquina)

Copie apenas os modelos dos ambientes de que precisa. Crie os arquivos privados somente quando estiverem ausentes.

| Modelo público em `backend-node/` | Arquivo local | Banco e papel |
| --- | --- | --- |
| `.env.example` | `.env` | `rita_dev`, `rita_dev_app` |
| `.env.migrations.example` | `.env.migrations` | `rita_dev`, `rita_dev_migrator` |
| `.env.test.example` | `.env.test` | `rita_test`, `rita_test_app` |
| `.env.migrations.test.example` | `.env.migrations.test` | `rita_test`, `rita_test_migrator` |

```powershell
Set-Location backend-node
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
if (-not (Test-Path .env.migrations)) { Copy-Item .env.migrations.example .env.migrations }
if (-not (Test-Path .env.test)) { Copy-Item .env.test.example .env.test }
if (-not (Test-Path .env.migrations.test)) { Copy-Item .env.migrations.test.example .env.migrations.test }
```

Defina `DB_HOST` e `DB_PORT` da sua instância e preencha `DB_PASSWORD` com a senha do papel correspondente. Preserve os pares de banco e papel indicados. Para valores com espaços nas extremidades ou `#`, use aspas no arquivo. Na configuração da API carregada no processo, defina `AUTH_ORIGIN=http://127.0.0.1:5173` para usar o frontend local e mantenha `PORT=3000` para o proxy padrão do Vite.

`SESSION_IDLE_MINUTES` aceita de 15 a 60 minutos inteiros e tem padrão 30. A sessão tem duração absoluta de 12 horas e aviso cinco minutos antes do prazo efetivo. A configuração é aplicada pelo ambiente da API. [Política de autenticação e sessão](backend-node/README.md#autenticação-e-sessões)

## 3. Aplicar as migrations e criar a conta inicial

Em `backend-node/`, use o grupo correspondente ao destino. Confira a lista antes de aplicar. Uma instalação vazia apresenta 12 pendências, e o estado esperado depois da aplicação é 12 aplicadas e zero pendências.

| Operação | Desenvolvimento | Teste isolado |
| --- | --- | --- |
| Consultar migrations | `npm.cmd run migrations:status` | `npm.cmd run migrations:test:status` |
| Aplicar migrations | `npm.cmd run migrations:up` | `npm.cmd run migrations:test:up` |
| Criar primeiro administrador | `npm.cmd run users:bootstrap-admin -- development` | `npm.cmd run users:bootstrap-admin -- test` |
| Ativar profissional | `npm.cmd run users:activate -- development` | `npm.cmd run users:activate -- test` |

Os comandos de contas exigem terminal interativo com leitura oculta de senha. Entre com o administrador, abra **Usuários**, cadastre o profissional no perfil de Recepção, Enfermagem ou Medicina e execute o comando de ativação do mesmo ambiente. A conta permanece pendente até a ativação. O processo de instalação não cria pacientes, fornecedores, itens ou movimentos de exemplo. [Provisionamento e ativação](backend-node/README.md#provisionar-o-primeiro-administrador) · [Perfis e permissões](backend-node/README.md#autorização-por-perfil)

## 4. Rodar a aplicação

Abra dois terminais. Para desenvolvimento, execute `npm.cmd start` em `backend-node/`. A API lê `.env` e escuta em `127.0.0.1:3000`. Em `frontend/`, execute `npm.cmd run dev` e abra `http://127.0.0.1:5173`. O Vite encaminha `/api` à API na porta 3000. Abra o endereço exato configurado em `AUTH_ORIGIN`, pois `localhost` e `127.0.0.1` são origens diferentes. O endereço `http://127.0.0.1:3000/api/health` verifica o listener. A autenticação também verifica o banco.

Para uma demonstração em `rita_test`, após aplicar as migrations de teste e provisionar a conta, inicie a API explicitamente nesse ambiente. Ajuste as seguintes variáveis no terminal que vai iniciar a API e mantenha o frontend na origem correspondente.

```powershell
Set-Location backend-node
$env:NODE_ENV = 'test'
$env:PORT = '3000'
$env:AUTH_ORIGIN = 'http://127.0.0.1:5173'
node --env-file=.env.test src/server.js
```

Esses exemplos usam as portas padrão. Se estiverem ocupadas, escolha portas livres e mantenha o destino do proxy do Vite, a porta da API e a origem do navegador coerentes na cópia usada para a execução. Para hospedagem futura, sirva o frontend e `/api` pela mesma origem HTTPS e configure o retorno de `index.html` nas rotas da aplicação React. [Detalhes do frontend](frontend/README.md)

## 5. Rodar as verificações

Use `rita_test` dedicado e contas sintéticas. Os testes PostgreSQL validam a identidade do banco e dos papéis e criam esquemas descartáveis. Os três comandos de backend somam 194 testes. Os comandos de frontend verificam 46 testes e geram `dist/`. O executor Chrome cobre dez cenários.

| Diretório | Comandos |
| --- | --- |
| `backend-node/` | `npm.cmd test`, `npm.cmd run test:integration`, `npm.cmd run test:migrations` |
| `frontend/` | `node --test`, `npm.cmd run lint`, `npm.cmd run build` |
| Ambos | `npm.cmd audit --include=dev` e `npm.cmd audit --omit=dev` |

Depois do build do frontend, a partir de `backend-node/`, informe o executável do Chrome instalado. A suíte cria sua própria porta HTTP e serve o build com a API de teste.

```powershell
$env:RITA_CHROME_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
node --test --test-isolation=none tests/integration/attendance-resume.browser.js
```

### Diagnóstico rápido no Windows

| Sintoma | Verificação |
| --- | --- |
| `npm.ps1` bloqueado | Use `npm.cmd` no PowerShell. |
| `ENOTCACHED` em instalação nova | Confira se o npm está em modo offline e se a instalação tem acesso autorizado ao registro. Use um cache completo ou habilite a rede para a sua cópia. |
| `EADDRINUSE` ou porta ocupada | Confira as portas da execução escolhida e os destinos do proxy e de `AUTH_ORIGIN`. Preserve os processos já em uso. |
| Erro ao validar identidade do banco | Confira banco e papel do ambiente. Verifique também se variáveis `DB_*` ou `PG*` herdadas divergem dos arquivos locais. Use um terminal com a configuração da instalação em questão. |
| Login recusa a origem | Abra o endereço exato de `AUTH_ORIGIN`, inclusive protocolo e porta. Confira se o frontend está usando o proxy previsto. |
| CLI exige terminal interativo | Execute em terminal real com suporte à entrada oculta. O CLI recusa redirecionamento de senha. |
| `EPERM` ao iniciar subprocessos no test runner | Use `node --test --test-isolation=none`. Para integração, passe os arquivos `tests/integration/*.integration.js` explicitamente, enumerando-os com `Get-ChildItem` no PowerShell. O Chrome também precisa de permissão para abrir um perfil descartável. |

## Limitações acadêmicas

O Rita é demonstrativo. A aplicação carece de validação para atendimento assistencial real. A classificação de risco é registro acadêmico e não executa nem homologa o protocolo Manchester. A validação do CID-10 é sintática. Os atestados são demonstrativos e não geram documentos com validade jurídica. Fluxo operacional de emergência, transferência formal de responsabilidade e aditamentos clínicos ficam fora da entrega.

Estornos, exportação de relatórios e projeções históricas de saldo ficam como melhorias futuras. O ambiente define o prazo da sessão. Os testes cobrem os casos documentados em Windows, PostgreSQL local e Chrome headless. A verificação não equivale a auditoria de segurança ou certificação. O advisory moderado de `uuid@8.3.2` permanece vinculado à dependência transitiva do Sequelize. [Limites assistenciais e advisory](backend-node/README.md#segurança-e-escopo-atual) · [Limites da Administração](backend-node/README.md#entrega-73--visão-geral-administrativa-e-relatórios)

## Verificação da consolidação

Em 10/12/2026, uma cópia extraída do conteúdo versionado recebeu as duas instalações com `npm ci`. Um cluster PostgreSQL separado, com credenciais novas e porta livre de loopback, recebeu o banco `rita_test` e as 12 migrations oficiais. O fluxo do CLI, exercitado com entrada de terminal simulada, criou o primeiro administrador sintético. A entrada oficial da API e o frontend compilado servido pelo Vite responderam em portas livres. O mesmo acesso verificou login, sessão, indicadores iniciais vazios e logout.

Passaram os 250 testes, com 194 de backend, 46 de frontend e dez cenários no Chrome. Também passaram lint, build, sintaxe JavaScript e verificação de diff. A inspeção encontrou somente os objetos oficiais e a conta sintética esperada no banco independente, sem esquemas residuais de teste. A cópia e o banco ficaram preservados com os serviços encerrados.

A auditoria online, completa e de produção, retornou zero ocorrências no frontend. No backend, as duas listagens retornaram duas ocorrências moderadas do mesmo advisory, uma em `uuid` e outra no Sequelize por dependência transitiva. A consolidação preserva as versões dos lockfiles. [GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq)
