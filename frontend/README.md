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

O Vite mostra o endereço local ao iniciar. O build gera `dist/`. Use `npm run preview` para conferir essa saída localmente.

## Prévia visual

Em desenvolvimento, abra `/` e use o seletor de setor. Os painéis também abrem em `/recepcao`, `/enfermagem`, `/medico` e `/admin`.

| Tela | Prévia sem registro | Rota dependente de registro |
| --- | --- | --- |
| Detalhes e edição de paciente | — | `/recepcao/pacientes/:pacienteId`, `/recepcao/pacientes/:pacienteId/editar` |
| Ficha de triagem | `/enfermagem/ficha` | `/enfermagem/ficha/:atendimentoId` |
| Registro de triagem | — | `/enfermagem/registros/:atendimentoId` |
| Atendimento médico | `/medico/atendimento` | `/medico/atendimento/:atendimentoId` |
| Registro médico em leitura | `/medico/registro` | `/medico/registro/:atendimentoId` |
| Detalhes do item | `/admin/estoque/detalhes` | `/admin/estoque/:itemId` |
| Editar item | `/admin/estoque/editar` | `/admin/estoque/:itemId/editar` |
| Editar fornecedor | `/admin/fornecedores/editar` | `/admin/fornecedores/:fornecedorId/editar` |
| Editar usuário | `/admin/usuarios/editar` | `/admin/usuarios/:userId/editar` |

A rota `/admin/movimentacoes/nova` permite revisar os quatro tipos. Para abrir um deles diretamente, acrescente `?tipo=entrada`, `?tipo=saida`, `?tipo=transferencia` ou `?tipo=ajuste`.

## Integração e hospedagem

A interface está pronta para revisão visual. As listagens exibem estados vazios e as rotas dependentes de registros exibem indisponibilidade enquanto a API estiver ausente. O seletor de desenvolvimento serve para navegação visual. Sessão, autorização, consulta e persistência de dados serão integradas à futura API.

Na futura hospedagem, configure o servidor para entregar `index.html` ao abrir ou recarregar rotas da aplicação. Preserve as respostas próprias dos arquivos estáticos e de `/api`. O React Router apresenta a página de endereço inexistente para caminhos da aplicação sem correspondência.
