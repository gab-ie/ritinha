import { Button, Card, Field, FormGrid, Glyph } from '../components/UI';
import { AdminHeading, AdminRecordLink, AdminRules, AdminTable } from '../components/AdminUI';
import { accountStatuses, categories, movementTypes, optionLabel, profiles, registrationStatuses, states, stockUnits } from '../config/administration';
import { adminCreatePaths, adminRecordPaths } from '../config/navigation';
import { displayCalendarInput, readFilterValues } from '../config/dates';
import { displayCnpj, displayMinimum, displayPhone } from './inventory-fields';
import '../styles/admin-forms.css';

const supplierInfo = [
  { label: 'Identificação', description: 'Razão social, nome fantasia e CNPJ' },
  { label: 'Contato', description: 'Telefone e e-mail institucional' },
  { label: 'Endereço', description: 'Município, UF e endereço' },
  { label: 'Situação', description: 'Cadastro ativo ou inativo' },
];

const lists = {
  estoque: {
    title: 'Estoque', description: 'Consulta e gerenciamento do catálogo de itens da unidade.',
    searchLabel: 'Produto ou código interno', search: 'Buscar por produto ou código interno', searchIcon: true,
    heading: 'Catálogo de itens', info: 'Consulte os saldos da unidade e abra o item para ver a distribuição por local e lote.',
    columns: ['Produto / código', 'Categoria', 'Unidade de medida', 'Estoque mínimo', 'Saldo físico', 'Saldo disponível', 'Validade mais próxima', 'Situação', 'Ações'],
    empty: 'Nenhum item encontrado', emptyDescription: 'Os produtos cadastrados serão exibidos aqui.', icon: 'package',
    action: 'Novo item',
    cells: row => [
      <>{row.nome}<br /><small>{row.codigoInterno}</small></>, optionLabel(categories, row.categoria),
      optionLabel(stockUnits, row.unidade), displayMinimum(row.estoqueMinimo),
      displayMinimum(row.saldoFisico), displayMinimum(row.saldoDisponivel), displayCalendarInput(row.validadeMaisProxima) || null,
      optionLabel(registrationStatuses, row.situacao),
      <AdminRecordLink path={adminRecordPaths.item} param="itemId" id={row.id}>Ver detalhes</AdminRecordLink>,
    ],
  },
  movimentacoes: {
    title: 'Movimentações', description: 'Registro e acompanhamento das operações de estoque.',
    searchLabel: 'Produto, código interno ou documento', search: 'Buscar por produto, código interno ou número do documento', searchIcon: true,
    heading: 'Histórico de movimentações',
    columns: ['Data e hora', 'Tipo de movimentação', 'Produto', 'Quantidade', 'Origem / destino', 'Ações'],
    empty: 'Nenhuma movimentação encontrada', icon: 'arrow-left-right',
    action: 'Nova movimentação',
    cells: row => [
      displayCalendarInput(row.dataHora) || null, optionLabel(movementTypes, row.tipo), row.produto, displayMinimum(row.quantidade) + ' ' + row.unidade,
      [row.origem, row.destino].filter(Boolean).join(' → '),
      <AdminRecordLink path={adminRecordPaths.movement} param="movementId" id={row.id}>Ver detalhes</AdminRecordLink>,
    ],
  },
  fornecedores: {
    title: 'Fornecedores', description: 'Cadastro e consulta de fornecedores de medicamentos, materiais e insumos.',
    searchLabel: 'Fornecedor ou CNPJ', search: 'Buscar por razão social, nome fantasia ou CNPJ',
    heading: 'Fornecedores cadastrados', info: 'Consulte os dados cadastrais e os contatos das empresas fornecedoras.',
    columns: ['Razão social / Nome fantasia', 'CNPJ', 'Município / UF', 'Contato', 'Situação', 'Ações'],
    empty: 'Nenhum fornecedor cadastrado', emptyDescription: 'Os fornecedores cadastrados serão exibidos aqui.', icon: 'truck',
    action: 'Novo fornecedor',
    cells: row => [
      [row.razaoSocial, row.nomeFantasia].filter(Boolean).join(' / '), displayCnpj(row.cnpj),
      [row.municipio, row.uf].filter(Boolean).join(' / ') || null, displayPhone(row.telefone) || row.email,
      optionLabel(registrationStatuses, row.situacao),
      <AdminRecordLink path={adminRecordPaths.supplier} param="fornecedorId" id={row.id}>Ver detalhes</AdminRecordLink>,
    ],
  },
  usuarios: {
    title: 'Usuários', description: 'Gerenciamento de contas, perfis e acessos dos profissionais da unidade.',
    searchLabel: 'Profissional ou acesso', search: 'Buscar por nome, usuário ou e-mail',
    heading: 'Usuários cadastrados', info: 'Consulte profissionais, perfis atribuídos e situação de acesso.',
    columns: ['Profissional', 'Usuário / e-mail', 'Perfil de acesso', 'Situação', 'Ações'],
    empty: 'Nenhum usuário cadastrado', emptyDescription: 'Os usuários e seus perfis de acesso serão exibidos aqui.', icon: 'users',
    action: 'Novo usuário',
    cells: row => [
      row.fullName, row.username ? <>{row.username}<br />{row.email}</> : row.email,
      optionLabel(profiles, row.role), optionLabel(accountStatuses, row.status),
      <AdminRecordLink path={adminRecordPaths.editUser} param="userId" id={row.id}>Editar</AdminRecordLink>,
    ],
  },
};

function PeriodField({ label, startName, endName }) {
  return <div className="field">
    <span>{label}</span>
    <details className="admin-period-filter">
      <summary aria-label={label}>Selecionar período <Glyph name="calendar" /></summary>
      <div className="admin-period-fields">
        <Field label="Data inicial" name={startName} type="date" />
        <Field label="Data final" name={endName} type="date" />
      </div>
    </details>
  </div>;
}

function ListFields({ kind, origensDestinos }) {
  if (kind === 'estoque') return <FormGrid columns={3}>
    <Field name="categoria" label="Categoria" placeholder="Todas as categorias" options={categories} />
    <Field name="unidade" label="Unidade de medida" placeholder="Todas as unidades" options={stockUnits} />
    <Field name="situacao" label="Situação cadastral" placeholder="Todas as situações" options={registrationStatuses} />
  </FormGrid>;

  if (kind === 'movimentacoes') return <FormGrid columns={3}>
    <Field name="tipo" label="Tipo de movimentação" placeholder="Selecionar tipo" options={movementTypes} />
    <PeriodField label="Período" startName="dataInicial" endName="dataFinal" />
    <Field name="localId" label="Origem / destino" placeholder="Todos os locais" options={origensDestinos} disabled={!origensDestinos.length} />
  </FormGrid>;

  if (kind === 'fornecedores') return <FormGrid columns={3}>
    <Field name="situacao" label="Situação cadastral" placeholder="Todas as situações" options={registrationStatuses} />
    <Field name="municipio" label="Município" />
    <Field name="uf" label="UF" placeholder="Todas as UFs" options={states} />
  </FormGrid>;

  return <FormGrid columns={2}>
    <Field name="perfil" label="Perfil de acesso" placeholder="Selecionar perfil" options={profiles} />
    <Field name="situacao" label="Situação do acesso" placeholder="Todas as situações" options={accountStatuses} />
  </FormGrid>;
}

export function AdminList({ kind, registros = [], origensDestinos = [], onFilter, notice, pagination, onRefresh, filtered }) {
  const list = lists[kind];

  function filter(event) {
    event.preventDefault();
    const values = readFilterValues(event.currentTarget);
    if (values) onFilter?.(values);
  }

  return <>
    <AdminHeading title={list.title} description={list.description} />
    <Card className="admin-filter-card">
      <form className="admin-list-filters" onSubmit={filter}>
        <div className="admin-search-row">
          <label className="field">
            <span>{list.searchLabel}</span>
            <span className={list.searchIcon ? 'admin-search-field' : undefined}>
              {list.searchIcon && <Glyph name="search" />}
              <input type="search" name="busca" placeholder={list.search} />
            </span>
          </label>
          {list.action && <Button icon="plus" to={adminCreatePaths[kind]}>{list.action}</Button>}
        </div>
        <ListFields kind={kind} origensDestinos={origensDestinos} />
        <Button type="submit" variant="outline" icon="filter" data-session-control={onRefresh ? true : undefined}>Aplicar filtros</Button>
      </form>
    </Card>
    <Card title={list.heading} description={list.info} className="admin-list-card"
      action={onRefresh && <Button variant="outline" data-session-control onClick={onRefresh}>Atualizar lista</Button>}>
      {notice ?? <AdminTable label={list.heading} columns={list.columns} icon={list.icon}
        className={kind === 'estoque' || kind === 'movimentacoes' ? 'admin-table-' + kind : undefined}
        title={filtered ? 'Nenhum resultado para os filtros' : list.empty} description={filtered ? 'Altere os filtros para pesquisar novamente.' : list.emptyDescription}
        rows={registros.map(row => ({ id: row.id, cells: list.cells(row) }))} />}
      {pagination}
    </Card>
    {kind === 'fornecedores' && <AdminRules title="Informações do cadastro" description="Dados cadastrais de cada fornecedor." items={supplierInfo} />}
    {kind === 'usuarios' && <AdminRules title="Perfis e permissões" description="Atribuições dos quatro perfis de acesso." items={profiles} />}
  </>;
}
