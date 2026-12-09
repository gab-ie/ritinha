# Sistema Rita

O Sistema Rita é um sistema web para o gerenciamento de atendimentos e da logística de policlínicas. Esta entrega acadêmica demonstra a integração da aplicação com um banco de dados em uma única unidade de saúde. A versão atual integra autenticação, gestão de usuários e o fluxo administrativo da Recepção.

## Tecnologias

| Área | Tecnologias |
| --- | --- |
| Interface | JavaScript, React, React Router, Lucide e Vite |
| API HTTP | Node.js, Express e Helmet |
| Banco de dados | PostgreSQL, driver `pg`, Sequelize e Umzug |
| Proteção de senhas | Argon2id por meio do pacote `argon2` |
| Testes e análise estática | `node:test`, `node:assert/strict`, Supertest no backend e ESLint no frontend |

## Estrutura do repositório

- `backend-node/` é o **backend ativo**. Contém a API, as migrations, os comandos administrativos e os testes do servidor. [Documentação do backend Node](backend-node/README.md)
- `frontend/` contém a interface React, o proxy local do Vite e os testes da interface. [Documentação do frontend](frontend/README.md)
- `backend/` preserva a estrutura Django inicial de uma abordagem anterior. A execução da versão atual usa apenas `backend-node/` e `frontend/`.

## Funcionalidades disponíveis

- **Autenticação e autorização.** Login por e-mail ou nome de usuário, sessões persistidas no PostgreSQL e autorização no servidor por perfil e operação.
- **Gerenciamento de usuários.** O administrador cadastra e consulta contas operacionais, edita dados cadastrais e gerencia perfil, situação e reabertura da ativação. A ativação assistida usa um comando local.
- **Cadastro de pacientes.** A Recepção cadastra, consulta e atualiza pacientes, com geração de número de prontuário local. A API valida formatos e dígitos verificadores de CPF, CNS e DNV quando aplicáveis.
- **Atendimentos da Recepção.** A Recepção registra a chegada com situação inicial **Aguardando triagem** e pode cancelar administrativamente enquanto o atendimento estiver nessa situação. A visão geral mostra indicadores, movimentação do dia e atualizações recentes. O cadastro do paciente oferece histórico paginado de atendimentos.

As áreas de Enfermagem e triagem, consulta médica, estoque e fornecedores têm prévias na interface. Seus fluxos de negócio e sua integração com o banco ficam para etapas posteriores.

## Integração com o banco de dados

A API acessa o PostgreSQL por meio do Sequelize. O Umzug aplica, em ordem, seis migrations versionadas que criam a estrutura de usuários e sessões, acrescentam a gestão cadastral e de acesso e estruturam os cadastros de pacientes e atendimentos com suas tabelas de auditoria. O banco persiste esses registros e o histórico de migrations aplicadas. [Executor, credenciais e histórico de migrations](backend-node/README.md#migrations)

A API valida campos, formatos e regras de negócio antes de gravar. O banco reforça a integridade com chaves estrangeiras, restrições `NOT NULL` e `CHECK`, unicidade de identificadores e um índice único parcial que admite um só atendimento ativo por paciente. As operações de escrita auditadas registram a alteração e o evento correspondente na mesma transação, com identificação do responsável e horário.

### CRUD de usuários

As rotas exigem uma sessão administrativa. As escritas também verificam a origem da requisição e o token CSRF.

| Operação | Método e caminho |
| --- | --- |
| Criar conta operacional aguardando ativação | `POST /api/users` |
| Listar contas | `GET /api/users` |
| Consultar uma conta | `GET /api/users/:id` |
| Atualizar dados cadastrais | `PATCH /api/users/:id` |
| Alterar o perfil operacional | `PATCH /api/users/:id/role` |
| Desativar ou reabrir a ativação | `PATCH /api/users/:id/status` |

A exclusão lógica usa `PATCH /api/users/:id/status` com `{"action":"disable"}`. A operação desativa a conta, preserva seu registro no banco e revoga suas sessões. [Contrato das rotas de usuários](backend-node/README.md#gestão-cadastral-de-usuários)

## Instalação e execução local

Use Node.js **26.13.1**, npm **11.20.0** e PostgreSQL **18**, versões de referência da entrega. A instalação requer Git, acesso ao registro npm ou a um cache com as dependências e acesso administrativo ao PostgreSQL para criar os bancos e papéis. Se o PowerShell bloquear `npm.ps1`, use `npm.cmd` no lugar de `npm`.

1. Clone o repositório pelo endereço da entrega. O remoto usado para a clonagem deve disponibilizar a branch `entrega-academica`.

   ```sh
   git clone --branch entrega-academica https://github.com/gab-ie/ritinha.git Sistema-Rita
   cd Sistema-Rita
   ```

2. Execute `npm ci` separadamente em `backend-node/` e `frontend/` para instalar as dependências dos dois lockfiles. [Instruções do backend](backend-node/README.md#ambiente) · [Instruções do frontend](frontend/README.md#executar-localmente)

3. Prepare o banco `rita_dev` e os papéis de aplicação e de migrations. Para executar as suítes que usam PostgreSQL, prepare também `rita_test` com os papéis de teste. [Roteiro de preparação do PostgreSQL 18](backend-node/README.md#preparar-postgresql-18-em-outra-máquina)

4. Em `backend-node/`, copie o modelo `.env.example` para `.env` e preencha os dados de conexão da conta de aplicação. Mantenha `PORT=3000` e defina `AUTH_ORIGIN=http://127.0.0.1:5173` para o proxy local. Crie `.env.migrations` com os dados de conexão da conta de migrations. Para as suítes com banco, configure também `.env.test` e `.env.migrations.test` com as contas de teste correspondentes. [Modelo de ambiente](backend-node/.env.example) · [Arquivos de credenciais](backend-node/README.md#arquivos-de-credenciais)

5. Em `backend-node/`, confira o destino com `npm run migrations:status`, aplique as seis migrations com `npm run migrations:up` e confira o status novamente. Em um terminal interativo, execute `npm run users:bootstrap-admin -- development` e defina a senha da primeira conta administrativa nos prompts ocultos. [Provisionamento do primeiro administrador](backend-node/README.md#provisionar-o-primeiro-administrador)

6. Em terminais separados, execute `npm start` em `backend-node/` e `npm run dev` em `frontend/`. Abra `http://127.0.0.1:5173` e entre com a conta administrativa criada.

7. Na área **Usuários**, cadastre as contas operacionais. Para cada conta pendente, execute `npm run users:activate -- development` em um terminal interativo de `backend-node/` e siga os prompts de autorização e definição de senha. [Ativação assistida](backend-node/README.md#ativação-assistida)

## Testes, lint e build

| Verificação | Diretório | Comando | Ambiente |
| --- | --- | --- | --- |
| Testes unitários do backend | `backend-node/` | `npm test` | Sem banco |
| Testes de integração | `backend-node/` | `npm run test:integration` | PostgreSQL `rita_test`, com `.env.test` e `.env.migrations.test` |
| Testes de migrations | `backend-node/` | `npm run test:migrations` | PostgreSQL `rita_test`, com `.env.test` e `.env.migrations.test` |
| Suíte completa do frontend | `frontend/` | `node --test` | Sem banco |
| Lint do frontend | `frontend/` | `npm run lint` | Sem banco |
| Build do frontend | `frontend/` | `npm run build` | Sem banco |

As suítes com PostgreSQL usam esquemas isolados para os cenários que aplicam migrations. [Configuração dos testes de integração](backend-node/README.md#testes-de-integração-postgresql) · [Validação manual do frontend](frontend/README.md#validação-manual-local)

Na última validação documentada, passaram **130 testes de backend** e **22 testes de frontend**. Esses resultados são anteriores a esta revisão documental.

## Segurança e limitações

- Os arquivos locais de ambiente são ignorados pelo Git. As credenciais do PostgreSQL ficam nesses arquivos, com papéis separados para a aplicação e as migrations.
- As senhas são armazenadas como hashes Argon2id. O controle de acesso usa sessões no servidor, permissões por perfil e proteção CSRF nas operações de escrita.
- Esta versão é acadêmica e destinada a demonstrações e testes com dados sintéticos. A validação documental é local. A verificação de titularidade em bases governamentais fica fora do escopo.
