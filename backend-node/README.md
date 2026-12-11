# Backend do Sistema Rita

Para instalar e executar o sistema em outra máquina, comece pelo [guia principal do Rita](../README.md). Este documento detalha o PostgreSQL, as permissões, os contratos da API e o histórico das entregas.

Este diretório contém a fundação da API HTTP do Sistema Rita. Ele reúne a configuração do processo, a aplicação Express, os middlewares básicos de segurança e tratamento de erros e os testes automatizados.

## Ambiente

Use Node.js **26.13.1** e npm **11.20.0**, versões de referência para esta fundação. O código usa JavaScript com CommonJS. O lockfile resolve Express **5.3.0**, Helmet **8.3.0** e Supertest **7.3.2**. Os testes usam também os módulos nativos `node:test` e `node:assert/strict`.

A partir da raiz do repositório, instale as versões fixadas no lockfile com o comando a seguir. É necessário acesso ao registro npm ou a um cache com os pacotes.

```sh
cd backend-node
npm.cmd ci
```

## Configuração e execução local

Dentro de `backend-node/`, copie `.env.example` para `.env` se o arquivo local ainda não existir. No PowerShell, use `Copy-Item .env.example .env`. Em um shell POSIX, use `cp .env.example .env`.

`PORT` aceita somente dígitos decimais e deve representar um inteiro entre `1` e `65535`. Quando a variável está ausente, a porta é `3000`. O servidor escuta somente em `127.0.0.1`. O Node.js carrega `.env` nativamente se o arquivo existir. Mantenha o arquivo local fora do Git.

Para o PostgreSQL local, o modelo define `DB_HOST`, `DB_PORT`, `DB_NAME=rita_dev` e `DB_USER=rita_dev_app`. Informe em `DB_PASSWORD` a senha da conta técnica de aplicação. As cinco variáveis são obrigatórias quando a instância Sequelize é criada. Use aspas no arquivo de ambiente para preservar espaços nas extremidades ou um `#` na senha. A API HTTP pode ser iniciada e testada independentemente do banco.

| Comando | Finalidade |
| --- | --- |
| `npm start` | Inicia a API HTTP local. |
| `npm run dev` | Inicia a API e reinicia o processo quando o Node.js detecta alterações nos arquivos observados. |
| `npm test` | Testa configuração, HTTP, executor, modelo, senhas e leitura do terminal sem conexão com o PostgreSQL. |
| `npm run test:integration` | Executa os testes Sequelize somente contra o PostgreSQL de teste. |
| `npm audit` | Consulta vulnerabilidades conhecidas nas dependências. |

Os testes HTTP abrem portas temporárias em loopback. A suíte é independente do `.env` local e de um servidor iniciado manualmente.

Em sessões restritas do Codex, o runner padrão pode receber `spawn EPERM` ao criar subprocessos. Nesse ambiente, é possível executar a suíte no mesmo processo com `node --test --test-isolation=none`. Esse contorno é apenas para a sessão de validação. O script do projeto continua sendo `node --test`.

## Testes de integração PostgreSQL

Em `backend-node/.env.test`, configure as mesmas cinco variáveis `DB_*` para `DB_NAME=rita_test` e `DB_USER=rita_test_app`, com a senha da conta de aplicação de teste. A conexão recusa valores herdados divergentes em `DB_*` e nos equivalentes `PG*`, assim como opções herdadas do driver que alteram a sessão. Mantenha `.env.test` fora do Git.

Execute `npm run test:integration` a partir de `backend-node/`. O banco de teste deve estar acessível e a conta deve ter `CONNECT` no banco e `USAGE` no esquema `public`, sem `CREATE` no banco ou nesse esquema e sem atributos administrativos. A suíte autentica o Sequelize, verifica a identidade e os privilégios efetivos, exercita os endpoints de autenticação e encerra os pools. Falhas de configuração ou conexão fazem o comando falhar.

As suítes de provisionamento e autenticação usam também `.env.migrations.test` para criar e remover esquemas exclusivos por execução. A conta `rita_test_app` executa os fluxos com dados sintéticos nesses esquemas. A tabela oficial pode estar ausente ou já conter contas.

## Estrutura

| Caminho | Responsabilidade |
| --- | --- |
| `src/app.js` | Configura o Express, os middlewares e a rota de health check. |
| `src/server.js` | Inicia o listener HTTP e trata falhas de configuração e escuta. |
| `src/config/env.js` | Valida a porta e define o host de loopback. |
| `src/config/database.js` | Valida as variáveis de conexão PostgreSQL. |
| `src/database/sequelize.js` | Cria uma instância Sequelize com logging SQL desativado. |
| `src/database/migrate.js` | Executa os comandos de migrations como um processo separado do Express. |
| `src/database/migrations.js` | Valida o destino, configura o Umzug e protege o histórico. |
| `migrations/` | Recebe os arquivos oficiais de migrations em CommonJS. |
| `src/models/user.js` | Define o modelo Sequelize `User` e suas projeções públicas. |
| `src/middlewares/errors.js` | Padroniza erros HTTP e delega falhas após o envio dos cabeçalhos. |
| `tests/http.test.js` | Verifica respostas HTTP, cabeçalhos de segurança e tratamento de falhas. |
| `tests/env.test.js` | Verifica os valores aceitos, rejeitados e padrão da configuração. |
| `tests/database.test.js` | Testa a configuração do banco e a criação da instância sem conexão. |
| `tests/integration/postgresql.integration.js` | Verifica autenticação, leitura, identidade, privilégios e encerramento no PostgreSQL de teste. |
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

## Migrations

O Umzug **3.8.3** executa as migrations com Sequelize 6 e guarda os nomes aplicados em `public.rita_migration_history` via SequelizeStorage. Na primeira aplicação, o executor inicializa o histórico em uma transação e revoga o acesso de `PUBLIC` e da conta de aplicação. Também verifica o proprietário da tabela e os privilégios efetivos antes de usar o histórico. O Express tem um ponto de entrada próprio e carrega apenas o ambiente da aplicação. [Umzug 3.8.3](https://github.com/sequelize/umzug/tree/v3.8.3#sequelize-storage)

### Arquivos de credenciais

Configure `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` e `DB_PASSWORD` em cada arquivo, com a senha da conta correspondente. Os quatro arquivos são privados e ignorados pelo Git. O executor abre somente o arquivo do ambiente selecionado, rejeita variáveis herdadas divergentes e confere o banco, o usuário autenticado e o papel ativo antes de aplicar ou reverter.

| Arquivo em `backend-node/` | Banco | Conta | Uso |
| --- | --- | --- | --- |
| `.env` | `rita_dev` | `rita_dev_app` | Aplicação local. |
| `.env.test` | `rita_test` | `rita_test_app` | Testes da conta de aplicação. |
| `.env.migrations` | `rita_dev` | `rita_dev_migrator` | Comandos de migrations em desenvolvimento. |
| `.env.migrations.test` | `rita_test` | `rita_test_migrator` | Comandos e suíte de migrations em teste. |

### Comandos

Execute em `backend-node/` com as dependências de desenvolvimento instaladas.

| Comando | Efeito |
| --- | --- |
| `npm run migrations:status` | Lista as migrations aplicadas e pendentes em `rita_dev`, em modo somente leitura. |
| `npm run migrations:up` | Aplica as migrations oficiais pendentes em `rita_dev`. |
| `npm run migrations:test:status` | Lista as migrations aplicadas e pendentes em `rita_test`, em modo somente leitura. |
| `npm run migrations:test:up` | Aplica as migrations oficiais pendentes em `rita_test`. |
| `npm run migrations:test:down -- <arquivo.js>` | Reverte a última migration aplicada em teste, desde que o nome completo corresponda. |
| `npm run test:migrations` | Testa o executor e aplica e reverte a migration de usuários em esquema exclusivo de `rita_test`, com dados sintéticos e históricos próprios. |

Use nomes cronológicos em `migrations/`, como `AAAAMMDDHHMMSS-descricao.js`. Exporte `up` e `down` e use o `context` recebido como QueryInterface. Passe a transação do Sequelize a cada operação de estrutura quando o PostgreSQL permitir. Conceda à aplicação, na própria migration, somente os privilégios necessários sobre os objetos criados. A fixture de teste fica em `tests/fixtures/migrations/` e é carregada só pela suíte de migrations. [Contexto e ordem dos arquivos no Umzug](https://github.com/sequelize/umzug/tree/v3.8.3#modifying-the-parameters-passed-to-your-migration-methods)

Execute **um único processo de migrations por vez em cada banco**. Uma reversão pode excluir estruturas e causar perda de dados. Revise a função `down` antes de executá-la. O SequelizeStorage atualiza o histórico após o término da função de migration. Se houver uma falha nesse intervalo, confira o catálogo e o histórico antes de repetir o comando.

### Preparar PostgreSQL 18 em outra máquina

Para criar os bancos em uma instalação nova, abra o `psql` como administrador e execute o roteiro abaixo. O `\password` solicita a senha interativamente. Mantenha cada senha no arquivo privado da conta correspondente.

```sql
\set ON_ERROR_STOP on

CREATE ROLE rita_dev_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE ROLE rita_dev_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE ROLE rita_test_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE ROLE rita_test_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;

\password rita_dev_app
\password rita_dev_migrator
\password rita_test_app
\password rita_test_migrator

CREATE DATABASE rita_dev OWNER rita_dev_migrator;
CREATE DATABASE rita_test OWNER rita_test_migrator;

REVOKE ALL ON DATABASE rita_dev FROM PUBLIC;
REVOKE ALL ON DATABASE rita_test FROM PUBLIC;
GRANT CONNECT ON DATABASE rita_dev TO rita_dev_app;
GRANT CONNECT ON DATABASE rita_test TO rita_test_app;

\connect rita_dev
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO rita_dev_migrator;
GRANT USAGE ON SCHEMA public TO rita_dev_app;

\connect rita_test
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO rita_test_migrator;
GRANT USAGE ON SCHEMA public TO rita_test_app;
```

Mantenha os papéis independentes e reserve a criação de objetos ao migrator. Os privilégios sobre tabelas e sequências são concedidos por objeto, conforme a necessidade de cada migration. Em uma instalação existente, revise as permissões e os privilégios padrão antes de usar o executor. [Privilégios no PostgreSQL](https://www.postgresql.org/docs/18/ddl-priv.html)

## Usuários

A primeira migration de negócio cria `public.users`. O PostgreSQL gera o UUID com `gen_random_uuid()`. O nome completo é obrigatório e deve conter ao menos um caractere que não seja espaço em branco. Os dois timestamps usam `TIMESTAMPTZ` e recebem a hora da transação na criação. O Sequelize mantém `updated_at` nas atualizações pelo modelo. Em um `UPDATE` direto, cabe ao chamador atualizar essa coluna.

Um gatilho converte e-mail e username para minúsculas e remove espaços em branco das extremidades antes de verificar a unicidade. O e-mail admite até 254 caracteres e exige uma parte de cada lado de um único `@`. O username admite até 64 caracteres, deve ter conteúdo quando informado e reserva `@` para e-mails. Várias contas podem ter username `NULL`. Ambos os identificadores continuam reservados enquanto constarem de uma conta, inclusive inativa. A política de alteração e reutilização fica para o gerenciamento de usuários.

Cada conta exige um único `role`, sem padrão. O `CHECK` aceita `recepcao`, `enfermagem`, `medico` e `admin`. Contas começam inativas. A ativação exige `password_hash` e todo hash informado deve conter algum caractere além de espaço em branco. A conta de aplicação de cada ambiente recebe somente `SELECT`, `INSERT` e `UPDATE` na tabela. O histórico de migrations é privativo do migrator.

`defineUser(sequelize)` recebe a instância de conexão. As consultas padrão e o escopo `public` selecionam uma lista explícita de campos. Para entregar um usuário ao consumidor, use `user.toPublic()` ou a serialização JSON da instância. Ambas aplicam essa lista mesmo logo após `User.create()`, quando o hash ainda pode estar em memória. `dataValues`, `get({ plain: true })` e consultas sem escopo podem conter dados internos.

### Política de senhas

O serviço em `src/services/passwords.js` aceita de **15 a 128 pontos de código Unicode**, inclusive espaços nas extremidades. Preserva o texto exato e dispensa regras de composição. Um emoji pode ocupar mais de uma unidade UTF-16 e um caractere visual pode conter vários pontos de código. O serviço rejeita entradas fora dos limites e sequências Unicode inválidas.

O backend usa `argon2@0.45.2` em CommonJS. Cada geração usa Argon2id versão 19, 19.456 KiB de memória, duas iterações, paralelismo 1 e um salt aleatório de 16 bytes gerado pela biblioteca. O banco recebe a representação PHC com os parâmetros, salt e hash. A verificação retorna um booleano e aceita o perfil emitido nesta etapa. Uma futura mudança de parâmetros deve conservar a verificação dos hashes já emitidos. [Recomendação da OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#argon2id) · [Biblioteca node-argon2](https://github.com/ranisalt/node-argon2)

### Provisionar o primeiro administrador

O comando local cria uma única conta administrativa ativa para iniciar a instalação. O cadastro de profissionais é feito pelo administrador, com ativação assistida no terminal.

1. Aplique previamente as migrations oficiais no ambiente escolhido usando o executor da seção **Migrations**. O comando de usuários exige a tabela com o esquema atual.
2. Em um terminal local privativo, entre em `backend-node/`. Para a instalação de desenvolvimento, execute `npm.cmd run users:bootstrap-admin -- development` no PowerShell. O destino `test` seleciona explicitamente o banco de teste. O único argumento é o ambiente.
3. Confira o banco e a conta exibidos. O comando usa `.env` para `rita_dev_app` ou `.env.test` para `rita_test_app` e valida o banco, o usuário autenticado e o papel ativo. Informe nome completo, e-mail e, opcionalmente, username.
4. Digite a senha e a confirmação nos dois prompts ocultos. Use um terminal com entrada e saída interativas e suporte à desativação do eco. O comando recusa redirecionamentos. A senha do administrador é informada apenas nos prompts. A confirmação de criação aparece após o commit no PostgreSQL.

O comando verifica se já há administrador antes de pedir os dados. Após calcular o hash, repete a verificação em uma transação `READ COMMITTED` com bloqueio `SHARE ROW EXCLUSIVE` em `users`. Outras escritas aguardam até o fim dessa transação curta. Uma conta administrativa ativa ou inativa encerra o provisionamento. Uma colisão de identificador também interrompe a criação e preserva a conta existente. O comando encerra o pool e restaura o terminal ao sair.

### Decisões para as próximas etapas

- Cada instalação atende uma única unidade de saúde. Multi-tenancy, gestão de múltiplas unidades e vínculos entre usuários e unidades ficam fora do escopo.
- O registro profissional tem finalidade cadastral, de identificação e de rastreabilidade assistencial. Verificação de habilitação, diplomas e regularidade junto aos conselhos, assim como gestão de recursos humanos, ficam fora do escopo do Rita.
- As contas de profissionais começam aguardando ativação. A ativação assistida usa um comando local com digitação sem eco e auditoria. Um código individual de ativação permanece como opção futura.

## Autenticação e sessões

O servidor usa a conta técnica de aplicação. Para autenticar, aplique as migrations oficiais de usuários e sessões com o Umzug e use uma conta ativa com hash Argon2id. Em desenvolvimento, execute `npm run migrations:status`, confira o destino e aplique as pendências com `npm run migrations:up`. Confira novamente o status antes de iniciar o servidor. Uma instalação sem administrador pode usar o comando de provisionamento documentado acima. A rota de saúde continua independente do banco. A instalação usa uma política uniforme para recepção, enfermagem, medicina e administração.

- `SESSION_IDLE_MINUTES` define o tempo de inatividade da instalação. O padrão é **30 minutos** e a faixa aceita é **15 a 60 minutos inteiros**. Configuração inválida impede a inicialização. Para mudar o valor, ajuste o ambiente e reinicie o servidor. Sessões já emitidas mantêm seu prazo anterior até renovação explícita ou expiração.
- A duração absoluta é **12 horas** a partir do login. O servidor encerra o acesso ao atingir o primeiro prazo, por inatividade ou por duração absoluta. A prorrogação só vale para sessão ainda ativa e respeita o limite de 12 horas. Após qualquer expiração, o usuário precisa autenticar-se de novo.
- `AUTH_ORIGIN` é a origem pública exata, sem barra final. O padrão local é `http://127.0.0.1:<PORT>`. HTTP é aceito apenas para loopback fora de `NODE_ENV=production`. Em produção, configure uma origem HTTPS e faça a terminação TLS no proxy que encaminha para o backend em loopback. Sirva o futuro frontend e a API pela mesma origem pública.
- O navegador recebe o cookie de sessão `rita_session`, com `HttpOnly`, `SameSite=Strict` e `Path=/`, sem `Domain`, `Expires` ou `Max-Age` na emissão. Em HTTPS, o nome é `__Host-rita_session` e o cookie tem `Secure`. O identificador opaco tem 256 bits aleatórios e o PostgreSQL guarda somente seu digest SHA-256. Não é necessária uma chave de assinatura para validar esse cookie. Cada login emite um novo identificador e revoga o anterior apresentado. A atividade preserva o identificador. As operações POST exigem `Origin` exata e o login exige JSON. Renovação e logout também exigem o token CSRF vinculado à sessão. Respostas de autenticação usam `Cache-Control: no-store`. O login lê o hash da senha apenas internamente e as respostas usam a projeção pública.

| Operação | Contrato |
| --- | --- |
| `POST /api/auth/login` | Aceita JSON com `identifier` (e-mail ou username) e `password`. Retorna `200` com `user`, `session` e `csrfToken`, além do cookie. Conta inexistente, inativa ou senha errada recebem o mesmo `401`. |
| `GET /api/auth/session` | Com cookie válido, retorna os mesmos campos sem alterar a expiração. Adequado para consultas automáticas. |
| `POST /api/auth/session/activity` | Com cookie, origem válida e cabeçalho `X-CSRF-Token`, renova a inatividade e devolve os prazos atualizados. O futuro cliente deve chamar a rota apenas em resposta à interação do profissional, como digitação ou ação em tela. |
| `POST /api/auth/logout` | Com cookie, origem válida e `X-CSRF-Token`, revoga a sessão no servidor, limpa o cookie e retorna `204`. |

O objeto `session` tem `expiresAt`, `absoluteExpiresAt`, `warningAt` e `serverTime` em UTC no formato ISO 8601. `warningAt` é cinco minutos antes do prazo efetivo e pode já ter passado quando restarem menos de cinco minutos. O futuro React poderá usar `serverTime` para calcular o atraso até o aviso e substituir os prazos após uma renovação. Sessão ausente, revogada ou expirada retorna `401 SESSION_REQUIRED`. O servidor consegue identificar qual rota foi usada, mas depende do cliente para que a rota de atividade represente interação real. Não a use como heartbeat, polling ou renovação ao buscar dados em segundo plano.

### Armazenamento e revogação

A migration `20261206010000-create-auth-sessions.js` cria `public.auth_sessions` com o digest do cookie como chave primária, a referência à conta, o token CSRF e dois prazos em `TIMESTAMPTZ`. A conta técnica de aplicação recebe `SELECT`, `INSERT` e `DELETE` na tabela de sessões. Seu privilégio `UPDATE` se restringe à coluna `expires_at`. Os privilégios sobre `users` são os da migration de usuários.

O backend usa o mesmo pool Sequelize para contas e sessões. O PostgreSQL fornece o relógio para a expiração. Somente o login insere uma sessão. Uma consulta faz leitura e a renovação bloqueia a linha, confere novamente o tempo e atualiza uma sessão existente. O logout remove a linha antes de confirmar sucesso. Essa separação evita a reinserção por uma renovação concorrente. A API usa queries parametrizadas e não cria tabelas ao iniciar. Indisponibilidade do armazenamento retorna `503 SESSION_UNAVAILABLE` sem recorrer a memória.

Sessões válidas sobrevivem à reinicialização do servidor com o mesmo banco e cookie. O login remove até 256 linhas expiradas por vez usando o índice de prazo, sem temporizador nem pool adicional. Entre logins, linhas expiradas podem permanecer no banco, mas não autenticam. Mudanças de credencial, perfil ou situação pelo módulo revogam as sessões da conta afetada na mesma transação. O login calcula Argon2id antes de bloquear a conta e só grava a sessão se a identidade, o perfil, o estado, a revisão de acesso e o hash conferirem com a leitura anterior. Alterações diretas no banco ficam fora desse fluxo de revogação.

### Limitação de tentativas de login

- **Por conta**. Cinco falhas consecutivas em uma janela de 15 minutos, contada a partir da abertura do contador, impõem **60 segundos** de restrição temporária. E-mail e username da mesma conta compartilham o contador. O sucesso reinicia a sequência. Identificadores desconhecidos também são limitados. A janela agrega tentativas próximas e a pausa curta reduz o tempo de indisponibilidade para um profissional alvo de tentativas indevidas.
- **Por origem de rede**. Sessenta falhas em cinco minutos por IP direto impõem **30 segundos** de restrição a novos logins dessa origem. O limiar mais alto acomoda IPs e estações compartilhados, mas pode afetar logins legítimos em redes que saem pelo mesmo endereço. O servidor usa o IP do socket. Atrás de um proxy, os clientes compartilham a cota do proxy. Cabeçalhos de IP encaminhado são ignorados.
- Respostas de restrição usam `429` com `Retry-After`. Tentativas durante a restrição não prorrogam a pausa. A API admite até quatro verificações de login simultâneas por processo para conter a carga do Argon2. As restrições atingem novos logins, preservando sessões válidas. Um agente que persista pode provocar novas pausas.
- Os contadores de conta e IP vivem em memória, com até **4.096 entradas por mapa**. Uma tentativa em cada mapa remove entradas expiradas sem verificações pendentes. Sob saturação, novas chaves recebem `429` até haver espaço. Reiniciar zera a limitação e vários processos mantêm contadores independentes. A operação prevista usa um processo. Os testes cobrem capacidade e reaproveitamento de espaço.

### Fundamentação e limites

- O contexto assistencial justifica o padrão de 30 minutos e a faixa institucional para períodos de exame e procedimento longe do teclado. O e-SUS APS documenta ajuste de inatividade pela instalação e usa cinco falhas como referência. O NIST distingue inatividade de duração total, e a OWASP orienta expiração no servidor, cookies protegidos e limitação de tentativas sem facilitar indisponibilidade. Os valores do Rita são decisões locais. [Ministério da Saúde, e-SUS APS §2.1.2](https://sisaps.saude.gov.br/sistemas/esusaps/docs/manual/PEC/PEC_02_adm_conf/#212-segurança) · [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html) · [OWASP Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) · [OWASP Authentication](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)
- Na SBIS v5.2, NGS1.02.16 orienta as mensagens genéricas, NGS1.02.20(b) requer armazenar a configuração de inatividade no banco, e NGS1.02.20(d) trata da visibilidade após o encerramento. O Rita usa **variável de ambiente** e encerra a sessão no backend. O bloqueio com retomada e recuperação de dados de NGS1.02.21 e o aviso visual configurável de NGS1.02.22 ficam para as etapas de frontend e módulos assistenciais. Cookies, HTTPS e expiração reduzem a exposição tratada por NGS1.02.23. Um cookie copiado ainda pode ser reutilizado enquanto a sessão continuar válida. [SBIS, PEP Clínica/Ambulatório v5.2](https://sbis.org.br/certificacao/v5.2/Requisitos_Certificacao_SBIS_PEP_ClinicaAmbulatorio_V5.2.pdf#page=69)
- A autenticação usa senha como único fator. MFA, SSO, biometria, gerenciamento de dispositivos e análise de comportamento ficam fora desta etapa. O escopo é acadêmico, com dados sintéticos. As referências orientam o projeto e não representam certificação, conformidade integral ou prontidão para dados reais de pacientes.

## Autorização por perfil

A matriz estática em [src/config/permissions.js](src/config/permissions.js) usa o campo `role` de `users`. Cada conta tem um único perfil e cada operação exige um identificador explícito de permissão. A lista começa pelas responsabilidades confirmadas para os quatro setores do frontend. O perfil usado na navegação ou na prévia de login serve à interface. O backend usa o perfil atual lido do banco. Permissões ausentes e perfis inválidos são negados. O administrador segue as mesmas verificações.

| Perfil | Consulta | Escrita prevista na matriz |
| --- | --- | --- |
| Recepção | Identificação e cadastro do paciente. Fila e histórico administrativos. | Cadastrar e atualizar o cadastro do paciente. Registrar chegada e cancelar antes da triagem. |
| Enfermagem | Identificação do paciente, fila e registros de triagem. | Criar, atualizar e finalizar triagem. Classificar risco. |
| Médico | Identificação do paciente, resumo assistencial da triagem, fila médica, histórico pertinente e registro médico. | Criar, atualizar e finalizar atendimento médico. |
| Administrador | Cadastros de usuários, itens de estoque e fornecedores. Movimentações e relatórios de estoque. | Criar e editar cadastros de usuários, itens e fornecedores. Registrar entrada, saída e transferência de estoque. |

A regra por perfil é a primeira barreira. Os módulos devem limitar acesso aos registros e campos pertinentes e validar o estado de cada operação. Por exemplo, `pacientes.identificacao.consultar` cobre a projeção mínima de identificação. A recepção tem uma permissão separada de cadastro e seu histórico contém somente dados administrativos. A consulta médica de triagem usa um resumo e a atualização de registros clínicos deve respeitar atribuição, autoria e estado. O cadastro de itens não permite editar saldo diretamente.

A Recepção pode cancelar administrativamente um atendimento que ainda aguarda triagem. Cancelamento em etapas posteriores, reabertura ou correção de registros finalizados, consulta de prontuário médico pela enfermagem, acesso excepcional ao histórico, ajuste ou estorno de estoque e exportação de relatórios ainda dependem de regras de acesso, estado e rastreabilidade. Permissões de cadastro de usuários não conferem acesso a senha, hash ou mudanças de perfil e situação. Convites, prescrição, gestão de RH e comprovação profissional ficam fora desta etapa.

### Uso nos próximos endpoints

Crie os middlewares com a mesma configuração e conexão de autenticação da API. Associe cada permissão a uma operação no código do servidor e aplique `requireCsrf` às escritas. Esse middleware valida a origem autorizada e o token da sessão.

```js
const { createAuthMiddleware } = require('../middlewares/auth');
const { requirePermission } = require('../middlewares/authorization');
const { authenticate, requireCsrf } = createAuthMiddleware({ config, getAuthContext });
router.get('/itens', authenticate, requirePermission('estoque.itens.consultar'), listItems);
router.post('/itens', authenticate, requirePermission('estoque.itens.criar'), requireCsrf, createItem);
```

A ausência de sessão válida retorna `401 SESSION_REQUIRED`. Uma operação sem permissão explicitamente concedida retorna `403 PERMISSION_DENIED`. Falhas de leitura da sessão ou da conta retornam `503 SESSION_UNAVAILABLE`. As rotas reais atuais de consulta, atividade e logout usam a autenticação compartilhada, e as escritas de sessão usam CSRF. As permissões de negócio só são exercitadas por rotas montadas na suíte de testes.

### Gestão cadastral de usuários

A migration `20261208000000-add-user-management.js` acrescenta `disabled_at`, conselho, número, UF e a tabela de auditoria `user_admin_events`. As contas inativas anteriores recebem o momento da classificação como marcador de desativação administrativa. A data histórica não é inferida. Os dados das contas ativas são preservados. A situação retornada pela API é `pending`, `active` ou `disabled`. O registro profissional pode ser nulo ou conter conselho, número e UF. O número permanece textual, com zeros e sufixos.

| Operação | Dados aceitos |
| --- | --- |
| `GET /api/users` | `q` com até 120 caracteres, `role`, `status`, `page` de 1 a 10.000 e `limit` de 1 a 50. Por padrão, página 1 e 20 registros. A resposta tem `items`, `page`, `limit` e `total`, em ordem de nome e UUID. |
| `GET /api/users/:id` | UUID da conta. A resposta usa os mesmos campos cadastrais dos itens da listagem. |
| `POST /api/users` | `fullName`, `email`, `username` opcional, `role` operacional e `professionalRegistration` opcional, com `council`, `number` e `state`. Retorna `201` e o cadastro aguardando ativação. |
| `PATCH /api/users/:id` | `fullName` e/ou `professionalRegistration`, que pode ser nulo para remover o trio. Retorna `200` com o cadastro. |
| `PATCH /api/users/:id/role` | `role` igual a `recepcao`, `enfermagem` ou `medico`. Retorna `200` com o cadastro atual, inclusive quando o perfil já é o solicitado. |
| `PATCH /api/users/:id/status` | `action` igual a `disable` ou `reopen_activation`. Desativar uma conta já desativada retorna `200` sem nova mudança. Reabrir exige conta desativada e remove a senha antiga. Uma reabertura incompatível retorna `409`. |

As operações usam as permissões existentes de consulta, criação e atualização cadastral. As escritas exigem origem e CSRF e verificam novamente a conta responsável e a sessão dentro da transação. Criação e edição efetiva gravam um evento na mesma transação com os UUIDs, operação, data e detalhes mínimos. A aplicação pode inserir somente as colunas necessárias, e a leitura e alterações dos eventos ficam fora de seus privilégios.

As duas operações de acesso têm permissões próprias, recusam alvos administrativos e registram o perfil e a situação antes e depois. Repetir o perfil atual ou desativar novamente uma conta já desativada conserva as sessões e a auditoria. A migration `20261208010000-add-user-access-management.js` amplia as operações da auditoria e adiciona a revisão interna de acesso. A reversão é recusada se houver eventos novos, de modo a preservar o histórico.

### Ativação assistida

O comando `npm run users:activate -- development` é destinado ao ambiente acadêmico controlado com contas sintéticas. Aplique previamente as quatro migrations em desenvolvimento. Em `backend-node/`, abra um terminal interativo e execute o comando uma vez para cada conta pendente. Confira `rita_dev` e `rita_dev_app` no destino exibido. Para uma instalação de testes com esquema oficial e contas sintéticas próprios, use `npm run users:activate -- test` e confira `rita_test` e `rita_test_app`.

1. Digite o e-mail ou username do administrador ativo e sua senha no prompt oculto.
2. Informe o e-mail ou username da conta operacional, confira nome, e-mail, perfil e UUID e digite `ATIVAR` para confirmar.
3. O titular da conta define e confirma uma senha individual nos prompts ocultos. Após a confirmação de sucesso, usa o login normal. A ativação não cria sessão.

O comando recusa argumentos extras, entrada redirecionada e contas ativas, desativadas ou administrativas. A instituição deve confirmar presencialmente o titular da conta. Recuperação e redefinição de credenciais, convites, gestão da conta administrativa e consulta de auditoria pela interface continuam fora deste fluxo.

A OWASP orienta menor privilégio, negação por padrão e verificação em cada requisição. Os arts. 6º e 46 da LGPD fundamentam a minimização e a proteção contra acesso não autorizado. A seção NGS1.03 da SBIS orienta a separação por perfil, operação e campo e o controle de mudanças de acesso. O projeto acadêmico mantém um perfil estático por conta, com gerenciamento dinâmico e múltiplos perfis fora do escopo. [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) · [LGPD, arts. 6º e 46](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm) · [SBIS, PEP Clínica/Ambulatório v5.2, NGS1.03](https://sbis.org.br/certificacao/v5.2/Requisitos_Certificacao_SBIS_PEP_ClinicaAmbulatorio_V5.2.pdf#page=72)

## Cadastro de pacientes

A migration `20261208020000-create-patients.js` cria `patients` e `patient_registration_events`. O PostgreSQL gera UUID e número local de prontuário sequencial e único. O número pode ter lacunas e permanece o mesmo após edições. O cadastro é independente de atendimento.

Nome completo e data de nascimento conhecida são obrigatórios. O CPF é preferencial. Quando indisponível, é obrigatória uma justificativa categorizada, mesmo se houver CNS. Um paciente identificável sem CPF e CNS recebe apenas o prontuário local com justificativa. Nome social, um nome de filiação, sexo, CNS, DNV, contato e endereço são opcionais. Os documentos são armazenados como texto canônico, preservando zeros. O backend confere formatos e dígitos de CPF e CNS e as gerações documentadas de DNV. A primeira geração da DNV tem oito dígitos, sem verificador. Validação formal não comprova titularidade ou emissão.

O backend remove espaços externos de textos, recusa tabulações e quebras de linha e armazena opcionais em branco como `NULL`. Na edição, campo omitido permanece inalterado. O telefone recebe DDD e formato nacional de fixo ou celular e é salvo com 10 ou 11 dígitos. CEP é salvo com oito dígitos, UF em maiúsculas e e-mail com o domínio em minúsculas, preservando a parte antes de `@`. O e-mail de contato é opcional e não funciona como identificador único. O banco verifica a forma canônica, e os dígitos verificadores dos documentos são responsabilidade da API. [Plano de numeração da Anatel](https://informacoes.anatel.gov.br/legislacao/resolucoes/2022/1641-resolucao-749%20/)

O modelo do CadSUS prioriza CPF, mantém CNS como secundário e inclui DNV quando aplicável. A portaria prevê mecanismos nacionais e acesso aos serviços mesmo diante de dificuldades de identificação. O e-SUS APS orienta buscar antes de incluir na base local e justificar a ausência de CPF. Neste projeto, essas referências orientam um cadastro local reduzido. Estado civil, vínculo familiar, dados socioeconômicos e campos clínicos ficaram fora desta entrega. Os arts. 6º, 11 e 46 da LGPD orientam minimização, proteção de dados de saúde e medidas de segurança. [Portaria GM/MS nº 12.263/2026](https://bvsms.saude.gov.br/bvs/saudelegis/gm/2026/prt12263_05_10_2026.html) · [Manual e-SUS APS, Cadastro Individual](https://sisaps.saude.gov.br/sistemas/esusaps/docs/manual/PEC/PEC_04_cidadao/) · [LGPD](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm) · [Algoritmos ANS](https://www.gov.br/ans/pt-br/arquivos/assuntos/espaco-da-operadora-de-plano-de-saude/aplicativos-ans/sib/sib-algoritmos-xml10-17012019.pdf) · [Manual SIRC, anexo IX](https://www.sinoreg-es.org.br/__Documentos/Upload_Conteudo/arquivos/doc_Manual_de_Recomendacoes_Tecnicas.pdf#page=118)

| Operação | Dados aceitos e resultado |
| --- | --- |
| `GET /api/patients` | `q`, `birthDate`, `page` e `limit`. Nome completo e social usam busca parcial sem distinguir caixa. CPF, CNS e prontuário usam busca exata. Retorna `items`, `total`, `page` e `limit`, com ordem por nome e UUID e 20 itens por padrão (máximo 50). A listagem mostra apenas os quatro últimos dígitos do CPF/CNS. |
| `GET /api/patients/:id` | UUID, com dados cadastrais completos para a recepção. |
| `POST /api/patients` | `fullName`, `birthDate`, `socialName`, `cpf`, `cns`, `dnv`, `parentName`, `sex`, `documentAbsenceReason`, `phone`, `email`, `postalCode`, `street`, `addressNumber`, `district`, `city` e `state`. Retorna `201`, `Location` e o cadastro. |
| `PATCH /api/patients/:id` | Campos cadastrais acima, omitindo os que permanecem iguais. Um campo opcional pode receber `null`. Ao informar CPF, remova a justificativa no mesmo pedido. Retorna `200` com o cadastro. |

As rotas usam as permissões já existentes de cadastro da recepção. Escritas exigem origem e CSRF e revalidam o responsável e a sessão dentro da transação. Campo fora da lista resulta em `400`, formato ou combinação inválida em `422` e conflito de CPF/CNS em `409`. A autorização conserva `401` e `403`. A auditoria registra apenas UUIDs, operação, horário e nomes de campos. A aplicação tem inserção restrita na auditoria e atualização somente das colunas cadastrais e de `updated_at`. Consultas com dados de identificação usam `Cache-Control: no-store`. Em futura implantação, proxies e telemetria precisam omitir os parâmetros de busca, que podem conter identificadores.

### Registro de chegada e cancelamento

A migration `20261208030000-create-attendances.js` cria `attendances` e `attendance_events`. O atendimento tem UUID próprio e mantém as referências ao paciente e aos responsáveis com chaves estrangeiras restritivas. Chegada, criação e estado inicial `aguardando_triagem` usam valores definidos pelo PostgreSQL. O índice único parcial impede mais de um atendimento nos quatro estados ativos por paciente. Atendimentos finalizados e cancelados ficam no histórico e liberam um novo registro de chegada.

A Recepção pode cancelar somente de `aguardando_triagem` para `cancelado`. Os motivos disponíveis são `desistencia` e `registro_indevido`. O uso de categorias evita coletar texto potencialmente clínico. Repetir um cancelamento válido responde com o registro original e preserva o motivo, o horário, o responsável e a auditoria. A Enfermagem pode avançar o atendimento de `aguardando_triagem` até `aguardando_consulta` por meio da ficha de triagem.

| Endpoint | Permissão da Recepção | Entrada e resultado |
| --- | --- | --- |
| `GET /api/attendances` | `atendimentos.administrativo.consultar` | Filtros `q` por nome, nome social ou prontuário, `status` e `patientId` opcionais. `page` e `limit` têm padrão 1 e 20, com limite máximo de 50 itens. Retorna `items`, `page`, `limit` e `total`, em ordem decrescente de chegada e UUID. |
| `GET /api/attendances/overview` | `atendimentos.administrativo.consultar` | Retorna `operationalDate`, `counts`, `movement` e `recentUpdates`. Não aceita parâmetros. |
| `GET /api/attendances/:id` | `atendimentos.administrativo.consultar` | Retorna um atendimento. |
| `POST /api/attendances` | `atendimentos.chegada.registrar` | JSON com `patientId`. Retorna 201 com o registro e cabeçalho `Location`. |
| `POST /api/attendances/:id/cancel` | `atendimentos.administrativo.cancelar` | JSON com `reason`. Retorna 200 com o cancelamento persistido. |

A projeção devolve os campos administrativos do atendimento e somente UUID, nomes completo e social, nascimento e prontuário do paciente. As escritas exigem origem e CSRF. A transação bloqueia a conta e a sessão do responsável nessa ordem, revalida o acesso e bloqueia o atendimento ao cancelar. O índice parcial coordena as inserções concorrentes. As operações gravam na mesma transação um evento com atendimento, responsável, tipo, estados anterior e posterior e horário. A aplicação pode consultar atendimentos, inserir e atualizar somente as colunas concedidas e anexar eventos. O usuário de aplicação não tem permissões para ler, alterar ou excluir eventos nem para excluir atendimentos.

O dia operacional é o intervalo entre a meia-noite de `America/Sao_Paulo`, inclusive, e a meia-noite seguinte, exclusiva. `arrivalsToday` conta por `arrived_at`, inclusive quando o atendimento foi cancelado. `awaitingTriage` conta o estado atual `aguardando_triagem` de todos os dias. `inProgress` conta `em_triagem`, `aguardando_consulta` e `em_consulta` de todos os dias. `finalized` conta o estado atual `finalizado` em todo o histórico. A contagem diária de finalizações depende da futura transição clínica com horário próprio. `cancellationsToday` conta por `cancelled_at`, inclusive para chegadas anteriores.

`movement` apresenta até dez chegadas do dia, ordenadas por horário de chegada e UUID decrescentes. Inclui o estado atual e os nomes e prontuário do paciente. `recentUpdates` apresenta até oito chegadas ou cancelamentos persistidos, inclusive de dias anteriores, em ordem decrescente de horário e UUID. A projeção contém tipo, horário, UUID do atendimento e nome de exibição do paciente. Os horários existentes em `attendances` alimentam a projeção com os privilégios atuais. A auditoria continua privada. Os totais e as duas listas são calculados em uma única leitura. Para o histórico de um cadastro, use `GET /api/attendances?patientId=<UUID>&page=1&limit=10`.

Pessoas com identidade ou nascimento desconhecidos exigem um fluxo provisório próprio, ainda pendente de aprovação. A proposta é um identificador interno temporário, dados desconhecidos nulos, registro da origem das informações e vinculação posterior por revisão humana com histórico. A revisão deve definir quem autoriza o vínculo e como preservar os registros assistenciais. Este cadastro regular não representa o fluxo provisório nem substitui procedimentos de acolhimento.

## Ficha clínica de triagem — Entrega 5.2

### Fundamentação e escopo

- **Referências assistenciais.** A escuta inicial do e-SUS APS orientou a separação entre motivo do atendimento, relato e medições, e serviu de referência para uma ficha por atendimento e para a preservação da ficha concluída. As orientações do e-SUS APS pertencem ao contexto da atenção primária. [Manual de Atendimentos do PEC, § 5.2](https://sisaps.saude.gov.br/sistemas/esusaps/docs/manual/PEC/PEC_05_atendimentos/) · [Guia de preenchimento da Atenção Primária](https://sisaps.saude.gov.br/sistemas/esusaps/docs/guias-preenchimento%20Atual/equipeaps/)
- **Autoria e documentação.** A Resolução Cofen nº 736/2024 fundamenta o registro formal e a distinção entre dados subjetivos e objetivos. A Resolução Cofen nº 661/2021 reserva a classificação de risco ao enfermeiro, com capacitação específica para o protocolo adotado pela instituição. O perfil `enfermagem` representa esse papel no ambiente acadêmico. A verificação de habilitação e capacitação para uso assistencial depende da instituição. [Cofen nº 736/2024, arts. 4º e 8º](https://www.cofen.gov.br/resolucao-cofen-no-736-de-17-de-janeiro-de-2024/) · [Cofen nº 661/2021, art. 1º](https://cofen.gov.br/resolucao-cofen-no-661-2021/)
- **Escopo acadêmico.** O Rita registra a categoria escolhida pelo profissional e, opcionalmente, a identificação do protocolo que ele declarou. As cinco categorias seguem o vocabulário público do GBCR como referência de apresentação. A classificação fica fora da fila. A implementação carece de homologação, certificação e validação clínica. Protocolo, versão, vocabulário institucional, capacitação e fluxo assistencial de emergência exigem decisão local. [GBCR](https://www.gbcr.org.br/) · [Homologação de softwares](https://www.gbcr.org.br/homologacao-de-softwares/)
- **Decisões técnicas e acadêmicas.** A precisão, os tamanhos de campo, os quatro estados informacionais de alergias e o mínimo documental de conclusão são escolhas desta entrega. Nenhuma medição é obrigatória para finalizar. A faixa de 0 a 100 da saturação representa a unidade percentual.

### Campos da ficha

A oitava migration, `20261210000000-add-triage-records.js`, estende `triages`. As fichas anteriores começam na versão `0` com campos clínicos e de conclusão nulos. Paciente, chegada e situação vêm dos vínculos existentes. O modelo mapeia as chaves JSON em camelCase para as colunas equivalentes em snake_case.

| Chaves da API | PostgreSQL | JSON e unidade |
| --- | --- | --- |
| `chiefComplaint` | `VARCHAR(500)` | Texto |
| `narrative`, `relevantHistory`, `observations` | `VARCHAR(2000)` cada | Texto |
| `symptomOnset`, `symptomDuration` | `VARCHAR(160)` cada | Texto declarado, inclusive quando a estimativa é imprecisa |
| `allergyStatus` | `VARCHAR(20)` com `CHECK` | `null` significa informação não registrada. Aceita `desconhecida`, `ausencia_relatada`, `presenca_relatada`. |
| `allergyDetails` | `VARCHAR(1000)` | Texto opcional para `presenca_relatada`. A existência de um relato pode ser registrada mesmo quando os detalhes são desconhecidos. |
| `systolicBp`, `diastolicBp` | `SMALLINT` cada | Inteiro de 0 a 32.767, mmHg |
| `heartRate`, `respiratoryRate`, `capillaryGlucose` | `SMALLINT` cada | Inteiro de 0 a 32.767. As unidades são bpm, irpm e mg/dL, respectivamente. |
| `temperatureC` | `NUMERIC(4,1)` | String decimal com sinal opcional, °C |
| `oxygenSaturationPct` | `NUMERIC(4,1)` | String decimal de 0 a 100, % |
| `weightKg`, `heightM` | `NUMERIC(6,2)`, `NUMERIC(5,3)` | Strings decimais não negativas, kg e m, respectivamente |
| `measurementNotes`, `riskNotes` | `VARCHAR(1000)` cada | Texto |
| `riskClassification` | `VARCHAR(120)` | `vermelho` (Emergência), `laranja` (Muito urgente), `amarelo` (Urgente), `verde` (Pouco urgente), `azul` (Não urgente) ou `null` |
| `riskProtocol` | `VARCHAR(160)` | Identificação declarada, em linha única. Requer `riskClassification`. |
| `destination` | `VARCHAR(20)` com `CHECK` | `sala_espera` para consulta ou `emergencia` para registro em rascunho |
| `version` | `INTEGER NOT NULL DEFAULT 0` | Número inteiro controlado pelo servidor |
| `riskClassifiedBy`, `finalizedBy` | `UUID` com FK restritiva | UUID do autor, gerado de acordo com a operação autorizada |
| `riskClassifiedAt`, `finalizedAt` | `TIMESTAMPTZ` | ISO 8601 gerado pelo PostgreSQL |

Todos os campos clínicos admitem `null` no rascunho. Campos omitidos em `PATCH` mantêm o valor armazenado e `null` limpa deliberadamente um campo. Textos são aparados e normalizados em NFC. O backend rejeita texto vazio, caracteres de controle incompatíveis, tipos incorretos, campos extras e decimais com precisão excedente. A API usa ponto decimal e completa a escala fixa da coluna sem converter o valor para ponto flutuante. A interface aceita vírgula, exibe unidades no formulário e ao lado do valor em leitura e distingue `Não registrado` de zero.

A coluna de classificação da oitava migration comporta os códigos, portanto a padronização é validada pela API sem alteração de esquema. A consulta devolve descrições legadas fora do catálogo como foram registradas, inclusive em fichas concluídas. Uma edição que omite a classificação conserva a descrição anterior. Em um rascunho legado, o autor pode substituí-la ou limpá-la explicitamente. A finalização de uma ficha em andamento exige uma categoria canônica. O seletor começa vazio quando não há categoria padronizada e exibe o rótulo textual junto da cor.

### Contratos, concorrência e auditoria

| Endpoint | Operação |
| --- | --- |
| `GET /api/triages/queue`, `POST /api/triages`, `GET /api/triages/:id` | Fila, início e projeção resumida da Entrega 5.1. |
| `GET /api/triages/:id/clinical` | Consulta pelo autor. Retorna projeção resumida, `version`, `clinical`, autoria e horários da classificação e conclusão. Aceita fichas em andamento ou concluídas. |
| `PATCH /api/triages/:id` | JSON com `version` e campos clínicos alterados. Retorna `200` com a ficha clínica. Alterações efetivas incrementam a versão e atualizam `updated_at`. |
| `POST /api/triages/:id/finalize` | JSON somente com `version`. Requer queixa principal, classificação registrada pelo profissional e destino `sala_espera` previamente salvos. Retorna `200` com a ficha concluída e o atendimento em `aguardando_consulta`. |

As novas rotas reutilizam as permissões de identificação, consulta, edição, finalização e classificação. A leitura clínica e as escritas verificam conta ativa, sessão e papel sob bloqueio. As escritas exigem origem, CSRF e JSON de até 96 KiB e bloqueiam conta, sessão, atendimento e ficha nessa ordem. A comparação de versão ocorre após o bloqueio. A autoria da classificação é atualizada ao registrar ou alterar a classificação ou o protocolo declarado.

Os erros distinguem formato ou campo desconhecido em `400`, sessão inválida em `401`, falta de permissão ou autoria em `403`, ficha inexistente em `404`, campo inválido ou conclusão documentalmente incompleta em `422`, e conflito de versão ou ficha fora de andamento em `409`. Emergência retorna `422 TRIAGE_DESTINATION_UNSUPPORTED` ao finalizar. A primeira conclusão é atômica com a transição e a auditoria. Repetições devolvem conflito. O banco impede alteração de ficha concluída e a conta técnica carece de privilégio de exclusão.

Os eventos de início permanecem em `attendance_events`. `triage_events` registra edição efetiva e conclusão com UUIDs vinculados de ficha e atendimento, ator, nomes físicos das colunas alteradas, tipo, horário e transição quando aplicável. A conta técnica tem inserção em colunas específicas dessa auditoria. A reversão mantém as fichas iniciadas e recusa retirar colunas clínicas quando houver alterações ou histórico.

A Recepção consulta somente a situação administrativa. O indicador **Em andamento agora** inclui tanto `em_triagem` quanto `aguardando_consulta`, enquanto a movimentação mostra a mudança de etapa. A fila e o indicador de andamento da Enfermagem deixam de contar a ficha concluída. Ao voltar à aba, a ficha faz nova leitura após confirmar a sessão. Conflitos bloqueiam gravações e permitem carregar explicitamente a ficha atual. Rascunhos locais ficam em memória.

### Validação e limites

Em `rita_test`, registre uma chegada sintética e inicie a ficha pela Enfermagem. Salve um rascunho parcial, reabra a ficha e confira os dados. Abra a mesma ficha em duas sessões do autor, salve em uma e confira que a outra acusa conflito sem sobrescrever o rascunho. Salve queixa, classificação e destino de consulta, confirme a conclusão e confira a ficha em leitura, a remoção da fila ativa e o novo estado na Recepção.

O teste `tests/integration/attendance-resume.browser.js` roda com `node` após build do frontend, com `RITA_CHROME_PATH` apontando para o Chrome e `RITA_BROWSER_DIST` opcional para escolher o diretório do build. Ele cria um esquema descartável em `rita_test` e verifica a atualização da Recepção e o ciclo da ficha clínica.

#### Histórico e visão geral da Enfermagem

`GET /api/triages/history` aceita `q`, `from`, `to`, `page` e `limit`. A busca compara parte do nome completo ou social, ou o número exato do prontuário. `from` e `to` são datas civis opcionais em `AAAA-MM-DD`. A consulta inclui o início do primeiro dia e exclui a meia-noite do dia seguinte ao fim, em `America/Sao_Paulo`. O limite padrão é 20, o máximo é 50 e a ordem é por `finalized_at` e UUID decrescentes. A resposta contém `page`, `limit`, `total` e `items`. Cada item apresenta UUID da triagem, nome de exibição, prontuário, responsável, início, conclusão e estado `concluida`. O histórico filtra pelo autor autenticado e pelo horário de conclusão da ficha, independentemente de mudanças futuras no estado do atendimento.

`GET /api/triages/overview` retorna `operationalDate`, `awaiting`, `inTriage`, `completedToday` e `recentCompletions`. Os três totais são coletivos. Os dois primeiros incluem atendimentos ativos de dias anteriores. O total diário usa `finalized_at` no dia operacional de São Paulo. A atividade recente lista até oito conclusões do próprio profissional, com UUID da ficha, nome de exibição e horário. A ficha continua disponível pelo endpoint clínico existente, com autorização por autoria e exibição somente para leitura quando concluída.

As duas consultas revalidam a sessão e as permissões na transação. As projeções da listagem e do painel excluem conteúdo clínico e usam as permissões de banco existentes. As telas refazem a leitura ao entrar, após revalidação bem-sucedida na volta à aba e mediante atualização manual. O teste no Chrome cobre a finalização em outra sessão, a atualização automática do painel e do histórico e a reabertura da ficha em leitura.

Categoria e destino são escolhas independentes. O bloqueio operacional recusa a conclusão se a categoria for Vermelho ou se o destino informado for Emergência, com `422 TRIAGE_DESTINATION_UNSUPPORTED`. A ficha em andamento conserva os dois valores declarados. Os nomes das categorias seguem a tabela 1 da nota técnica. Para um futuro fluxo de emergência, a instituição deve definir o destino próprio, as permissões e as equipes que recebem o encaminhamento. [Nota Técnica GBCR nº 02/2026, tabela 1](https://www.gbcr.org.br/wp-content/uploads/2026/12/GBCR_NotaTecnica_TemposAssistenciais-02-2026.pdf#page=2)


## Entrega 6.1 — Área médica

O Rita é um demonstrador acadêmico destinado a dados sintéticos, sem certificação para uso assistencial. A Entrega 6.1 integra a fila médica, o início da consulta, a leitura autorizada da triagem e a persistência do rascunho SOAP no atendimento original.

### Fundamentação consultada em 10/12/2026

- O PEC e-SUS APS estrutura as notas de evolução em Subjetivo, Objetivo, Avaliação e Plano. O manual oficial consultado indicava a versão 5.6.5. O Rita usa essa organização para o registro feito pelo profissional. [Manual do PEC 5.6.5](https://sisaps.saude.gov.br/sistemas/esusaps/docs/manual/PEC/) · [Atendimentos](https://sisaps.saude.gov.br/sistemas/esusaps/docs/manual/PEC/PEC_05_atendimentos/) · [Base conceitual, seção 5.1.3](https://sisaps.saude.gov.br/sistemas/esusaps/docs/manual/PEC/PEC_00_base_conceitual/)
- O art. 85 do Código de Ética Médica orienta a restrição de acesso ao prontuário. O art. 87 fundamenta legibilidade, cronologia e identificação profissional. O texto oficial da Resolução CFM nº 2.217/2018 identifica as alterações pelas Resoluções nº 2.222/2018 e nº 2.226/2019. A ficha em andamento exibe a autoria, o registro profissional cadastrado quando disponível e os horários gravados pelo servidor. [Resolução CFM nº 2.217/2018](https://sistemas.cfm.org.br/normas/arquivos/resolucoes/BR/2018/2217_2018.pdf) · [Código de Ética Médica, capítulo X](https://transparencia.cfm.org.br/codigo-de-etica-medica/)
- A Resolução CFM nº 2.381/2024 fundamenta a futura análise de documentos. A Resolução nº 2.418/2024 alterou seu art. 3º. A pauta do CFM de novembro de 2026 registrou proposta de revogação da alteração. Até a data da consulta, foi localizado o registro da proposta e a alteração publicada em 2024. A Entrega 6.2 deve conferir novamente a redação publicada antes de projetar documentos. [Resolução CFM nº 2.381/2024](https://sistemas.cfm.org.br/normas/arquivos/resolucoes/BR/2024/2381_2024.pdf) · [Resolução CFM nº 2.418/2024](https://sistemas.cfm.org.br/normas/arquivos/resolucoes/BR/2024/2418_2024.pdf) · [Pauta de novembro de 2026](https://portal.cfm.org.br/sessoes-plenarias/11a-sessao-plenaria-ordinaria-do-cfm-gestao-2024-2029-24-25-26-e-27-de-novembro-de-2026/)
- A referência do campo opcional é a CID-10 de 2019. A Nota Técnica nº 91/2024 descreve o uso transitório dessa versão e o Ministério da Saúde informa início previsto da utilização da CID-11 no Brasil em 1º de janeiro de 2027. A API verifica exclusivamente a sintaxe da categoria e da subcategoria simples. [Nota Técnica nº 91/2024](https://www.gov.br/saude/pt-br/centrais-de-conteudo/publicacoes/notas-tecnicas/2024/nota-tecnica-no-91-2024-cgiae-daent-svsa-ms.pdf/@@download/file) · [Cronograma do Ministério da Saúde](https://www.gov.br/saude/pt-br/assuntos/noticias/2025/janeiro/11a-revisao-da-classificacao-internacional-de-doencas-sera-implementada-no-brasil-ate-2027) · [Navegador oficial da OMS](https://icd.who.int/browse10/2019/en)

### Decisões de escopo e análise das telas

A Visão Geral, a Fila de Atendimento e o Histórico eram alimentados por propriedades sem dados nos caminhos reais. A ficha apresentava as seções SOAP, campos sem persistência e controles de protótipo para novas medições, catálogo, documentos e finalização. A entrega integra os indicadores coletivos Aguardando consulta e Em consulta, pesquisa, filtro por situação, paginação, ações e editor. A identidade visual, os formatos brasileiros e os avisos da sessão vêm dos componentes existentes. O histórico apresenta a disponibilidade prevista na Entrega 6.2.

Uma consulta por atendimento, a ordem de chegada com desempate por UUID, o atendimento comum proveniente da triagem e o escopo de rascunho são escolhas acadêmicas do Rita. A fila comunica a classificação declarada pela Enfermagem com os códigos, rótulos e cores já usados no sistema. A ordenação é operacional. O registro de alergias da triagem conserva ausência relatada, presença relatada, informação desconhecida e ausência de registro. Os campos narrativos da consulta ficam a cargo do médico, que pode registrar explicitamente o que foi negado ou é desconhecido.

### Modelo e campos

A [nona migration](migrations/20261210010000-create-consultations.js#L35) cria `consultations` e `consultation_events`. A consulta tem UUID gerado no banco, FK obrigatória e única para `attendances`, FK obrigatória para `users`, `started_at`, `created_at` e `updated_at` em `TIMESTAMPTZ` e `version` inteira com valor inicial zero. O banco protege as referências com `ON DELETE RESTRICT`. A situação pertence ao atendimento. Os vínculos fornecem a identificação do paciente e do profissional e a triagem concluída fornece os dados de Enfermagem. O [modelo Sequelize](src/models/consultation.js#L5) usa os nomes públicos abaixo e mapeia as colunas em snake_case.

| Grupo | Campos e limites |
| --- | --- |
| S | `reason`, `reportedSymptoms`, `personalHistory`, `familyHistory`, `currentMedications`, `allergies` até 2.000 caracteres. `presentIllness` até 4.000. |
| O | `physicalExam` até 4.000. `clinicalFindings` e `examResults` até 2.000. |
| A | `identifiedProblems`, `diagnosticHypotheses` e `diagnosis` até 2.000. `icd10Code` aceita uma letra ASCII e dois dígitos, com um dígito opcional após ponto, e é gravado em maiúsculas. |
| P | `management` até 4.000. `requestedExams`, `instructions` e `followUpNotes` até 2.000. `followUpInterval` e `followUpService` até 160. `followUpDate` é data civil `AAAA-MM-DD` real no intervalo de 0001 a 9999. |

Os campos clínicos são opcionais e inicialmente nulos. A API recebe strings para textos, código e data. O texto tem limites em pontos de código, usa NFC, remove espaços externos, preserva quebras de linha internas normalizadas e rejeita vazio e caracteres de controle no texto normalizado. `null` limpa o campo e a omissão conserva o dado persistido. O código do CID-10 é manual, com validação de formato, sem autocompletar ou conferir existência oficial. A lista de exames é narrativa no plano SOAP. As medições exibidas pertencem à triagem, em leitura e com unidades brasileiras. O exame físico permite registrar separadamente achados produzidos pelo profissional durante a consulta. [Contrato de validação](src/services/consultation-fields.js#L3)

### API, autorização e projeções

Todos os endpoints exigem sessão ativa e `pacientes.identificacao.consultar`. As escritas exigem origem configurada, CSRF e JSON. As respostas autenticadas usam `Cache-Control: no-store`.

| Operação | Contrato | Permissões adicionais |
| --- | --- | --- |
| `GET /api/consultations/queue` | `q` pesquisa parte do nome completo ou social e prontuário exato. `status` admite `aguardando_consulta` e `em_consulta`. `page` entre 1 e 10.000. `limit` padrão 20 e máximo 50. Retorna `page`, `limit`, `total`, `awaiting`, `inConsultation` e `items`. | `atendimentos.medico.fila.consultar` e `triagens.resumo.consultar`. |
| `POST /api/consultations` | Recebe apenas `attendanceId`. Retorna `201` na criação ou `200` em repetição idempotente pelo responsável, com `id`, `attendanceId` e cabeçalho `Location`. | `atendimentos.medico.registro.criar` e `atendimentos.medico.registro.consultar`. |
| `GET /api/consultations/:id` | Retorna ficha em andamento do médico autenticado, por UUID da consulta. A resposta contém `id`, `startedAt`, `updatedAt`, `version`, `attendance`, `professional`, `clinical` e `triage`. | `atendimentos.medico.registro.consultar` e `triagens.resumo.consultar`. |
| `PATCH /api/consultations/:id` | Recebe `version` obrigatória e os campos opcionais alterados. Retorna a mesma projeção da leitura. | As permissões de leitura da ficha e `atendimentos.medico.registro.atualizar`. |

A fila inclui atendimentos ativos de dias anteriores. Os contadores representam o conjunto da fila e o total representa o filtro atual. Os itens incluem UUID do atendimento, nome de exibição, prontuário, chegada, conclusão da triagem, código de risco declarado, situação e nome do responsável quando atribuída. O UUID da consulta aparece apenas para o responsável. A leitura clínica incorpora a triagem ao detalhe da consulta para vincular a autorização ao atendimento em uma única resposta. A projeção contém queixa, relato, início e duração dos sintomas, alergias, antecedentes, medições, observações, classificação, protocolo declarado, autoria e horários. Os endpoints de Enfermagem continuam sujeitos às suas permissões e à sua autoria.

Recepção, Enfermagem e Administração recebem `403` nos endpoints médicos. Para um médico, registro inexistente ou atribuído a outro profissional retorna `404 CONSULTATION_NOT_FOUND`. A tentativa de assumir uma consulta de outro médico recebe `409 CONSULTATION_ALREADY_ASSIGNED`. Estado incompatível, triagem sem conclusão ou fora do fluxo comum geram `409 ATTENDANCE_INVALID_TRANSITION`. Campos alheios ao contrato são rejeitados com `400`, e valores clínicos inválidos com `422`. [Rotas](src/http/consultations.js#L9) · [Fila](src/services/consultations.js#L53) · [Projeção da ficha](src/services/consultations.js#L98)

### Concorrência, auditoria e integração

As operações revalidam a conta e a sessão dentro da transação. A ordem de bloqueio das escritas é conta, sessão, atendimento e, no PATCH, registro de consulta. O status de destino fica condicionado à existência da consulta e à triagem concluída para espera. Uma constraint diferida confere o vínculo no commit. Início, mudança para `em_consulta` e auditoria são atômicos. O PATCH verifica a versão depois dos bloqueios e devolve `409 CONSULTATION_VERSION_CONFLICT` quando ela diverge. Somente mudanças efetivas incrementam a versão, atualizam o horário e geram auditoria.

A auditoria armazena consulta, atendimento, autor, operação, horário, nomes dos campos modificados e transição quando aplicável. O papel da aplicação tem inserção nas colunas de auditoria e leitura, inserção e atualização restritas por coluna na ficha. Ele recebe apenas a atualização dos campos clínicos e a inserção do vínculo e autor. O migrador pode reverter o esquema vazio e a reversão recusa consulta, evento ou atendimento em consulta. [Triggers, privilégios e reversão](migrations/20261210010000-create-consultations.js#L57) · [Início e edição](src/services/consultations.js#L155)

A conclusão de triagem continua usando o atendimento da chegada. O início médico atualiza o estado administrativo lido pela Recepção e preserva a contagem `Em andamento`. O histórico da Enfermagem usa a conclusão da triagem mesmo após o avanço administrativo. Na ficha médica, a confirmação de sessão ao voltar à aba precede a nova leitura. O rascunho permanece em memória e uma versão posterior é indicada se houver edições locais. O editor mostra valores persistidos sobrepostos e permite descartar o rascunho ou manter as edições para revisão e salvamento explícito. [Indicador da Recepção](src/services/reception-overview.js#L17) · [Histórico da Enfermagem](src/services/triage-reads.js#L18) · [Editor médico](../frontend/src/pages/MedicalRecord.jsx#L114)

### Arquivos e validação

- Banco e API. A migration, o [modelo](src/models/consultation.js), os [campos](src/services/consultation-fields.js), o [serviço](src/services/consultations.js) e o [router](src/http/consultations.js) são novos. [app.js](src/app.js) e [server.js](src/server.js) ligam a área médica à aplicação existente.
- Frontend. [Medical.jsx](../frontend/src/pages/Medical.jsx) e [MedicalRecord.jsx](../frontend/src/pages/MedicalRecord.jsx) integram as telas. Os novos [contratos de fila](../frontend/src/config/consultations.js) e [de rascunho](../frontend/src/pages/medical-record.js) definem parâmetros e payload. Foram atualizados [rotas](../frontend/src/config/navigation.js), [estilos](../frontend/src/styles/clinical.css), [cliente HTTP](../frontend/src/auth/api.js), [provedor](../frontend/src/auth/AuthProvider.jsx) e [controlador de sessão](../frontend/src/auth/session-controller.js).
- Testes. [Integração médica](tests/integration/consultations.integration.js) cobre migration, dados legados, privilégios, RBAC, fila, disputa pelo atendimento, idempotência, versão, autoria, retomada, revogação, rollback e integração com Recepção e Enfermagem. [package.json](package.json) inclui a suíte no comando de integração. [Teste de frontend](../frontend/tests/medical-record.test.js) cobre paginação e payload. [Teste Chrome](tests/integration/attendance-resume.browser.js#L356) exercita as três interfaces, valores persistidos, conflito após revalidação, retomada e ausência de armazenamento clínico na web.

Resultado em 10/12/2026. Passaram 42 testes unitários de backend, 123 integrações e testes de migration, 42 testes de frontend e cinco cenários no Chrome, totalizando 212. O novo cenário de navegador registrou a chegada pela Recepção, concluiu a triagem pela Enfermagem e iniciou, salvou, revalidou e retomou a ficha pela área médica com a API real. Também passaram o lint do frontend, o build de produção, a sintaxe JavaScript e a verificação de diff. O Node executou as suítes com `--test-isolation=none` devido à restrição do ambiente para iniciar processos filhos do test runner. O Chrome headless usou um perfil descartável.

#### Roteiro manual em Chrome e em ambiente de teste

1. Prepare a API e o frontend com contas sintéticas dos três perfis e um esquema de `rita_test` com as nove migrations. Use um cadastro sintético e registre sua chegada na Recepção.
2. Entre como profissional de Enfermagem, inicie a triagem pela fila, preencha queixa, categoria do fluxo comum, destino Sala de espera e uma medição decimal. Salve e confirme a conclusão da triagem.
3. Entre como médico, pesquise pelo nome ou prontuário, confirme a chegada e o horário da conclusão. Inicie a consulta, confirme que a autoria e a medição de Enfermagem aparecem em leitura e que a anamnese do médico começa vazia.
4. Preencha campos SOAP e uma data de retorno no padrão brasileiro. Salve, recarregue, entre novamente com a mesma conta e abra Continuar consulta. Confirme a recuperação dos valores. Edite em uma aba, salve outro valor em uma segunda sessão do mesmo médico e volte à primeira aba para verificar o conflito, o valor persistido e a preservação do rascunho.
5. Confira na Recepção a situação Em consulta e a contagem Em andamento. No histórico da Enfermagem, consulte a triagem concluída e confira que seus campos clínicos preservam os valores e a autoria.

### Limites e preparação da Entrega 6.2

Histórico médico definitivo, finalização, documentos demonstrativos e pedidos formalizados de exames pertencem à Entrega 6.2. Transferência, aditamento, emergência, prescrição, recomendações automatizadas e assinatura profissional certificada ficam fora da Entrega 6.1. Se houver necessidade de aferição médica estruturada, a proposta é uma coleta vinculada à consulta, com autoria, horário e unidade próprios. A integração com catálogo de CID exige proposta prévia, com fonte oficial, edição explicitamente armazenada e estratégia de atualização e compatibilidade entre CID-10 e CID-11.

A base de trabalho é `feature/backend-node`, no commit `e451965be266cb1570ff0e097f37ea6498d97837`. As alterações da entrega ficam na árvore de trabalho, com índice vazio. Toda aplicação de migrations nesta entrega ocorreu em esquemas descartáveis de `rita_test`. A consulta de status do esquema público de teste listou as nove migrations como pendentes.


## Entrega 6.2 — Finalização e histórico médico

A entrega encerra o fluxo operacional da Fase 6 no escopo acadêmico do Rita. A demonstração usa dados sintéticos. O encerramento é uma ação deliberada do médico responsável e a ficha concluída fica disponível em leitura no seu histórico.

### Fundamentação e CID-10

- O manual do PEC e-SUS APS, versão 5.6.5 consultada, fundamenta a organização SOAP e a conferência antes da finalização. Os arts. 85 e 87 do Código de Ética Médica fundamentam acesso restrito, legibilidade, autoria e cronologia. A exigência de motivo e conduta persistidos é uma decisão acadêmica do Rita. Diagnóstico, CID, exames, atestado, orientações e retorno são opcionais. [Manual do PEC](https://sisaps.saude.gov.br/sistemas/esusaps/docs/manual/PEC/) · [Atendimentos e finalização](https://sisaps.saude.gov.br/sistemas/esusaps/docs/manual/PEC/PEC_06_atendimentos/) · [Base conceitual](https://sisaps.saude.gov.br/sistemas/esusaps/docs/manual/PEC/PEC_00_base_conceitual/) · [Código de Ética Médica](https://sistemas.cfm.org.br/normas/arquivos/resolucoes/BR/2018/2217_2018.pdf)
- A Resolução CFM nº 2.381/2024 e a alteração do art. 3º pela nº 2.418/2024 foram consultadas como referência para a distinção entre o registro interno demonstrativo e a emissão de documentos médicos. A pauta de novembro de 2026 registra proposta de revogar a alteração. Na consulta de 10/12/2026 foi localizada a proposta publicada em pauta. O Rita armazena apenas os registros internos descritos abaixo. [Resolução nº 2.381/2024](https://sistemas.cfm.org.br/normas/arquivos/resolucoes/BR/2024/2381_2024.pdf) · [Resolução nº 2.418/2024](https://sistemas.cfm.org.br/normas/arquivos/resolucoes/BR/2024/2418_2024.pdf) · [Pauta do CFM](https://portal.cfm.org.br/sessoes-plenarias/11a-sessao-plenaria-ordinaria-do-cfm-gestao-2024-2029-24-25-26-e-27-de-novembro-de-2026/)
- O DATASUS publica o arquivo `CNVS_CID10_v2019.rar`. O navegador e a API oficiais da OMS disponibilizam a edição de 2019 em inglês. A orientação da OMS remete aos responsáveis pelas traduções para autorização de uso. As condições de redistribuição da edição brasileira e a integridade e codificação do arquivo para importação não foram confirmadas. A entrega mantém o campo manual opcional de CID-10 e a validação sintática da 6.1, sem catálogo, descrições automáticas ou substituição de códigos legados. [DATASUS e arquivo 2019](https://datasus.saude.gov.br/wp-content/zipupload/Arq_749332235/) · [CID-10 2019 da OMS](https://icd.who.int/browse10/2019/en) · [Versões da API da OMS](https://icd.who.int/docs/icd-api/SupportedClassifications/) · [Licenciamento da OMS](https://cdn.who.int/media/docs/default-source/publishing-policies/copyright/who-faq-licensing-icd-10.pdf)
- O Ministério da Saúde informa início previsto da utilização da CID-11 em janeiro de 2027. Uma futura importação deve validar autorização e versão da edição brasileira, fixar a origem e o hash do insumo, conferir codificação e acentos, identificar códigos de registro, gerar a base local de modo reproduzível e guardar sistema e edição por código. Códigos existentes precisam continuar legíveis na sua edição original. [Cronograma do Ministério da Saúde](https://www.gov.br/saude/pt-br/assuntos/noticias/2025/janeiro/11a-revisao-da-classificacao-internacional-de-doencas-sera-implementada-no-brasil-ate-2027)

### Modelo, documentos e encerramento

A [décima migration](migrations/20261210020000-finalize-consultations.js) acrescenta `consultations.finalized_at`, `consultations.finalized_by` e `attendances.finalized_at`. Os horários usam `TIMESTAMPTZ`. A situação deriva de `attendances.status`. O encerramento usa o mesmo instante nos dois registros. Consultas em andamento e atendimentos legados recebem colunas nulas. A migration protege os vínculos e os campos controlados pelo servidor, cria índices por autor e conclusão e recusa reversão depois de registrar dados novos protegidos. As nove migrations anteriores continuam intactas.

A solicitação de exames reaproveita `requestedExams` como texto agrupado do plano, até 2.000 caracteres. A consulta original fornece o autor e a coluna `exam_requested_at` guarda o primeiro registro do item atual. Solicitações legadas são exibidas com a indicação de que não possuem horário próprio. O atestado demonstrativo tem um único intervalo opcional por consulta, com `certificateFrom` e `certificateTo` em datas civis, e `certificate_recorded_at` gerado no servidor. As duas datas são registradas ou limpas juntas. O intervalo termina no mesmo dia ou depois do início. A resposta de detalhe identifica os dois tipos no objeto `documents`, com autor e horário quando disponíveis. A referência ao atendimento e ao médico evita duplicar cadastro e conteúdo SOAP. A ficha identifica o atestado como demonstrativo e sem validade jurídica. O fluxo é interno, sem arquivo para impressão, assinatura, CID em documento para terceiros ou emissão externa.

O serviço bloqueia conta, sessão, atendimento e consulta nessa ordem, relê permissões, autoria e versão e grava a conclusão, a mudança para `finalizado` e a auditoria na mesma transação. O banco confere o vínculo no commit e impede salvar alterações clínicas junto à finalização. A auditoria registra a operação, os dois IDs, o ator, o horário e os nomes dos campos, com acesso de inserção por coluna para a aplicação. Repetir a finalização pelo responsável com a versão imediatamente anterior ou atual retorna o registro já concluído. Uma versão anterior a essas ou uma alteração em ficha finalizada recebe conflito. [Serviço de encerramento](src/services/consultations.js#L216) · [Modelo da consulta](src/models/consultation.js)

### API, histórico e indicadores

| Operação | Contrato da Entrega 6.2 |
| --- | --- |
| `POST /api/consultations/:id/finalize` | Recebe somente `{ version }`. Retorna `200` com ficha concluída. Exige sessão, origem, CSRF, identificação, leitura, resumo de triagem, histórico e finalização. Registro alheio retorna `404`; versão incompatível, `409`; motivo ou conduta ausente, `422`. |
| `GET /api/consultations/history` | Lista somente consultas concluídas pelo médico autenticado, com permissão de histórico. Aceita `q`, `from`, `to`, `page` e `limit`. O período é inclusivo em datas civis de São Paulo. O limite padrão é 20 e o máximo 50. Ordena por conclusão e UUID decrescentes e retorna identificação mínima, início, conclusão, prontuário, responsável e situação. |
| `GET /api/consultations/overview` | Retorna `operationalDate`, `awaiting`, `inConsultation`, `completedToday` e `recentCompletions`. Os totais são coletivos e as oito conclusões recentes são do próprio médico. Exige permissões de fila e histórico. |
| `GET /api/consultations/:id` e `PATCH /api/consultations/:id` | O detalhe inclui finalização e documentos com a triagem original. Para ficha concluída, a leitura exige também permissão de histórico. O PATCH aceita as datas do atestado e devolve `409` para ficha já concluída. |

O encerramento retira o atendimento da fila, mantém a ficha no histórico médico autorizado e libera uma nova chegada do paciente. Na Recepção, `Em andamento agora` diminui e `Atendimentos concluídos` continua como total histórico, agora com rótulo explícito. A Medicina conta as conclusões de hoje pelo horário de finalização e pelo dia de `America/Sao_Paulo`, com ativos anteriores ainda na fila. O histórico da Enfermagem continua consultando a triagem pela sua conclusão e autoria originais. [Rotas](src/http/consultations.js) · [Consultas de histórico e painel](src/services/consultation-reads.js) · [Visão Geral da Recepção](../frontend/src/pages/Reception.jsx)

### Revisão preventiva e validação

- **Dados e formatação.** O editor usa datas civis em português para retorno e atestado e conserva o ISO no contrato. Chegada, início e conclusão são exibidos no horário de São Paulo em 24 horas. Os campos da triagem exibem unidades, decimais brasileiros e precisão preservada na origem. Textos mantêm acentos e quebras de linha internas. As mensagens indicam o campo inválido em português. Removeram-se limites de digitação que poderiam cortar uma colagem antes da validação do servidor. Abrir a ficha ou alternar o modo de exibição preserva a versão e os valores.
- **Interface.** A ficha de leitura usa as mesmas seções SOAP, com autoria, conclusão e documentos internos. O botão de finalizar exige rascunho salvo e confirmação explícita. O histórico tem estado vazio, carregamento, erro com nova tentativa, filtro de período e paginação. A visão geral apresenta os totais somente após leitura bem-sucedida. O Chrome percorreu a ficha em desktop de 1.366 px e largura móvel de 390 px, com checagem de largura da fila e da ficha e dos estados editável e concluído.
- **Segurança.** A revisão confirmou rotas estáticas antes do UUID, filtros e payloads estritos, parâmetros SQL vinculados, projeções mínimas, proteção por origem, CSRF e sessão, validação transacional do perfil, privilégio de auditoria restrito e consultas por autoria. O Chrome verificou preservação do formulário durante revalidação e ausência de conteúdo clínico no armazenamento web. As dependências permanecem as mesmas. O resultado do `npm audit` foi zero ocorrências nos dois projetos. O advisory moderado de `uuid@8.3.2` continua registrado abaixo.

#### Arquivos

- Novos. [Décima migration](migrations/20261210020000-finalize-consultations.js) e [serviço de leitura](src/services/consultation-reads.js).
- Backend atualizado. [Rotas](src/http/consultations.js), [modelo](src/models/consultation.js), [campos](src/services/consultation-fields.js) e [serviço clínico](src/services/consultations.js).
- Frontend atualizado. [Visão geral, fila e histórico](../frontend/src/pages/Medical.jsx), [ficha](../frontend/src/pages/MedicalRecord.jsx), [Recepção](../frontend/src/pages/Reception.jsx), [datas e rascunho](../frontend/src/pages/medical-record.js), [contratos da interface](../frontend/src/config/consultations.js) e [navegação](../frontend/src/config/navigation.js).
- Validação atualizada. [Integração médica](tests/integration/consultations.integration.js), [cenários Chrome](tests/integration/attendance-resume.browser.js) e [testes do editor](../frontend/tests/medical-record.test.js).

Em 10/12/2026 passaram 42 testes unitários de backend, 127 testes de integração e migrations, 43 de frontend e cinco cenários no Chrome, totalizando 217. O cenário completo usa a API real e a interface da Recepção, da Enfermagem e da Medicina. A integração verificou a reversão vazia, a compatibilidade com registros legados, concorrência, repetição, revogação, alteração de perfil, rollback, imutabilidade, histórico e limites do dia operacional. Lint do frontend, build de produção, sintaxe JavaScript e diff passaram. Foram usados somente esquemas descartáveis de `rita_test` e dados sintéticos.

#### Roteiro manual

1. No ambiente de teste, cadastre uma pessoa sintética na Recepção e registre sua chegada. Na Enfermagem, inicie, salve e conclua sua triagem para consulta.
2. Na fila médica, inicie a consulta e confirme a origem e unidade das medições da triagem. Preencha motivo e conduta, acrescente uma solicitação, as duas datas do atestado demonstrativo e uma indicação de retorno. Salve e recarregue.
3. Edite em outra sessão para verificar o aviso de conflito. Na ficha com a versão atual, confira que as edições pendentes bloqueiam a finalização. Salve, acione Finalizar atendimento e confirme.
4. Confira a saída da fila, os indicadores médicos, a pesquisa por período no histórico e a leitura do SOAP, da triagem e dos registros vinculados. Verifique na Recepção o estado Finalizado e na Enfermagem a triagem concluída. Tente abrir a ficha com outro médico e com os demais perfis.
5. Repita a abertura da ficha e do histórico em largura móvel e confira as datas, os botões de confirmação e a navegação.

A base Git é `feature/backend-node` em `f0c2847cdf738ffdcb203168f210e5f4cc87c222`. As alterações estão na árvore de trabalho, com índice vazio. A validação manual da responsável permanece pendente antes de versionar. A fase atende ao fluxo operacional acadêmico previsto. A verificação de catálogo, as versões futuras da CID, aferição médica estruturada, prescrição, assinatura, documentos reais e fluxos clínicos estendidos ficam fora da entrega.

## Dependências

A adoção do Umzug retirou a cadeia do Sequelize CLI que incluía `js-beautify`, `glob` e `minimatch`. [Umzug 3.8.3](https://github.com/sequelize/umzug/releases/tag/v3.8.3)

O Sequelize **6.37.8** depende de `uuid@8.3.2`, afetado pelo aviso moderado GHSA-w5hq-g745-h8pq. A falha envolve `v3`, `v5` e `v6` com um buffer de saída fornecido pelo chamador. Os caminhos avaliados do Sequelize usam `v1` e `v4`. O projeto mantém temporariamente a resolução do Sequelize sem override. Antes da implantação, reavalie as dependências de produção e desenvolvimento e as correções disponíveis. [Aviso de segurança do uuid](https://github.com/uuidjs/uuid/security/advisories/GHSA-w5hq-g745-h8pq)

## Segurança e escopo atual

- O Helmet aplica cabeçalhos de segurança, incluindo CSP, `X-Content-Type-Options` e `X-Frame-Options`. HSTS e a diretiva CSP `upgrade-insecure-requests` são habilitados em `NODE_ENV=production`. A execução local usa HTTP e a terminação TLS fica para a implantação.
- O Express omite `X-Powered-By` e limita o parser JSON a 100 KiB.
- As respostas de erro e os diagnósticos HTTP usam mensagens controladas. O middleware evita devolver ou registrar corpos de requisição e detalhes da exceção original.
- O backend autentica contas ativas, limita o acesso às rotas de sessão e oferece os middlewares de autorização. A aplicação das permissões aos endpoints de negócio e a integração com o frontend ficam para etapas futuras.


## Entrega 7.1 — Estoque e fornecedores

### Referências e revisão do protótipo

- A Receita Federal mantém os CNPJs numéricos já emitidos e documenta o formato alfanumérico de 14 posições. Os dois formatos são aceitos pelo Rita. [Programa CNPJ Alfanumérico](https://www.gov.br/receitafederal/pt-br/acesso-a-informacao/acoes-e-programas/programas-e-atividades/cnpj-alfanumerico) · [IN RFB nº 2.229/2024](https://normas.receita.fazenda.gov.br/sijut2consulta/link.action?idAto=141102) · [Retificação no DOU](https://pesquisa.in.gov.br/imprensa/servlet/INPDFViewer?captchafield=firstAccess&data=25%2F10%2F2024&jornal=515&pagina=28#page=1)
- O manual técnico define 12 caracteres de identificação, dois DVs numéricos e cálculo em duas etapas por módulo 11. Cada caractere vale seu código ASCII menos 48, com pesos cíclicos de 2 a 9 da direita para a esquerda. O segundo cálculo inclui o primeiro DV. A entrada aceita formato compacto ou pontuação de apresentação, conserva os zeros iniciais e padroniza as letras em maiúsculas. A validação é matemática e sintática. Existência, titularidade e regularidade fiscal dependem de verificação própria. O Rita não consulta CNPJ ou CEP externamente. [Documentação técnica](https://www.gov.br/receitafederal/pt-br/centrais-de-conteudo/publicacoes/documentos-tecnicos/cnpj) · [Manual de cálculo](https://www.gov.br/receitafederal/pt-br/centrais-de-conteudo/publicacoes/documentos-tecnicos/cnpj/manual-dv-cnpj.pdf) · [Implementação](src/services/inventory-fields.js#L28)
- As referências locais de Estoque, Fornecedores e seus formulários já previam pesquisa, filtros, tabelas, navegação e ações. Os dados e controles dependiam de propriedades ainda desconectadas da API. No estoque, o seletor de unidades não tinha valores definidos, e localização, saldo e validade dependiam de movimentações. O formulário do fornecedor juntava número e complemento e juntava município e UF. Foram usados campos separados para validação e filtro. O protótipo já delimitava fornecedores como empresas, coerente com pessoas jurídicas brasileiras. A análise também examinou as permissões, os padrões de usuários e pacientes, o layout compartilhado e as grants das migrations anteriores. [Listagens](../frontend/src/pages/Admin.jsx#L64) · [Formulários e detalhes](../frontend/src/pages/AdminForms.jsx#L14) · [Movimentação prevista](../frontend/src/pages/AdminMovement.jsx) · [Permissões](src/config/permissions.js#L36)

### Modelo e integridade

Fornecedor e item são cadastros independentes. Ambos têm UUID primário, revisão UUID e criação e atualização em `TIMESTAMPTZ` gerados pelo servidor. A situação interna é obrigatória e inicia em `ativo`. A mudança para `inativo` preserva a identidade, a unicidade e os vínculos futuros. Pessoa de contato e observações de fornecedor ficaram fora da modelagem desta entrega por decisão de escopo. Os canais institucionais e o endereço podem ser informados conforme conhecidos. [DDL](migrations/20261210030000-create-inventory-catalog.js#L20)

| Entidade | Campo | Tipo PostgreSQL e regra |
| --- | --- | --- |
| Fornecedor | Razão social | `VARCHAR(160)` obrigatório, texto com acentos preservados |
| Fornecedor | Nome fantasia e logradouro | `VARCHAR(160)` cada, opcionais |
| Fornecedor | CNPJ | `VARCHAR(14)` obrigatório, único e canônico. O banco verifica a forma e a API verifica os DVs |
| Fornecedor | Telefone, e-mail e CEP | `VARCHAR(11)`, `VARCHAR(254)` e `VARCHAR(8)`, opcionais. Telefone nacional com DDD, domínio do e-mail em minúsculas e CEP com oito dígitos |
| Fornecedor | Número, complemento, bairro e município | `VARCHAR(20)` para número e `VARCHAR(100)` para os demais, opcionais |
| Fornecedor | UF | `VARCHAR(2)` opcional, uma das 27 siglas |
| Item | Código interno | `VARCHAR(32)` obrigatório, único, letras ASCII, dígitos, ponto, sublinhado e hífen. A primeira posição é alfanumérica. Normalizado em maiúsculas e imutável após o cadastro |
| Item | Nome e descrição | `VARCHAR(160)` obrigatório e `VARCHAR(500)` opcional |
| Item | Categoria e unidade | `TEXT` obrigatório para ambos, com opções fechadas |
| Item | Estoque mínimo | `NUMERIC` opcional, não negativo, até nove dígitos inteiros e três decimais. `NULL` indica ausência, e `0` indica um mínimo explicitamente definido |
| Item | Controle lote e validade | `TEXT` obrigatório, padrão `nenhum`. Mantém as opções `lote`, `validade` e `lote_validade` do protótipo |
| Ambos | Situação interna | `TEXT` obrigatório, `ativo` ou `inativo` |

Reutilizaram-se as categorias medicamento, insumo e material. A lista inicial de unidades é uma decisão acadêmica. Unidade, caixa, pacote, frasco e ampola exigem mínimo inteiro. Quilograma, grama, litro, mililitro e metro aceitam frações. A API recebe e devolve o mínimo como string decimal com ponto. O frontend exibe vírgula e aceita ponto ou vírgula sem separador de milhar. O `NUMERIC` usa restrições de faixa e escala explícitas para recusar excesso de precisão antes de qualquer arredondamento. O mínimo é parâmetro do catálogo. A situação cadastral registra disponibilidade no Rita. [Opções](../frontend/src/config/administration.js#L8) · [Validação](src/services/inventory-fields.js#L79) · [Formulário e decimal](../frontend/src/pages/inventory-fields.js#L14)

A migration é a décima primeira. Chaves únicas garantem concorrência para CNPJ e código. Os índices atendem ordenação por nome/UUID e filtros por UF ou categoria. A busca textual é por trecho literal sem distinção de maiúsculas e minúsculas. A pesquisa com acentos segue a grafia do texto cadastrado. A reversão usa bloqueio exclusivo, recusa registros ou eventos existentes e aplica `DROP RESTRICT` em esquema vazio. [Índices, grants e reversão](migrations/20261210030000-create-inventory-catalog.js#L45)

### API, autorização e auditoria

| Operação | Fornecedores | Itens | Resposta |
| --- | --- | --- | --- |
| Listar | `GET /api/suppliers` | `GET /api/stock-items` | `200 { items, page, limit, total }` |
| Consultar | `GET /api/suppliers/:id` | `GET /api/stock-items/:id` | `200` com detalhe, revisão e datas |
| Cadastrar | `POST /api/suppliers` | `POST /api/stock-items` | `201` com registro e `Location` |
| Atualizar | `PATCH /api/suppliers/:id` | `PATCH /api/stock-items/:id` | `200` com registro atual |

A lista aceita `q`, `situacao`, `page` e `limit`. Fornecedores aceitam também `uf` e `municipio`. Itens aceitam `categoria` e `unidade`. Os padrões são página 1 e 20 por página, com limites de 10.000 páginas e 50 registros por página. Ordena por razão social ou nome, com desempate por UUID. A pesquisa usa razão social, nome fantasia e CNPJ em fornecedores, e nome e código em itens. As respostas usam projeções explícitas. A listagem concentra os campos exibidos, e os detalhes incluem endereço ou parâmetros completos do item. [Consultas](src/services/inventory.js#L39)

O `PATCH` exige `expectedRevision` obtida no detalhe e pelo menos um campo editável. Campos omitidos ficam preservados e `null` limpa um campo opcional. Erros incluem `400` para identificador, paginação ou estrutura inválida, `401` para sessão inválida, `403` para acesso, origem ou CSRF recusado, `404` para cadastro inexistente, `409` para duplicidade ou revisão obsoleta, `415` para escrita sem JSON e `422` para valor inválido. Falhas de infraestrutura seguem as respostas sanitizadas da aplicação. [Router](src/http/inventory.js#L8) · [Escrita e conflito](src/services/inventory.js#L101)

Cada método exige a permissão correspondente de `fornecedores` ou `estoque.itens`. As seis permissões já pertenciam apenas ao perfil admin. A API revalida conta e sessão dentro da transação de leitura ou escrita. Em gravações exige origem autorizada e CSRF. O banco concede leitura e escrita cadastral restrita por coluna e somente inserção nas colunas permitidas da auditoria. Exclusão definitiva, truncamento e leitura da auditoria são vedados à aplicação. A gravação e o evento usam a mesma transação. O evento contém UUID do registro, ator, horário, operação e os nomes dos campos alterados. Um PATCH sem alteração efetiva conserva a revisão e não gera evento. [Permissões](src/config/permissions.js#L36) · [Sessão transacional](src/services/inventory.js#L23) · [Auditoria e privilégios](migrations/20261210030000-create-inventory-catalog.js#L65)

### Integração e revisão preventiva

Fornecedores e Estoque usam os componentes administrativos, cores, estados vazios, filtros e tabelas do Rita. A ficha de fornecedor ganhou consulta de detalhes. Ambas as telas consultam a API ao entrar, após revalidar a sessão ao retornar à aba e ao pedir atualização. Após gravar, abrem o detalhe persistido. A interface mostra CNPJ, telefone, CEP e horários no formato brasileiro e preserva o código interno em edição. Os rascunhos ficam em memória. A revalidação conserva os valores e a ocorrência de conflito apresenta um acesso à versão mais recente em outra aba. As leituras de atualização dispensam renovação de atividade. [Listas e filtros](../frontend/src/pages/AdminForms.jsx#L79) · [Detalhe, edição e retorno à aba](../frontend/src/pages/AdminForms.jsx#L116) · [Sessão](../frontend/src/auth/session-controller.js#L239)

A revisão verificou máscaras, valores vazios, limites decimais, código imutável, acentos, rótulos, navegação, rolagem, mensagens em português e uso do layout compartilhado em desktop e 390 px. Estoque passou a exibir o catálogo e informa a dependência de saldos, lotes, validade e localização. A ação de iniciar uma movimentação saiu das listagens e dos detalhes. A revisão de segurança verificou a matriz dos quatro perfis, dados expostos, validação estrita, origem, CSRF, permissões do papel PostgreSQL, auditoria e concorrência. [Tela administrativa](../frontend/src/pages/Admin.jsx#L64) · [Integração](tests/integration/inventory.integration.js#L28) · [Chrome](tests/fixtures/inventory-browser.js#L3)

### Arquivos da entrega

- Novos no backend. [Décima primeira migration](migrations/20261210030000-create-inventory-catalog.js), [router](src/http/inventory.js), [campos e catálogos](src/services/inventory-fields.js), [serviço](src/services/inventory.js), [integração](tests/integration/inventory.integration.js) e [cenários Chrome](tests/fixtures/inventory-browser.js).
- Alterados no backend. [Aplicação](src/app.js), [servidor](src/server.js), [comando de integração](package.json), [executor Chrome](tests/integration/attendance-resume.browser.js) e este relatório.
- Novos no frontend. [Formatação e payload](../frontend/src/pages/inventory-fields.js) e [testes](../frontend/tests/inventory-fields.test.js).
- Alterados no frontend. [Listagens](../frontend/src/pages/Admin.jsx), [formulários e detalhes](../frontend/src/pages/AdminForms.jsx), [leitura revalidada](../frontend/src/pages/useAttendanceRead.js), [campos compartilhados](../frontend/src/components/UI.jsx), [opções](../frontend/src/config/administration.js), [rotas](../frontend/src/config/routes.jsx), [navegação](../frontend/src/config/navigation.js), [cliente API](../frontend/src/auth/api.js), [provedor de sessão](../frontend/src/auth/AuthProvider.jsx) e [controlador de sessão](../frontend/src/auth/session-controller.js).

### Verificação e roteiro manual

Em 10/12/2026 passaram **232 testes**. Foram 42 testes unitários de backend, 138 testes de integração e migrations, 45 testes de frontend e sete cenários em Chrome. Os 217 testes anteriores estão incluídos. Os dois cenários novos abriram e editaram fornecedores e itens com a API real em 1366 px e 390 px. Também verificaram recarga, recusa aos três perfis assistenciais, preservação de rascunho na revalidação e ausência de dados cadastrais no armazenamento do navegador. A integração verificou concorrência, rollback de gravação e auditoria, privilégios e reversão em esquema vazio e preenchido. Lint, build de produção, sintaxe JavaScript e verificação do diff passaram. Os testes de banco usaram esquemas descartáveis de `rita_test` e dados sintéticos. O Chrome headless usou um perfil descartável fora da restrição que impedia sua inicialização. A validação manual da responsável permanece pendente. [Integração](tests/integration/inventory.integration.js) · [Cenários Chrome](tests/integration/attendance-resume.browser.js#L653)

1. Abra o Chrome com o frontend e a API de teste, as onze migrations em esquema descartável de `rita_test` e contas sintéticas para os quatro perfis.
2. Como admin, cadastre fornecedores sintéticos com `00.000.001/0000-55` e o exemplo oficial `12.ABC.345/01DE-35`. Confirme a apresentação, tente um DV errado e repita um CNPJ com outra capitalização ou sem pontuação. Pesquise pelo CNPJ e filtre por município, UF e situação. Edite e limpe um contato. Recarregue o detalhe e confira os dados.
3. Cadastre um item em kg com mínimo `0,125`. Confirme a busca por nome e código, os filtros, a apresentação do mínimo e a ausência de saldo. Tente um negativo, quatro casas decimais e uma fração em unidade indivisível. Edite para zero, depois limpe o mínimo e confira a diferença no detalhe.
4. Abra um cadastro em duas sessões administrativas. Inicie um rascunho em uma sessão e salve uma alteração pela outra. Volte à aba do rascunho e confirme a indicação de conflito. Verifique que o rascunho foi preservado e que o salvamento obsoleto é recusado. Repita navegação, consulta e edição em largura móvel.
5. Como Recepção, Enfermagem e Medicina, abra os endereços administrativos diretamente e confirme a recusa. Verifique o estado vazio com filtro sem correspondência e use Atualizar lista após voltar ao cadastro.

### Limites e preparação para a Entrega 7.2

A Entrega 7.2 deverá definir lotes, locais, saldos, movimentações e o vínculo entre entradas e fornecedores. Antes de permitir uma mudança de situação ou unidade com movimentações existentes, a transação deverá verificar lotes ativos, saldo físico e disponível, reservas e operações pendentes conforme as regras então definidas. A desativação deverá impedir novos lançamentos incompatíveis preservando as referências históricas. A reativação deverá verificar a configuração de unidade, lote e validade aplicável. Compras, faturamento, gestão financeira, consultas fiscais externas e análise de conformidade regulatória integral ficam fora do escopo acadêmico desta entrega.

A branch é `feature/backend-node` e o HEAD é `5cc053cc6059463fc214850242526e1a47d1fca6`. A implementação está na árvore de trabalho com índice vazio. O Git registra 24 commits alcançáveis no repositório e 19 após `d4e8dba`, a base técnica do frontend. Nenhum commit, merge ou push foi feito nesta entrega. A validação manual da responsável precede o próximo commit.


## Entrega 7.2 — Lotes, saldos e movimentações

### Referências e escopo

- O FAQ da BNAFAR separa posição de estoque e saída por movimentação ou perda. A Portaria GM/MS nº 5.713, de 9/12/2024, publicada no DOU de 17/12/2024, inclui identificação, lote, validade, quantidade e motivo da saída nos modelos federais. O portal de legislação da BNAFAR e o FAQ atualizado continuam referenciando esse ato para os registros descritos. O Rita aplica esses princípios à rastreabilidade administrativa de uma unidade acadêmica. O sistema mantém contratos próprios e não transmite dados ao SUS. [FAQ da BNAFAR](https://www.gov.br/saude/pt-br/composicao/sectics/daf/bnafar/faq/faq/quais-sao-os-registros-que) · [Texto publicado no DOU](https://ses.sp.bvs.br/wp-content/uploads/2024/12/U_PT-MS-GM-5713_091224.pdf#page=1) · [Legislação BNAFAR](https://www.gov.br/saude/pt-br/composicao/sectics/daf/bnafar/legislacao)
- O portal do Hórus e o FAQ do Módulo Básico descrevem a localização física de armazenamento e o departamento consumidor como conceitos distintos. São referências funcionais do Hórus. A portaria prevê a transição para o e-SUS AF. O projeto reutiliza a distinção entre armazenamento e consumo para os fluxos internos. [Sistema Hórus](https://www.gov.br/saude/pt-br/composicao/sectics/daf/horus) · [FAQ do Módulo Básico](https://www.gov.br/saude/pt-br/composicao/sectics/daf/horus/modulo-basico/faq/)
- As telas de Estoque e Movimentações e as imagens locais do protótipo já previam tipo, produto, quantidade, origem, destino, fornecedor, lote, validade, setor consumidor e referência. Os seletores de origem e destino não nomeavam locais operacionais. A entrega interpreta esses seletores como dois locais controlados da mesma unidade, `Estoque principal` e `Estoque de apoio`. A migration insere somente esses locais. Os quatro setores existentes podem receber saídas para consumo. Seus nomes não criam estoques paralelos. Ajuste aparece apenas no protótipo anterior e fica para um fluxo posterior de correção formal. [Formulário](../frontend/src/pages/AdminMovement.jsx) · [Opções](../frontend/src/config/administration.js)

### Modelo, identidade e consistência

A décima segunda migration usa SQL pela conexão Sequelize existente. Mantém as chaves, permissões e entidades do catálogo. [Migration](migrations/20261210040000-create-stock-movements.js) · [Catálogo da Entrega 7.1](migrations/20261210030000-create-inventory-catalog.js)

| Estrutura | Campos e restrições principais |
| --- | --- |
| `stock_locations` | UUID, código e nome únicos. Duas localizações controladas. Leitura pelo papel de aplicação |
| `stock_lots` | UUID, item obrigatório com FK restritiva, número opcional de até 80 caracteres, validade `DATE` e criação `TIMESTAMPTZ`. Chave composta item e UUID garante a correspondência no movimento |
| `stock_movements` | UUID, tipo, item, lote, unidade confirmada, quantidade `NUMERIC`, local de origem e/ou destino, fornecedor de entrada, motivo, setor, referência de até 100 caracteres, observação de até 500, ator e horário `TIMESTAMPTZ`. FKs restritivas e CHECKs por operação. Chave única de reenvio por ator |
| `stock_positions` | View que calcula quantidade física e disponível por item, lote e local com as contribuições dos movimentos |
| `stock_movement_events` | Marcador privado obrigatório, com FK e PK do movimento. Ator, horário, tipo, quantidade, locais e motivo permanecem no movimento imutável |

Para item que controla número, a identidade é item mais número de lote. O número preserva grafia e zeros, com espaços das extremidades removidos. O mesmo número no mesmo item exige a mesma validade. O mesmo número em itens diferentes pode ser usado. Controle apenas de validade agrupa por item e data. Sem controle, existe um agrupamento por item com número e validade nulos. Os dois índices únicos também protegem inserções simultâneas. Lote e validade ficam fixos após a entrada e a conta da aplicação tem somente inserção e leitura de lotes. [Lotes e índices](migrations/20261210040000-create-stock-movements.js#L17)

A convenção acadêmica considera vencido o lote cuja data civil é anterior ao dia operacional em `America/Sao_Paulo`. O lote com validade no próprio dia ainda está elegível para as operações normais do sistema. A validade é armazenada como `DATE` e devolvida em `AAAA-MM-DD`, independentemente do fuso do navegador. Essa convenção define a elegibilidade administrativa no Rita. A aptidão de um material para uso real exige critérios próprios. [Validação no banco](migrations/20261210040000-create-stock-movements.js#L87)

O saldo físico soma entradas e entradas por transferência e subtrai saídas e origens de transferência. São duas contribuições da mesma linha no histórico. O disponível exclui quantidade física vencida. A passagem do tempo muda a elegibilidade e conserva a quantidade física. Uma posição nunca movimentada fica ausente. Posições movimentadas e esgotadas conservam o zero calculado. A soma usa `NUMERIC` e retorna texto decimal exato. Cada movimento exige quantidade maior que zero, com até nove dígitos inteiros e três casas decimais. As unidades indivisíveis exigem valores inteiros, e a API recusa excesso de precisão antes de gravar. A view evita sincronização de uma segunda fonte de saldo e é proporcional ao volume acadêmico. [Posições derivadas](migrations/20261210040000-create-stock-movements.js#L73) · [Totais do catálogo](src/services/inventory.js)

### Operações, API e segurança

| Operação | Campos específicos e regra |
| --- | --- |
| Entrada | Destino, fornecedor ativo e metadados exigidos pelo item. Cria ou reutiliza o lote compatível e recusa vencidos |
| Saída para consumo | Origem, agrupamento e setor consumidor. Exige saldo suficiente e elegibilidade |
| Baixa administrativa | Origem, agrupamento, motivo de perda, avaria ou vencimento e justificativa. A baixa por vencimento exige data já vencida |
| Transferência | Origem e destino distintos, mesmo item e lote, quantidade disponível. Uma operação conserva o total físico da unidade |

A ordem de bloqueios é conta, sessão, item e, na entrada, fornecedor. O item serializa operações concorrentes sobre seus lotes e saldos. A própria inserção aciona as verificações de saldo, lote, estoque ativo e fornecedor. O banco exige `READ COMMITTED` para que a consulta após o bloqueio veja a operação concorrente já confirmada. A alteração de unidade ou controle de lote e validade é bloqueada após a primeira movimentação. A inativação de item exige saldo físico zerado. A inativação de fornecedor preserva entradas anteriores. A autoria fica vinculada por UUID. O detalhe consulta os nomes atualmente cadastrados. [Bloqueios e validações](migrations/20261210040000-create-stock-movements.js#L87) · [Serviço](src/services/stock-movements.js)

A confirmação usa UUID `chave` por ator e a impressão SHA-256 dos campos normalizados. O mesmo pedido retorna a movimentação existente. Uma chave reaproveitada com conteúdo diferente retorna conflito. O frontend conserva a confirmação e a chave em memória se a resposta for inconclusiva. Depois de fechar ou recarregar a página, consulte o histórico antes de iniciar outro registro. Movimentação e marcador de auditoria nascem na mesma transação. O papel de aplicação pode consultar o histórico e inserir as colunas fornecidas pelo serviço. Não pode ler a auditoria nem alterar ou apagar movimentos. A reversão recusa esquemas com lotes ou movimentos registrados. [Idempotência](src/services/stock-movements.js#L128) · [Auditoria, grants e reversão](migrations/20261210040000-create-stock-movements.js)

| Endpoint | Contrato |
| --- | --- |
| `GET /api/stock/locations` | Lista os locais controlados |
| `GET /api/stock/lots` | Lotes por `q`, `itemId`, `page` e `limit` |
| `GET /api/stock/positions` | Posições por `q`, `itemId`, `localId`, `loteId`, `comSaldo=1`, `page` e `limit` |
| `GET /api/stock/movements` | Histórico por `q`, `itemId`, `localId`, `tipo`, `dataInicial`, `dataFinal`, `page` e `limit` |
| `GET /api/stock/movements/:id` | Detalhe com responsável, fornecedores e locais aplicáveis, motivo e referência |
| `POST /api/stock/movements/{entrada,saida,transferencia}` | Exige `itemId`, `quantidade` como texto decimal, `unidadeEsperada` e `chave`. Aceita `referencia` e `observacao`. Usa `localOrigemId`, `localDestinoId`, `loteId`, `fornecedorId`, `numeroLote`, `validade`, `motivoSaida` e `setorConsumidor` conforme a operação. Retorna `201` ao criar, `200` ao repetir e `409` para conflitos de operação |
| `GET /api/stock-items[/:id]?saldos=1` | Acrescenta `saldoFisico`, `saldoDisponivel` e `validadeMaisProxima`. O contrato sem a opção permanece válido |

Os resultados paginados têm `items`, `total`, `page` e `limit`. A página padrão tem 20 itens e o limite é 50. As listas usam desempate estável por UUID. O período do histórico refere-se a datas operacionais civis com ambos os dias inclusos. A pesquisa é por trecho literal do nome, código e número do lote, conforme o recurso. O histórico também pesquisa a referência. O middleware aplica as permissões existentes do catálogo e das movimentações. A autenticação exige sessão válida e revalidada na transação. Escritas exigem origem permitida e CSRF. Os três perfis assistenciais são recusados. [Router](src/http/stock.js) · [Permissões](src/config/permissions.js#L36) · [Consultas paginadas](src/services/stock-movements.js#L179)

### Interface e verificação

Estoque mostra totais e posição por local, lote e validade. As movimentações usam o formulário do protótipo, revisão em duas etapas e histórico pesquisável com detalhe. As consultas atualizam na abertura, na revalidação ao voltar à aba e pelos controles de atualização. Os valores não salvos ficam em memória. Datas e horas aparecem em português em formato de 24 horas, com quantidades em vírgula decimal e unidades explícitas. A revisão avaliou estados de carregamento e indisponibilidade, zero, lote ausente, navegação e largura móvel. [Catálogo](../frontend/src/pages/AdminForms.jsx) · [Histórico e posições](../frontend/src/pages/AdminStockRead.jsx) · [Formulário e confirmação](../frontend/src/pages/AdminMovement.jsx)

Em 10/12/2026 passaram **246 testes**, com 191 no backend, 46 no frontend e nove cenários no Chrome. Os 232 testes anteriores foram preservados. A integração confirmou reversão vazia e protegida, precisão, validade inclusiva do dia operacional, saldos após vencimento, concorrência, idempotência, autorização, revogação, privilégios e rollback diante de falha na auditoria. Os dois cenários novos no Chrome usaram a API real, em 1366 px e 390 px, para cadastrar fornecedor e item, registrar entrada, transferir, recusar saldo insuficiente, registrar saída e consultar saldos e histórico após recarga. Também verificaram preservação do formulário ao retornar à aba e ausência de dados cadastrais no armazenamento web. Lint, build de produção, sintaxe JavaScript e verificação de diff passaram. As verificações de banco usaram apenas esquemas descartáveis de `rita_test`, com dados sintéticos. A validação manual da responsável está pendente. [Integração](tests/integration/stock.integration.js) · [Chrome](tests/fixtures/stock-browser.js)

#### Roteiro manual

Após as suítes, uma consulta somente de leitura em `rita_test` confirmou zero esquemas de teste, objetos de estoque ou funções residuais. As doze migrations seguem pendentes no esquema público de teste.

1. Abra a API e o frontend com contas sintéticas em um esquema descartável de `rita_test`. Cadastre um fornecedor e um material administrativo em kg com controle de lote e validade.
2. No Estoque, confira que o item recém-cadastrado ainda não tem posição. Registre entrada de `10,125 kg` no Estoque principal para o lote `LT-001` com validade futura. Confirme o fornecedor, os saldos e a data civil no detalhe.
3. Transfira `3,125 kg` para o Estoque de apoio. Confirme o mesmo lote e total físico de `10,125 kg`. Tente retirar `4 kg` do apoio para consumo e confira a recusa por saldo insuficiente. Registre `0,125 kg` para consumo da Administração. Confira `7 kg` no principal, `3 kg` no apoio e `10 kg` de total físico.
4. Pesquise o material no histórico e filtre pelo tipo, período e local. Abra o detalhe, recarregue e confira a autoria e os vínculos. Inicie outro registro, troque de aba e confira a preservação do formulário.
5. Tente editar a unidade ou o controle após o primeiro registro, inativar o item com saldo positivo e registrar entrada com fornecedor inativo. Confira as recusas e a preservação do histórico. Repita a navegação em largura móvel e verifique a recusa de acesso dos três perfis assistenciais.

### Arquivos e limites

- Backend. [Migration](migrations/20261210040000-create-stock-movements.js), [serviço de movimentações](src/services/stock-movements.js), [router](src/http/stock.js), [cadastros](src/services/inventory.js), [validação de campos](src/services/inventory-fields.js), [router do catálogo](src/http/inventory.js), [app](src/app.js), [servidor](src/server.js) e [comando de integração](package.json).
- Frontend. [Admin](../frontend/src/pages/Admin.jsx), [formulários de catálogo](../frontend/src/pages/AdminForms.jsx), [movimentação](../frontend/src/pages/AdminMovement.jsx), [histórico e posições](../frontend/src/pages/AdminStockRead.jsx), [leitura revalidada](../frontend/src/pages/useAttendanceRead.js), [formatação](../frontend/src/pages/inventory-fields.js), [opções](../frontend/src/config/administration.js), [rotas](../frontend/src/config/routes.jsx), [navegação](../frontend/src/config/navigation.js), [cliente](../frontend/src/auth/api.js), [provedor](../frontend/src/auth/AuthProvider.jsx) e [controlador de sessão](../frontend/src/auth/session-controller.js).
- Verificação. [Integração PostgreSQL](tests/integration/stock.integration.js), [fluxo no Chrome](tests/fixtures/stock-browser.js), [cenários anteriores do catálogo](tests/fixtures/inventory-browser.js), [executor Chrome](tests/integration/attendance-resume.browser.js) e [formatação no frontend](../frontend/tests/inventory-fields.test.js).

Estornos, correções formais, movimentos retroativos, bloqueio de lotes e cadastro de locais pela interface ficam pendentes. A Entrega 7.3 pode usar as posições, o histórico e os códigos de operação para definir alertas e indicadores da Visão Geral e relatórios. A implementação é acadêmica e administrativa. Integrações governamentais, dispensação, operações clínicas, compras, faturamento e gestão financeira ficam fora do escopo.

A branch permanece `feature/backend-node`, com HEAD em `bf48ce7b0e57f5b728258f002845d9b1cc140789`. As alterações ficam na árvore de trabalho e o índice está vazio. A validação manual da responsável antecede o vigésimo primeiro commit.


## Entrega 7.3 — Visão Geral administrativa e relatórios

### Consolidação da Entrega 7.2

A responsável confirmou a validação manual de movimentações, concorrência, permissões, atualização do saldo após conflito, preservação de formulário e responsividade. O 21º commit local foi `80b7bdd66844157e785eca93848277f3644911d2`, `feat: implementar lotes saldos e movimentacoes de estoque`. Os 247 testes passaram, assim como lint, build, sintaxe e diff. O índice revisado continha apenas os 29 arquivos da entrega. A árvore ficou limpa após o commit e `rita_test` ficou sem esquemas, objetos ou funções residuais. As auditorias npm completa e de produção retornaram zero ocorrências nos dois projetos. O advisory do `uuid@8.3.2` permanece registrado na seção anterior. Os estilos da revisão de tabelas são específicos de estoque, posições e movimentações. Os componentes e estilos gerais usados nos setores assistenciais conservaram sua aparência e seus contratos.

### Visão Geral

A Visão Geral preserva os quatro cartões e os dois tipos de alerta do protótipo. As contagens e listas vêm da mesma consulta sobre o catálogo, a view de posições e o histórico imutável. Cada indicador tem sua própria unidade de contagem. [Consulta de indicadores](src/services/stock-overview.js) · [Interface](../frontend/src/pages/AdminReports.jsx)

| Indicador ou lista | Regra |
| --- | --- |
| Itens cadastrados | Total de itens do catálogo, ativos e inativos |
| Estoque baixo | Itens ativos com mínimo configurado e disponível da unidade estritamente inferior a esse mínimo |
| Movimentações recentes | Quantidade de operações nos sete dias civis incluindo hoje, em São Paulo. A lista exibe as dez mais recentes. Cada transferência vale uma operação |
| Fornecedores ativos | Contagem dos fornecedores com situação ativa |
| Alertas de estoque baixo | Até dez itens do indicador, em ordem de nome e UUID. Para comparação, um item sem posição tem disponível equivalente a zero. Na apresentação, permanece identificado como sem posição registrada |
| Alertas de validade | Até dez lotes com saldo físico positivo e validade entre hoje e o 30º dia seguinte, incluídos os dois limites. O mesmo lote em vários locais aparece uma vez |

O relatório de posição também filtra lotes vencidos com saldo físico positivo. Sua quantidade física permanece visível e a parcela vencida continua excluída do disponível. Nenhum indicador soma quantidades físicas de unidades diferentes.

### Relatórios e contratos

- **Posição de estoque.** Mostra a posição atual por produto, lote e local, com saldos físico e disponível, unidade, validade, mínimo e situação cadastral. Itens sem movimentação aparecem com saldos ausentes na consulta sem filtro de localização. Posições já movimentadas podem exibir zero. O filtro abaixo do mínimo considera o disponível total da unidade, mesmo quando a consulta exibe apenas um local. A data operacional na tela identifica o dia da consulta.
- **Movimentações e consumo.** Lista entradas, saídas para consumo, baixas por perda, avaria ou vencimento e transferências internas. A transferência é uma linha com origem e destino e permanece distinta do consumo e das perdas. Cada quantidade é exibida com sua unidade original. O período aceita limites independentes em datas civis brasileiras. O início inclui a meia-noite da primeira data e o fim exclui a meia-noite seguinte à última data, em `America/Sao_Paulo`. Sem datas, a consulta apresenta todo o histórico paginado.

| Endpoint GET | Filtros |
| --- | --- |
| `/api/stock/overview` | Consulta sem filtros |
| `/api/stock/reports/positions` | `q`, `itemId`, `categoria`, `localId`, `situacaoEstoque`, `page` e `limit`. Situações `abaixo_minimo`, `proximo_vencimento` e `vencido` |
| `/api/stock/reports/movements` | `q`, `itemId`, `categoria`, `localId`, `tipo`, `motivoSaida`, `setorConsumidor`, `dataInicial`, `dataFinal`, `page` e `limit` |

As listas usam 20 linhas por página por padrão, com máximo de 50 e desempate por UUID. A pesquisa de posições usa produto, código e lote. A de movimentos inclui também a referência. Filtros desconhecidos, períodos invertidos, tipos incompatíveis com o motivo ou setor e valores inválidos são recusados. [Router](src/http/stock.js) · [Filtros e projeções](src/services/stock-movements.js)

A Visão Geral exige `estoque.movimentacoes.consultar` e os relatórios exigem `relatorios.estoque.consultar`. São permissões administrativas já existentes. A sessão é revalidada, as variáveis das consultas são vinculadas e as projeções excluem dados clínicos, conteúdo de auditoria e dados de sessão. Nenhum privilégio PostgreSQL foi acrescentado. Os relatórios reutilizam as estruturas SQL da Entrega 7.2 e a conexão Sequelize.

### Interface e verificação

A abertura, o retorno à aba após revalidação e a atualização manual consultam a API. O relatório aplica apenas os filtros confirmados no botão Gerar relatório. O rascunho dos filtros é preservado quando a aba retorna. A infraestrutura compartilhada cancela consultas antigas e descarta respostas obsoletas. As consultas passivas preservam a política de duração da sessão. A interface diferencia carregamento, falha, ausência de correspondências e contagens igual a zero. O resultado é paginado e a rolagem horizontal fica dentro da tabela. A posição atual não oferece filtro de data histórica. [Telas](../frontend/src/pages/AdminReports.jsx) · [Leitura compartilhada](../frontend/src/pages/useAttendanceRead.js) · [Estilos](../frontend/src/styles/admin-forms.css)

Passaram **250 testes** em 10/12/2026, com 194 de backend, 46 de frontend e dez cenários no Chrome. Os 247 anteriores foram preservados. A integração verificou autorizações, vazio real, mínimo, lotes vencidos com e sem saldo, limite de 30 dias, precisão, filtros, paginação e conciliação com movimentos. O cenário novo fez movimentações com a API real de `rita_test`, verificou a atualização ao retornar à aba, conservou o rascunho dos filtros e simulou indisponibilidade. A revisão confirmou a formatação brasileira, unidades explícitas, leitura de tabelas em desktop, 900 px e 390 px, controles rotulados e ausência de informação clínica. Lint, build, sintaxe e verificações de diff passaram. [Integração](tests/integration/stock.integration.js) · [Chrome](tests/fixtures/stock-reports-browser.js)

#### Roteiro de validação manual

1. Em `rita_test`, como admin, cadastre um item sintético ativo com mínimo e validade. Abra a Visão Geral e confira o alerta de mínimo.
2. Em outra sessão, registre uma entrada acima do mínimo com validade nos próximos 30 dias. Retorne à aba inicial e confira o novo total de movimentos, a saída do alerta de mínimo e a inclusão no alerta de validade.
3. No relatório de posição, pesquise o código, aplique a categoria e verifique saldo, unidade, lote e validade. Faça uma transferência e confira a distribuição entre origem e destino. Compare as posições com o total do item.
4. No relatório de movimentações, selecione o período em `DD/MM/AAAA` e alterne entre consumo, baixa e transferência. Verifique que os resultados respeitam os filtros e que uma transferência continua distinta do consumo. Repita a consulta em janela intermediária e móvel.
5. Experimente um filtro sem resultado, uma indisponibilidade temporária e a tentativa de abrir os endpoints com perfil assistencial.

### Arquivos e limites

- Backend. [Router](src/http/stock.js), [consultas de estoque](src/services/stock-movements.js), [indicadores](src/services/stock-overview.js) e [testes de integração](tests/integration/stock.integration.js).
- Frontend. [Visão Geral e relatórios](../frontend/src/pages/AdminReports.jsx), [listagens administrativas](../frontend/src/pages/Admin.jsx), [rotas](../frontend/src/config/routes.jsx) e [estilos](../frontend/src/styles/admin-forms.css).
- Navegador. [Cenário de indicadores e relatórios](tests/fixtures/stock-reports-browser.js) e [executor Chrome](tests/integration/attendance-resume.browser.js).

As duas telas concluem o escopo funcional acadêmico previsto. O protótipo exibia Exportar relatório como controle indisponível. A consulta permanece na interface, com PDF e Excel registrados como melhorias futuras. Projeções históricas de saldo, indicadores financeiros, inventário avançado, estornos, bloqueio de lotes e integrações externas também ficam fora do escopo atual.

A branch permanece `feature/backend-node`, com HEAD em `80b7bdd66844157e785eca93848277f3644911d2`. A Entrega 7.3 está na árvore de trabalho com índice vazio e aguarda validação manual antes do 22º commit.
