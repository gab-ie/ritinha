import { useState } from 'react';
import { Button, Card, Empty, Field, FormGrid, Glyph, Stats } from '../components/UI';
import { AdminHeading, AdminRecordLink, AdminRules, AdminTable } from '../components/AdminUI';
import { accountStatuses, categories, movementTypes, optionLabel, profiles, recordOptions, registrationStatuses } from '../config/administration';
import { adminCreatePaths, adminRecordPaths } from '../config/navigation';
import { displayCalendarInput, readFilterValues } from '../config/dates';
import '../styles/admin-forms.css';

const overviewIndicators = [
  ['itens', 'Itens cadastrados', 'Medicamentos, insumos e materiais em catálogo.'],
  ['estoqueBaixo', 'Estoque baixo', 'Itens com estoque abaixo do ponto de pedido.'],
  ['movimentacoes', 'Movimentações recentes', 'Operações de estoque nos últimos 7 dias.'],
  ['fornecedores', 'Fornecedores', 'Cadastrados e ativos para reposições.'],
];

export function AdminOverview({ indicadores, movimentacoes = [], alertas }) {
  const [alertType, setAlertType] = useState('estoqueBaixo');
  const visibleAlerts = alertas?.[alertType] ?? [];

  return <>
    <AdminHeading title="Visão geral" description="Painel administrativo de gestão de estoque, fornecedores e usuários." />
    <div className="admin-overview-stats">
      <Stats items={overviewIndicators.map(([key, title, note]) => ({ title, note, value: indicadores?.[key] }))} />
    </div>
    <div className="admin-overview-grid">
      <Card title="Movimentações recentes" description="Últimas operações administrativas e de estoque."
        action={<span className="admin-period">7 dias</span>}>
        <AdminTable label="Movimentações recentes" columns={['Item', 'Tipo de movimentação', 'Quantidade', 'Data']}
          rows={movimentacoes.map(row => ({ id: row.id, cells: [row.produto, optionLabel(movementTypes, row.tipo), row.quantidade, displayCalendarInput(row.dataHora) || null] }))}
          title="Nenhuma movimentação registrada" />
      </Card>
      <Card title="Alertas de estoque" description="Reposição e validade dos produtos." className="admin-alerts">
        <div className="admin-alert-controls" role="group" aria-label="Tipo de alerta">
          {[['estoqueBaixo', 'Estoque baixo'], ['vencimento', 'Próximos do vencimento']].map(([key, label]) => (
            <Button key={key} variant={alertType === key ? 'soft' : 'outline'} aria-pressed={alertType === key} onClick={() => setAlertType(key)}>{label}</Button>
          ))}
        </div>
        {visibleAlerts.length ? <ul className="admin-alert-list">{visibleAlerts.map(row => (
          <li key={row.id}><strong>{row.produto}</strong><span>{row.descricao}</span></li>
        ))}</ul> : <Empty title="Nenhum alerta disponível" icon={null} />}
      </Card>
    </div>
  </>;
}

const stockIndicators = [
  ['estoqueBaixo', 'Itens com estoque baixo'], ['vencimento', 'Próximos do vencimento'],
  ['bloqueados', 'Itens com lote bloqueado'], ['disponiveis', 'Itens com saldo disponível'],
];
const movementIndicators = [
  ['entradas', 'Entradas'], ['saidas', 'Saídas'], ['transferencias', 'Transferências'], ['ajustes', 'Ajustes de estoque'],
];
const supplierInfo = [
  { label: 'Identificação', description: 'Razão social, nome fantasia e CNPJ' },
  { label: 'Contato', description: 'Telefone e e-mail institucional' },
  { label: 'Endereço', description: 'Município, UF e endereço' },
  { label: 'Situação', description: 'Cadastro ativo ou inativo' },
];

const lists = {
  estoque: {
    title: 'Estoque', description: 'Consulta e gerenciamento dos itens armazenados na unidade.',
    searchLabel: 'Produto ou código interno', search: 'Buscar por produto ou código interno', searchIcon: true,
    heading: 'Posição de estoque', info: 'Consulte os saldos consolidados e os detalhes por lote e local.',
    columns: ['Produto', 'Categoria', 'Unidade de medida', 'Saldo disponível', 'Estoque mínimo', 'Validade mais próxima', 'Situação', 'Ações'],
    empty: 'Nenhum item encontrado', emptyDescription: 'Os produtos cadastrados serão exibidos aqui.', icon: 'package',
    action: 'Novo item', summary: 'Resumo do estoque', indicators: stockIndicators,
    cells: row => [
      row.nome, optionLabel(categories, row.categoria), row.unidade, row.saldoDisponivel, row.estoqueMinimo, displayCalendarInput(row.validadeMaisProxima) || null,
      row.situacaoEstoque, <AdminRecordLink path={adminRecordPaths.item} param="itemId" id={row.id}>Ver detalhes</AdminRecordLink>,
    ],
  },
  movimentacoes: {
    title: 'Movimentações', description: 'Registro e acompanhamento das operações de estoque.',
    searchLabel: 'Produto, código interno ou documento', search: 'Buscar por produto, código interno ou número do documento', searchIcon: true,
    heading: 'Histórico de movimentações', info: 'Consulte as entradas, saídas, transferências e ajustes registrados.',
    columns: ['Data e hora', 'Tipo de movimentação', 'Produto', 'Quantidade', 'Origem / destino', 'Situação', 'Ações'],
    empty: 'Nenhuma movimentação encontrada', emptyDescription: 'Os registros de entrada, saída, transferência e ajuste serão exibidos aqui.', icon: 'arrow-left-right',
    action: 'Nova movimentação', summary: 'Resumo das movimentações', indicators: movementIndicators,
    cells: row => [
      displayCalendarInput(row.dataHora) || null, optionLabel(movementTypes, row.tipo), row.produto, row.quantidade, row.origemDestino, row.situacao,
      <AdminRecordLink path={adminRecordPaths.item} param="itemId" id={row.itemId}>Ver item</AdminRecordLink>,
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
      [row.razaoSocial, row.nomeFantasia].filter(Boolean).join(' / '), row.cnpj, row.municipioUf, row.telefone || row.email,
      optionLabel(registrationStatuses, row.situacao),
      <AdminRecordLink path={adminRecordPaths.editSupplier} param="fornecedorId" id={row.id}>Editar</AdminRecordLink>,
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

function ListFields({ kind, locais, localidades, situacoes, origensDestinos }) {
  if (kind === 'estoque') return <FormGrid columns={4}>
    <Field name="categoria" label="Categoria ou tipo de item" placeholder="Selecionar categoria" options={categories} />
    <Field name="localId" label="Localização física" placeholder="Selecionar localização" options={recordOptions(locais)} disabled={!locais.length} />
    <Field name="situacao" label="Situação do estoque" placeholder="Selecionar situação" options={situacoes} disabled={!situacoes.length} />
    <PeriodField label="Período de validade" startName="validadeInicial" endName="validadeFinal" />
  </FormGrid>;

  if (kind === 'movimentacoes') return <FormGrid columns={4}>
    <Field name="tipo" label="Tipo de movimentação" placeholder="Selecionar tipo" options={movementTypes} />
    <PeriodField label="Período" startName="dataInicial" endName="dataFinal" />
    <Field name="situacao" label="Situação" placeholder="Selecionar situação" options={situacoes} disabled={!situacoes.length} />
    <Field name="origemDestino" label="Origem / destino" placeholder="Selecionar origem ou destino" options={origensDestinos} disabled={!origensDestinos.length} />
  </FormGrid>;

  if (kind === 'fornecedores') return <FormGrid columns={2}>
    <Field name="situacao" label="Situação cadastral" placeholder="Todas as situações" options={registrationStatuses} />
    <Field name="localidadeId" label="Município / UF" placeholder="Selecionar localidade" options={localidades} disabled={!localidades.length} />
  </FormGrid>;

  return <FormGrid columns={2}>
    <Field name="perfil" label="Perfil de acesso" placeholder="Selecionar perfil" options={profiles} />
    <Field name="situacao" label="Situação do acesso" placeholder="Todas as situações" options={accountStatuses} />
  </FormGrid>;
}

export function AdminList({ kind, registros = [], indicadores, locais = [], localidades = [], situacoes = [], origensDestinos = [], onFilter, notice, pagination }) {
  const list = lists[kind];

  function filter(event) {
    event.preventDefault();
    const values = readFilterValues(event.currentTarget);
    if (values) onFilter?.(values);
  }

  return <>
    <AdminHeading title={list.title} description={list.description} />
    <Card className="admin-filter-card">
      <form className="admin-list-filters" onChange={kind === 'usuarios' ? undefined : filter} onSubmit={filter}>
        <div className="admin-search-row">
          <label className="field">
            <span>{list.searchLabel}</span>
            <span className={list.searchIcon ? 'admin-search-field' : undefined}>
              {list.searchIcon && <Glyph name="search" />}
              <input type="search" name="busca" placeholder={list.search} />
            </span>
          </label>
          <Button icon="plus" to={adminCreatePaths[kind]}>{list.action}</Button>
        </div>
        <ListFields kind={kind} locais={locais} localidades={localidades} situacoes={situacoes} origensDestinos={origensDestinos} />
        {kind === 'usuarios' && <Button type="submit" variant="outline" icon="filter">Aplicar filtros</Button>}
      </form>
    </Card>
    <Card title={list.heading} description={list.info} className="admin-list-card">
      {notice ?? <AdminTable label={list.heading} columns={list.columns} icon={list.icon} title={list.empty} description={list.emptyDescription}
        rows={registros.map(row => ({ id: row.id, cells: list.cells(row) }))} />}
      {pagination}
    </Card>
    {list.summary && <Card title={list.summary} className="admin-summary-card">
      <Stats items={list.indicators.map(([key, title]) => ({ title, value: indicadores?.[key] }))} />
    </Card>}
    {kind === 'fornecedores' && <AdminRules title="Informações do cadastro" description="Dados cadastrais de cada fornecedor." items={supplierInfo} />}
    {kind === 'usuarios' && <AdminRules title="Perfis e permissões" description="Atribuições dos quatro perfis de acesso." items={profiles} />}
  </>;
}

const reportTypes = [
  { value: 'posicao', label: 'Posição de estoque', description: 'Saldo atual, localização, lotes e validade dos itens.' },
  { value: 'movimentacoes', label: 'Movimentações e consumo', description: 'Entradas, saídas, transferências e consumo por setor.' },
];

export function Reports({ itens = [], locais = [], setores = [] }) {
  return <>
    <AdminHeading title="Relatórios" description="Consulta de posição de estoque e movimentações da unidade." />
    <form className="admin-report-form" onSubmit={event => event.preventDefault()}>
      <Card title="Tipo de relatório">
        <fieldset className="admin-report-types" aria-label="Tipo de relatório">
          {reportTypes.map(type => <label key={type.value}>
            <input type="radio" name="tipoRelatorio" value={type.value} required />
            <span><strong>{type.label}</strong><small>{type.description}</small></span>
          </label>)}
        </fieldset>
      </Card>
      <Card title="Parâmetros da consulta" description="Selecione o tipo de relatório e informe os filtros aplicáveis.">
        <div className="admin-report-grid">
          <Field name="dataInicial" label="Data inicial" type="date" />
          <Field name="dataFinal" label="Data final" type="date" />
          <Field name="itemId" label="Produto" placeholder="Selecionar produto" options={recordOptions(itens)} disabled={!itens.length} />
        </div>
        <div className="admin-report-grid admin-report-footer">
          <Field name="localId" label="Local de estoque" placeholder="Selecionar local" options={recordOptions(locais)} disabled={!locais.length} />
          <Field name="setorId" label="Setor consumidor" placeholder="Selecionar setor" options={recordOptions(setores)} disabled={!setores.length} />
          <div className="admin-inline-actions">
            <Button variant="outline" type="reset">Limpar filtros</Button>
            <Button type="submit" disabled>Gerar relatório</Button>
          </div>
        </div>
      </Card>
    </form>
    <Card title="Resultado do relatório" description="A visualização será exibida conforme os parâmetros selecionados."
      action={<Button variant="outline" disabled>Exportar relatório</Button>}>
      <div className="admin-table admin-report-empty">
        <Empty title="Nenhum relatório gerado" description="Selecione um tipo de relatório e defina os filtros." icon="file-text" />
      </div>
    </Card>
  </>;
}
