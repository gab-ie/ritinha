import { useState } from 'react';
import { useAuth } from '../auth/context';
import { AdminHeading, AdminRecordLink, AdminTable } from '../components/AdminUI';
import { Button, Card, Empty, Field, Stats } from '../components/UI';
import { categories, consumerSectors, movementTypes, optionLabel, recordOptions, registrationStatuses, stockExitReasons } from '../config/administration';
import { displayCalendarDate, displayCalendarInput, readFilterValues } from '../config/dates';
import { adminRecordPaths } from '../config/navigation';
import { StockPages, StockReadStatus } from './AdminStockRead';
import { displayMinimum, lotLabel } from './inventory-fields';
import { useApiRead } from './useAttendanceRead';

const overviewIndicators = [
  ['itens', 'Itens cadastrados', 'Medicamentos, insumos e materiais em catálogo.'],
  ['estoqueBaixo', 'Estoque baixo', 'Itens ativos com saldo disponível abaixo do mínimo.'],
  ['movimentacoes', 'Movimentações recentes', 'Operações de estoque nos últimos 7 dias.'],
  ['fornecedores', 'Fornecedores ativos', 'Cadastros disponíveis para reposição.'],
];

function quantity(value, unit) {
  return value == null ? null : displayMinimum(value) + ' ' + unit;
}

function movementLabel(row) {
  if (row.motivoSaida === 'consumo') return 'Saída para consumo';
  if (row.motivoSaida) return 'Baixa por ' + optionLabel(stockExitReasons, row.motivoSaida).toLowerCase();
  return optionLabel(movementTypes, row.tipo);
}

export function AdminOverview() {
  const { requestStock } = useAuth();
  const [alertType, setAlertType] = useState('estoqueBaixo');
  const { result, retry } = useApiRead(requestStock, '/overview', { refreshOnResume: true });
  const data = result?.data;
  const visibleAlerts = data?.alertas[alertType] ?? [];

  return <>
    <AdminHeading title="Visão geral" description="Acompanhe o estoque e os fornecedores da unidade." />
    <div className="admin-inline-actions">
      <Button variant="outline" data-session-control onClick={retry}>Atualizar visão geral</Button>
    </div>
    {!data ? <Card><StockReadStatus result={result} retry={retry} /></Card> : <>
      <div className="admin-overview-stats">
        <Stats items={overviewIndicators.map(([key, title, note]) => ({ title, note, value: data.indicadores[key] }))} />
      </div>
      <div className="admin-overview-grid">
        <Card title="Movimentações recentes" description="Até 10 operações mais recentes no período."
          action={<span className="admin-period">7 dias</span>}>
          <AdminTable className="admin-table-overview" label="Movimentações recentes"
            columns={['Item', 'Tipo de movimentação', 'Quantidade', 'Data']}
            rows={data.movimentacoes.map(row => ({ id: row.id, cells: [
              row.produto, movementLabel(row), quantity(row.quantidade, row.unidade), displayCalendarInput(row.dataHora),
            ] }))}
            title="Nenhuma movimentação nos últimos 7 dias" />
        </Card>
        <Card title="Alertas de estoque" className="admin-alerts">
          <div className="admin-alert-controls" role="group" aria-label="Tipo de alerta">
            {[['estoqueBaixo', 'Estoque baixo'], ['vencimento', 'Próximos do vencimento']].map(([key, label]) => (
              <Button key={key} variant={alertType === key ? 'soft' : 'outline'} data-session-control
                aria-pressed={alertType === key} onClick={() => setAlertType(key)}>{label}</Button>
            ))}
          </div>
          <p className="admin-form-note">{alertType === 'estoqueBaixo'
            ? 'Até 10 itens ativos abaixo do mínimo.'
            : 'Até 10 lotes com saldo físico e validade até ' + data.diasParaVencimento + ' dias a partir de hoje.'}</p>
          {visibleAlerts.length ? <ul className="admin-alert-list">{visibleAlerts.map(row => (
            <li key={row.id}>
              <strong>{row.produto}</strong>
              <span>{alertType === 'estoqueBaixo'
                ? ['Disponível ' + (quantity(row.saldoDisponivel, row.unidade) ?? 'sem posição registrada'),
                  'mínimo ' + quantity(row.estoqueMinimo, row.unidade)].join(' · ')
                : lotLabel(row) + ' · ' + quantity(row.saldoFisico, row.unidade)}</span>
            </li>
          ))}</ul> : <Empty title="Nenhum alerta neste filtro" icon={null} />}
        </Card>
      </div>
    </>}
  </>;
}

const reports = [
  { value: 'posicao', label: 'Posição de estoque', description: 'Saldo atual, localização, lotes e validade dos itens.' },
  { value: 'movimentacoes', label: 'Movimentações e consumo', description: 'Entradas, saídas de consumo, baixas e transferências.' },
];

const stockSituations = [
  { value: 'abaixo_minimo', label: 'Abaixo do mínimo da unidade' },
  { value: 'proximo_vencimento', label: 'Próximo do vencimento' },
  { value: 'vencido', label: 'Vencido com saldo físico' },
];

const operations = [...movementTypes, ...stockExitReasons.map(reason => ({
  ...reason, label: movementLabel({ motivoSaida: reason.value }),
}))];

function ReportTable({ data, movements }) {
  const columns = movements
    ? ['Data e hora', 'Operação', 'Produto / código', 'Quantidade', 'Origem', 'Destino / setor', 'Ações']
    : ['Produto / código', 'Categoria', 'Situação cadastral', 'Local', 'Lote e validade', 'Físico', 'Disponível', 'Mínimo do item', 'Ações'];

  const rows = data.items.map(row => {
    const product = <>{row.produto}<br /><small>{row.codigoInterno}</small></>;
    return movements ? {
      id: row.id, cells: [displayCalendarInput(row.dataHora), movementLabel(row), product, quantity(row.quantidade, row.unidade),
        row.origem, row.destino ?? optionLabel(consumerSectors, row.setorConsumidor),
        <AdminRecordLink path={adminRecordPaths.movement} param="movementId" id={row.id}>Ver detalhes</AdminRecordLink>],
    } : {
      id: [row.itemId, row.loteId, row.localId].join('/'),
      cells: [product, optionLabel(categories, row.categoria), optionLabel(registrationStatuses, row.situacao),
        row.local ?? 'Sem posição registrada', row.loteId ? <>{lotLabel(row)}{row.vencido && <><br /><small>Vencido com saldo físico</small></>}</> : null,
        quantity(row.saldoFisico, row.unidade),
        quantity(row.saldoDisponivel, row.unidade),
        row.abaixoMinimo ? <>{quantity(row.estoqueMinimo, row.unidade)}<br /><small>Abaixo do mínimo na unidade</small></>
          : quantity(row.estoqueMinimo, row.unidade),
        <AdminRecordLink path={adminRecordPaths.item} param="itemId" id={row.itemId}>Ver item</AdminRecordLink>],
    };
  });
  return <AdminTable label="Resultado do relatório" className={movements ? 'admin-table-report-movements' : 'admin-table-report-positions'}
    columns={columns} rows={rows} title="Nenhum resultado para os filtros" icon="file-text" />;
}

export function Reports() {
  const { requestStock } = useAuth();
  const [kind, setKind] = useState('posicao');
  const [operation, setOperation] = useState('');
  const [applied, setApplied] = useState({ kind: 'posicao', filters: {} });
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const movements = kind === 'movimentacoes';
  const locations = useApiRead(requestStock, '/locations', { refreshOnResume: true, retainData: true });
  const reportEndpoint = applied.kind === 'posicao' ? 'positions' : 'movements';
  const query = new URLSearchParams({ ...applied.filters, page });
  const { result, retry } = useApiRead(requestStock, '/reports/' + reportEndpoint + '?' + query, { refreshOnResume: true });
  const data = result?.data;
  const { dataInicial, dataFinal } = applied.filters;
  const period = [dataInicial && 'desde ' + displayCalendarDate(dataInicial), dataFinal && 'até ' + displayCalendarDate(dataFinal)]
    .filter(Boolean).join(' ');
  const reportDescription = [optionLabel(reports, applied.kind),
    data?.dataOperacional && 'posição em ' + displayCalendarDate(data.dataOperacional), period].filter(Boolean).join(' · ');

  function generate(event) {
    event.preventDefault();
    const values = readFilterValues(event.currentTarget);
    if (!values) return;
    const { operacao, tipoRelatorio, ...fields } = values;
    if (fields.dataInicial && fields.dataFinal && fields.dataInicial > fields.dataFinal) {
      setError('A data inicial deve ser anterior ou igual à data final.');
      return;
    }
    if (operacao) {
      const exitReason = stockExitReasons.some(reason => reason.value === operacao);
      fields.tipo = exitReason ? 'saida' : operacao;
      if (exitReason) fields.motivoSaida = operacao;
    }
    setError('');
    setPage(1);
    setApplied({ kind: tipoRelatorio, filters: Object.fromEntries(Object.entries(fields)
      .map(([key, value]) => [key, value.trim()]).filter(([, value]) => value)) });
    retry();
  }

  return <>
    <AdminHeading title="Relatórios" description="Consulta de posição de estoque e movimentações da unidade." />
    <form className="admin-report-form" onSubmit={generate} onChange={() => setError('')}
      onReset={() => { setOperation(''); setPage(1); setApplied({ kind, filters: {} }); setError(''); retry(); }}>
      <Card title="Tipo de relatório">
        <fieldset className="admin-report-types" aria-label="Tipo de relatório">
          {reports.map(type => <label key={type.value}>
            <input type="radio" name="tipoRelatorio" value={type.value} checked={kind === type.value}
              onChange={() => { setKind(type.value); setOperation(''); }} />
            <span><strong>{type.label}</strong><small>{type.description}</small></span>
          </label>)}
        </fieldset>
      </Card>
      <Card title="Parâmetros da consulta" description={movements ? 'O período inclui as duas datas informadas.' : 'A posição mostra o saldo atual da unidade.'}>
        {movements && <div className="admin-report-grid">
          <Field name="dataInicial" label="Data inicial" type="date" />
          <Field name="dataFinal" label="Data final" type="date" />
          <Field name="operacao" label="Operação" options={operations} placeholder="Todas as operações"
            value={operation} onChange={event => setOperation(event.target.value)} />
        </div>}
        <div className="admin-report-grid">
          <Field name="localId" label={movements ? 'Origem ou destino' : 'Local de estoque'} placeholder="Todos os locais"
            options={recordOptions(locations.retainedData ?? [])} disabled={!locations.retainedData?.length} />
          <Field name="categoria" label="Categoria" options={categories} placeholder="Todas as categorias" />
          <Field name="q" label="Produto ou código interno" type="search" />
        </div>
        <div className="admin-report-grid admin-report-footer">
          {movements ? ['', 'saida', 'consumo'].includes(operation) && <Field name="setorConsumidor"
            label="Setor consumidor" options={consumerSectors} placeholder="Todos os setores" />
            : <Field name="situacaoEstoque" label="Situação de estoque" options={stockSituations} placeholder="Todas as situações" />}
          <div className="admin-inline-actions">
            <Button variant="outline" type="reset" data-session-control>Limpar filtros</Button>
            <Button type="submit" data-session-control>Gerar relatório</Button>
          </div>
        </div>
        {error && <p role="alert">{error}</p>}
        {locations.result?.error && <StockReadStatus result={locations.result} retry={locations.retry} />}
      </Card>
    </form>
    <Card title="Resultado do relatório"
      description={reportDescription}
      action={<Button variant="outline" data-session-control onClick={() => { retry(); locations.retry(); }}>Atualizar relatório</Button>}>
      {data ? <ReportTable data={data} movements={applied.kind === 'movimentacoes'} /> : <StockReadStatus result={result} retry={retry} />}
      <StockPages data={data} onPage={setPage} label="Paginação do relatório" />
    </Card>
  </>;
}
