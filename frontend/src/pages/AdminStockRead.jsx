import { useState } from 'react';
import { useLocation, useParams } from 'react-router';
import { useAuth } from '../auth/context';
import { AdminHeading, AdminRecordLink, AdminTable, AdminUnavailable } from '../components/AdminUI';
import { Button, Card, Field } from '../components/UI';
import { consumerSectors, movementTypes, optionLabel, recordOptions, stockExitReasons } from '../config/administration';
import { displayCalendarDate, displayCalendarInput } from '../config/dates';
import { adminListPaths, adminRecordPaths } from '../config/navigation';
import { AdminList } from './Admin';
import { displayMinimum } from './inventory-fields';
import { useApiRead } from './useAttendanceRead';

export function StockReadStatus({ result, retry }) {
  if (!result) return <p role="status">Carregando estoque…</p>;
  return <>
    <p role="alert">{result.error.status === 422 ? result.error.message : 'Não foi possível consultar o estoque.'}</p>
    <Button variant="outline" data-session-control onClick={retry}>Tentar novamente</Button>
  </>;
}

export function StockPages({ data, onPage, label }) {
  if (!data) return null;
  const last = Math.max(1, Math.ceil(data.total / data.limit));
  if (last === 1 && data.page === 1) return null;
  return <nav className="form-actions" aria-label={label}>
    <Button variant="outline" data-session-control disabled={data.page === 1}
      onClick={() => onPage(Math.min(last, data.page - 1))}>Anterior</Button>
    <span role="status">Página {data.page} de {last}</span>
    <Button variant="outline" data-session-control disabled={data.page >= last}
      onClick={() => onPage(data.page + 1)}>Próxima</Button>
  </nav>;
}

export function MovementHistory() {
  const { requestStock } = useAuth();
  const [filters, setFilters] = useState({});
  const [page, setPage] = useState(1);
  const locations = useApiRead(requestStock, '/locations', { refreshOnResume: true, retainData: true });
  const { result, retry } = useApiRead(requestStock, '/movements?' + new URLSearchParams({ ...filters, page }),
    { refreshOnResume: true });
  const data = result?.data;

  function apply({ busca, ...values }) {
    setPage(1);
    setFilters(Object.fromEntries(Object.entries({ q: busca.trim(), ...values }).filter(([, value]) => value)));
  }

  return <>
    {locations.result?.error && <StockReadStatus result={locations.result} retry={locations.retry} />}
    <AdminList kind="movimentacoes" registros={data?.items} onFilter={apply} onRefresh={() => { retry(); locations.retry(); }}
      origensDestinos={recordOptions(locations.retainedData ?? [])} filtered={Object.keys(filters).length > 0}
      notice={data ? undefined : <StockReadStatus result={result} retry={retry} />}
      pagination={<StockPages data={data} onPage={setPage} label="Paginação de movimentações" />} />
  </>;
}

export function MovementDetails() {
  const { requestStock } = useAuth();
  const { movementId } = useParams();
  const { state } = useLocation();
  const { result, retry } = useApiRead(requestStock, '/movements/' + encodeURIComponent(movementId), { refreshOnResume: true });
  const row = result?.data;
  const title = 'Detalhes da movimentação';
  if ([400, 404].includes(result?.error?.status)) {
    return <AdminUnavailable title={title} recordName="Registro" back={adminListPaths.movimentacoes} />;
  }
  return <>
    <AdminHeading title={title} />
    {state?.message && <p className="helper-banner" role="status">{state.message}</p>}
    <Card title={row && optionLabel(movementTypes, row.tipo)}>
      {row ? <dl className="admin-detail-grid">{[
        ['Produto', row.produto], ['Código interno', row.codigoInterno], ['Quantidade', displayMinimum(row.quantidade) + ' ' + row.unidade],
        ['Lote', row.numeroLote ?? 'Sem número de lote'], ['Validade', displayCalendarDate(row.validade) || null],
        ['Origem', row.origem], ['Destino', row.destino], ['Fornecedor', row.fornecedor],
        ['Motivo da saída', optionLabel(stockExitReasons, row.motivoSaida)],
        ['Setor consumidor', optionLabel(consumerSectors, row.setorConsumidor)], ['Referência', row.referencia],
        ['Observação', row.observacao], ['Responsável', row.responsavel], ['Data e hora', displayCalendarInput(row.dataHora)],
      ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}</dl>
        : <StockReadStatus result={result} retry={retry} />}
      <div className="admin-inline-actions">
        <Button variant="outline" to={adminListPaths.movimentacoes}>Voltar à listagem</Button>
        {row && <Button variant="outline" data-session-control onClick={retry}>Atualizar detalhes</Button>}
        {row && <AdminRecordLink path={adminRecordPaths.item} param="itemId" id={row.itemId}>Ver item</AdminRecordLink>}
      </div>
    </Card>
  </>;
}

export function StockPositions({ itemId }) {
  const { requestStock } = useAuth();
  const [page, setPage] = useState(1);
  const [local, setLocal] = useState('');
  const locations = useApiRead(requestStock, '/locations', { refreshOnResume: true, retainData: true });
  const query = new URLSearchParams({ itemId, page, ...(local ? { localId: local } : {}) });
  const { result, retry } = useApiRead(requestStock, '/positions?' + query, { refreshOnResume: true });
  const data = result?.data;
  return <Card title="Lotes e saldos por local"
    action={<Button variant="outline" data-session-control onClick={() => { retry(); locations.retry(); }}>Atualizar posições</Button>}>
    <Field label="Local de estoque" options={recordOptions(locations.retainedData ?? [])} placeholder="Todos os locais"
      value={local} onChange={event => { setLocal(event.target.value); setPage(1); }} />
    {locations.result?.error && <StockReadStatus result={locations.result} retry={locations.retry} />}
    {data ? <AdminTable label="Lotes e saldos por local" title="Nenhuma posição de estoque neste filtro" className="admin-table-positions"
      columns={['Local', 'Lote', 'Validade', 'Saldo físico', 'Saldo disponível', 'Condição']}
      rows={data.items.map(row => ({ id: row.loteId + '/' + row.localId, cells: [
        row.local, row.numeroLote ?? 'Sem número de lote', displayCalendarDate(row.validade) || null,
        displayMinimum(row.saldoFisico) + ' ' + row.unidade, displayMinimum(row.saldoDisponivel) + ' ' + row.unidade,
        row.vencido ? 'Vencido' : row.validade ? 'Dentro da validade' : 'Sem controle de validade',
      ] }))} /> : <StockReadStatus result={result} retry={retry} />}
    <StockPages data={data} onPage={setPage} label="Paginação de posições de estoque" />
  </Card>;
}
