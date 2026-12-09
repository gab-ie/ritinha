# Sistema Rita — Frontend

Interface web para a gestão de policlínicas, com áreas de Recepção, Enfermagem, Medicina e Administração. O frontend usa JavaScript, React, React Router, Vite e Lucide. O ESLint verifica o código.

## Executar localmente

Na pasta `frontend/`, com Node.js 26 e npm instalados:

```sh
npm ci
npm run dev
npm run lint
npm run build
```

O Vite escuta em **http://127.0.0.1:5173** e encerra se a porta estiver ocupada. Ele encaminha `/api` a `http://127.0.0.1:3000`, preservando a origem enviada pelo navegador e os cookies da resposta. O build gera `dist/`.

No backend, configure manualmente `AUTH_ORIGIN=http://127.0.0.1:5173` no arquivo local da aplicação e reinicie o Express com `npm start` em `backend-node/`. Use exatamente o endereço `127.0.0.1` no navegador, pois `localhost` gera outra origem. Use o banco de desenvolvimento já migrado e uma conta ativa existente. Em instalação nova, siga a preparação descrita no [README do backend](../backend-node/README.md#autenticação-e-sessões).

## Testes automatizados

Execute a suíte completa em `frontend/`. Os testes são independentes do backend e do banco de dados.

```sh
node --test
```

## Sessão e navegação

Abra `/` e entre por e-mail ou username. O perfil retornado pela API encaminha ao setor `/recepcao`, `/enfermagem`, `/medico` ou `/admin`. A proteção das rotas React complementa as verificações do backend. Uma URL de outro setor exibe acesso negado. Uma URL inexistente continua exibindo a página 404.

- `GET /api/auth/session` restaura a sessão ao carregar e revalida ao voltar para a aba, sem renovar. A interface oculta os painéis enquanto aguarda validação e em caso de expiração, revogação ou falha da API.
- O aviso usa os prazos e o relógio retornados pela API. Antes do aviso, cliques e digitação podem acionar renovação, no máximo uma vez por minuto. Quando o aviso aparece, a renovação exige **Continuar sessão**. Uma consulta, timer ou movimento do mouse não prorroga o prazo. O limite absoluto pode impedir nova renovação.
- **Sair** revoga a sessão pelo endpoint com CSRF. A tela se fecha já na tentativa. Se a resposta não confirmar a saída, a aplicação oferece nova tentativa e pode recompor o CSRF consultando a API sem restaurar o acesso local. Somente um indicador de saída pendente fica no `sessionStorage` da aba para preservar esse bloqueio após recarregar. Se o navegador bloquear o armazenamento, o indicador dura até recarregar. Senha, cookie e token CSRF ficam fora do armazenamento web. O cookie HttpOnly é enviado pelo navegador.

### Validação manual local

1. Com os dois processos iniciados, abra o frontend pelo endereço acima. Tente credenciais incorretas e verifique a mensagem genérica e o campo de senha limpo. Em seguida, entre com uma conta ativa e confira nome e perfil no cabeçalho ou no menu lateral.
2. Recarregue a página. A sessão válida deve ser recuperada. Abra diretamente uma URL de outro setor e confira a mensagem de acesso negado. Volte ao seu setor pelo botão da página.
3. Sem clicar ou digitar, aguarde o aviso. A contagem é exibida cinco minutos antes do prazo efetivo. Teste **Continuar sessão** e confirme que o prazo só muda depois da resposta da API. Para verificar expiração, deixe a sessão chegar ao prazo sem interação.
4. Clique em **Sair** e tente voltar ao setor. O frontend deve pedir novo login. Para verificar falha de logout em ambiente de teste, pare a API antes de sair. O setor deve desaparecer. Reinicie a API e use **Tentar sair novamente**.

Os testes unitários da sessão podem ser executados com `node --test tests/session-controller.test.js`. Se o ambiente impedir a criação de subprocessos, execute `node --test --test-isolation=none tests/session-controller.test.js`. Use contas sintéticas em `rita_test` para verificar os quatro perfis e acelerar os testes de prazo. A verificação manual de desenvolvimento usa apenas a conta existente.

### Usuários

Com as migrations atuais aplicadas no backend, entre como administrador e abra **Usuários**. Busque por nome, username ou e-mail, selecione os filtros desejados e use **Aplicar filtros**. O cadastro cria uma conta aguardando ativação. Na edição cadastral, altere o nome ou o registro profissional.

Em uma conta operacional, o painel **Perfil e situação** permite confirmar uma mudança de perfil, desativar a conta ou reabrir a ativação. Uma mudança encerra as sessões da conta. A reabertura limpa a senha antiga e volta à situação de espera. Para ativar, siga o procedimento local no README do backend.

### Pacientes

Após a aplicação das migrations pela responsável, entre com o perfil de recepção e abra **Pacientes**. Pesquise antes de cadastrar por nome ou nome social, CPF, CNS ou prontuário. Use a data de nascimento para restringir os resultados. A listagem mascara CPF e CNS. Abra **Ver detalhes** para consultar o cadastro e **Editar cadastro** para corrigi-lo.

Digite ou cole CPF, CNS, DNV, telefone e CEP com ou sem a máscara prevista. A formatação visual é aplicada ao sair do campo quando a entrada tem a quantidade esperada de dígitos. O telefone inclui DDD, com formato brasileiro de fixo ou celular. A edição envia apenas os campos alterados, e o servidor valida os valores antes de gravar.

Para validar com dados sintéticos, cadastre um paciente com nome e data de nascimento conhecidos, marque a ausência de CPF e selecione uma justificativa. Confira o prontuário gerado, recarregue a página, pesquise e edite um campo. Confira a negativa de acesso com os outros perfis. Escolha somente dados sintéticos locais, sem vínculo com pessoas reais.

### Atendimentos da Recepção

Após a responsável aplicar a sexta migration, entre como recepcionista e abra **Recepção → Registrar chegada**. Pesquise o paciente e escolha **Registrar chegada** na linha correspondente ou nos detalhes do cadastro. No diálogo, confira nome, nascimento e prontuário, marque a confirmação e registre. A página de detalhes deve exibir **Aguardando triagem** e a chegada no horário de Brasília. Recarregue, volte à listagem e localize o atendimento pelo nome ou prontuário.

Tente registrar outra chegada para o mesmo paciente antes de encerrar a primeira. Confira a mensagem de conflito e a existência de um único atendimento ativo. Abra os detalhes, clique em **Cancelar atendimento**, escolha um motivo e confirme. Após recarregar, confira o estado, o motivo e o horário registrados. Use o filtro **Cancelado** para localizar o registro e verifique que uma nova chegada desse paciente passa a ser possível. Com contas dos outros perfis, confira a recusa ao abrir diretamente a URL de detalhe.

Na **Visão Geral**, confira que uma nova chegada aumenta **Chegadas hoje** e **Aguardando triagem**, aparece em **Movimentação do dia** e gera uma atualização. Ao cancelar, o registro permanece na movimentação, sai da fila e acrescenta um cancelamento em **Últimas atualizações**. Ainda no perfil Recepção, abra os detalhes do paciente e confira o **Histórico de atendimentos**, com horário, situação, motivo de cancelamento quando aplicável e link aos detalhes. O histórico é paginado e inclui atendimentos de dias anteriores.

Use **Atualizar** ou retorne à aba para conferir uma mudança feita em outra sessão. Se a API estiver indisponível, as consultas exibem erro ou a tela de sessão indisponível, conforme a etapa da requisição. Uma resposta bem-sucedida sem registros exibe a lista vazia e, na Visão Geral, os totais reais. A contagem diária de finalizações fica pendente da integração clínica.

### Telas sem integração de dados

| Tela | Prévia sem registro | Rota dependente de registro |
| --- | --- | --- |
| Ficha de triagem | `/enfermagem/ficha` | `/enfermagem/ficha/:atendimentoId` |
| Registro de triagem | — | `/enfermagem/registros/:atendimentoId` |
| Atendimento médico | `/medico/atendimento` | `/medico/atendimento/:atendimentoId` |
| Registro médico em leitura | `/medico/registro` | `/medico/registro/:atendimentoId` |
| Detalhes do item | `/admin/estoque/detalhes` | `/admin/estoque/:itemId` |
| Editar item | `/admin/estoque/editar` | `/admin/estoque/:itemId/editar` |
| Editar fornecedor | `/admin/fornecedores/editar` | `/admin/fornecedores/:fornecedorId/editar` |

A rota `/admin/movimentacoes/nova` permite revisar os quatro tipos. Para abrir um deles diretamente, acrescente `?tipo=entrada`, `?tipo=saida`, `?tipo=transferencia` ou `?tipo=ajuste`.

## Integração e hospedagem

Os módulos de negócio mantêm os estados vazios e as telas dependentes de registro continuam indicando indisponibilidade até que suas APIs sejam integradas. O retorno à aba pode remontar a tela protegida enquanto a sessão é validada. A etapa não recupera rascunhos.

Na futura hospedagem, sirva frontend e `/api` pela mesma origem HTTPS, com a origem pública exata em `AUTH_ORIGIN`. Configure o servidor para entregar `index.html` ao abrir ou recarregar rotas da aplicação e preserve as respostas próprias dos arquivos estáticos e de `/api`. O proxy desta configuração atende ao servidor de desenvolvimento.
