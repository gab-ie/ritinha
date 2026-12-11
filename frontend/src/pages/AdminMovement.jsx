import { useEffect, useRef, useState } from 'react';
import { generatePath, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../auth/context';
import { Button, Card, Field, FormGrid } from '../components/UI';
import { AdminForm, AdminHeading } from '../components/AdminUI';
import { consumerSectors, movementTypes, optionLabel, recordOptions, stockExitReasons, stockUnits } from '../config/administration';
import { parseCalendarDate } from '../config/dates';
import { adminListPaths, adminRecordPaths } from '../config/navigation';
import { StockPages, StockReadStatus } from './AdminStockRead';
import { displayMinimum, lotLabel, parseInventoryDecimal } from './inventory-fields';
import { useApiRead } from './useAttendanceRead';

const descriptions = {
  entrada: 'Informe o fornecedor e o local onde o material será recebido.',
  saida: 'Registre a destinação para consumo ou a baixa administrativa.',
  transferencia: 'O saldo sai da origem e entra no destino em uma única operação.',
};
const refreshOnResume = { refreshOnResume: true, retainData: true };

function CatalogPicker({ request, name, label, display, selected, onSelect }) {
  const [query, setQuery] = useState('');
  const [term, setTerm] = useState('');
  const [page, setPage] = useState(1);
  const search = new URLSearchParams({ situacao: 'ativo', page, ...(term ? { q: term } : {}) });
  const { result, retry, retainedData } = useApiRead(request, '?' + search, refreshOnResume);
  const records = retainedData?.items ?? [];
  const options = records.map(row => ({ value: row.id, label: display(row) }));
  if (selected && !records.some(row => row.id === selected.id)) options.unshift({ value: selected.id, label: display(selected) });
  return <div>
    <FormGrid columns={2}>
      <label className="field"><span>Buscar {label.toLowerCase()}</span>
        <input type="search" value={query} onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            setTerm(query.trim());
            setPage(1);
            retry();
          }} />
      </label>
      <div className="admin-inline-actions">
        <Button variant="outline" data-session-control onClick={() => { setTerm(query.trim()); setPage(1); retry(); }}>
          Buscar
        </Button>
      </div>
    </FormGrid>
    <Field name={name} label={label} options={options} value={selected?.id ?? ''} required
      onChange={event => onSelect(records.find(row => row.id === event.target.value))} />
    {result?.error ? <StockReadStatus result={result} retry={retry} /> : !result && <p role="status">Buscando cadastros…</p>}
    {result?.data?.total === 0 && <p className="admin-form-note">Nenhum cadastro ativo encontrado.</p>}
    <StockPages data={result?.data} onPage={setPage} label={'Paginação de ' + label.toLowerCase()} />
  </div>;
}

function OriginPositions({ itemId, origin, selected, onSelect, refreshKey }) {
  const { requestStock } = useAuth();
  const [page, setPage] = useState(1);
  const search = new URLSearchParams({ itemId, localId: origin, page, comSaldo: '1' });
  const { result, retry, retainedData } = useApiRead(requestStock, '/positions?' + search, { ...refreshOnResume, refreshKey });
  const selectedPath = selected ? '/positions?' + new URLSearchParams({ itemId, localId: origin, loteId: selected.loteId }) : null;
  const selectedRead = useApiRead(requestStock, selectedPath, { refreshOnResume: true, refreshKey });
  const current = selectedRead.result?.data?.items[0];
  const records = retainedData?.items ?? [];
  const identify = row => lotLabel(row) + (row.vencido ? ' · Vencido' : '');
  const options = records.map(row => ({ value: row.loteId, label: identify(row) }));
  if (selected && !records.some(row => row.loteId === selected.loteId)) {
    options.unshift({ value: selected.loteId, label: identify(current ?? selected) });
  }
  return <>
    <div>
      <Field name="loteId" label="Lote ou agrupamento de origem" options={options} required
        value={selected?.loteId ?? ''} onChange={event => onSelect(records.find(row => row.loteId === event.target.value))} />
      {result?.data?.total === 0 && <p className="admin-form-note">Nenhuma posição com saldo físico neste local.</p>}
      {(!result || result.error) && <StockReadStatus result={result} retry={retry} />}
      <StockPages data={result?.data} onPage={setPage} label="Paginação de lotes da origem" />
    </div>
    {selected && <div aria-live="polite">
      {current ? <p className="admin-form-note">Físico {displayMinimum(current.saldoFisico)} {current.unidade}
        {' · '}Disponível {displayMinimum(current.saldoDisponivel)} {current.unidade}
        {current.saldoFisico === '0' && ' · Posição sem saldo físico'}</p>
        : selectedRead.result?.data ? <p className="admin-form-note">A posição selecionada está indisponível.</p>
          : <StockReadStatus result={selectedRead.result} retry={selectedRead.retry} />}
    </div>}
  </>;
}

export function NewMovement() {
  const { requestStockItems } = useAuth();
  const [params] = useSearchParams();
  const requested = params.get('itemId');
  const type = movementTypes.some(row => row.value === params.get('tipo')) ? params.get('tipo') : 'entrada';
  const { result } = useApiRead(requestStockItems, requested ? '/' + encodeURIComponent(requested) : null);
  if (requested && !result) return <><AdminHeading title="Registrar movimentação" /><Card><StockReadStatus /></Card></>;
  return <MovementEditor key={requested} initialItem={result?.data} initialType={type} />;
}

function MovementEditor({ initialItem, initialType }) {
  const { requestStock, requestStockItems, requestSuppliers } = useAuth();
  const navigate = useNavigate();
  const [type, setType] = useState(initialType);
  const [item, setItem] = useState(initialItem);
  const [supplier, setSupplier] = useState();
  const [origin, setOrigin] = useState('');
  const [destination, setDestination] = useState('');
  const [position, setPosition] = useState();
  const [balanceRevision, setBalanceRevision] = useState(0);
  const [reason, setReason] = useState('');
  const [confirmation, setConfirmation] = useState(null);
  const [status, setStatus] = useState({});
  const inFlight = useRef(null);
  const entry = type === 'entrada';
  const exit = type === 'saida';
  const transfer = type === 'transferencia';
  const tracksLot = ['lote', 'lote_validade'].includes(item?.controleLoteValidade);
  const tracksExpiration = ['validade', 'lote_validade'].includes(item?.controleLoteValidade);
  const locationRead = useApiRead(requestStock, '/locations', refreshOnResume);
  const locations = locationRead.retainedData ?? [];
  const availableLocations = recordOptions(locations);

  useEffect(() => () => inFlight.current?.abort(), []);

  function changeType(next) {
    setType(next);
    setPosition(undefined);
    setReason('');
    setStatus({});
    if (next === 'entrada') setOrigin('');
    if (next === 'saida') setDestination('');
  }

  function review(event) {
    event.preventDefault();
    if (confirmation || inFlight.current) return;
    if (!item || !locations.length || (entry ? !supplier : !position)) {
      setStatus({ error: 'Confira o item, os locais e os dados da operação.' });
      return;
    }
    const form = new FormData(event.currentTarget);
    const amount = parseInventoryDecimal(form.get('quantidade').trim());
    if (!amount || !/[1-9]/.test(amount)) {
      setStatus({ error: 'Informe uma quantidade positiva com até nove dígitos inteiros e três casas decimais.' });
      return;
    }
    const body = {
      itemId: item.id, quantidade: amount, unidadeEsperada: item.unidade, chave: crypto.randomUUID(),
      referencia: form.get('referencia').trim() || null, observacao: form.get('observacao').trim() || null,
    };
    if (!exit) body.localDestinoId = destination;
    if (!entry) Object.assign(body, { localOrigemId: origin, loteId: position.loteId });
    if (entry) {
      body.fornecedorId = supplier.id;
      if (tracksLot) body.numeroLote = form.get('numeroLote').trim();
      if (tracksExpiration) {
        body.validade = parseCalendarDate(form.get('validade'));
        if (!body.validade) {
          setStatus({ error: 'Informe uma data de validade válida.' });
          return;
        }
      }
    }
    if (exit) {
      body.motivoSaida = reason;
      if (reason === 'consumo') body.setorConsumidor = form.get('setorConsumidor');
    }
    const originName = locations.find(row => row.id === origin)?.nome;
    const places = [entry ? supplier.razaoSocial : originName, exit
      ? optionLabel(consumerSectors, body.setorConsumidor) ?? optionLabel(stockExitReasons, reason)
      : locations.find(row => row.id === destination)?.nome];
    setStatus({});
    const lot = entry ? (body.numeroLote || body.validade ? lotLabel(body) : null) : lotLabel(position);
    setConfirmation({ body, description: [item.nome, displayMinimum(amount) + ' ' + item.unidade, lot,
      places.filter(Boolean).join(' → ')].filter(Boolean).join(' · ') });
  }

  async function confirm() {
    if (!confirmation || inFlight.current) return;
    const abort = new AbortController();
    inFlight.current = abort;
    setStatus({ pending: true });
    try {
      const saved = await requestStock('/movements/' + type, { method: 'POST', body: confirmation.body, signal: abort.signal });
      if (!abort.signal.aborted) navigate(generatePath(adminRecordPaths.movement, { movementId: saved.id }), {
        replace: true, state: { message: 'Movimentação registrada.' },
      });
    } catch (error) {
      if (!abort.signal.aborted) {
        if ([400, 403, 404, 409, 422].includes(error.status)) {
          if (error.code === 'stock_insufficient') setBalanceRevision(revision => revision + 1);
          setConfirmation(null);
          setStatus({ error: error.message });
        } else {
          setStatus({ uncertain: true, error: 'Não foi possível confirmar a gravação. Reenvie esta mesma confirmação ou consulte o histórico antes de iniciar outra movimentação.' });
        }
      }
    } finally {
      inFlight.current = null;
    }
  }

  const destinationField = <Field name="localDestinoId" label="Local de destino" options={
    transfer ? availableLocations.filter(option => option.value !== origin) : availableLocations
  } value={destination} required onChange={event => setDestination(event.target.value)} />;

  return <AdminForm title="Registrar movimentação" back={adminListPaths.movimentacoes} submitLabel="Revisar movimentação"
    onSubmit={confirmation ? undefined : review} pending={status.pending}>
    {status.error && <p className="login-message" role="alert">{status.error}</p>}
    <fieldset className="admin-form-fields" disabled={Boolean(confirmation)} aria-label="Dados da movimentação">
      <Card title="Tipo e identificação">
        <FormGrid columns={2}>
          <fieldset className="admin-type-control">
            <legend>Tipo de movimentação</legend>
            <div className="admin-segments">
              {movementTypes.map(option => <label key={option.value}>
                <input name="tipo" type="radio" value={option.value} checked={type === option.value} onChange={() => changeType(option.value)} />
                <span>{option.label}</span>
              </label>)}
            </div>
          </fieldset>
          <CatalogPicker request={requestStockItems} name="itemId" label="Produto" selected={item}
            display={row => row.nome + ' · ' + row.codigoInterno}
            onSelect={row => { setItem(row); setPosition(undefined); }} />
          <Field name="quantidade" label="Quantidade" hint={optionLabel(stockUnits, item?.unidade)}
            required inputMode="decimal" placeholder="Ex. 1,250" />
          {entry ? destinationField : <Field name="localOrigemId" label="Local de origem" options={availableLocations}
            value={origin} required onChange={event => {
              const next = event.target.value;
              setOrigin(next);
              setPosition(undefined);
              if (next === destination) setDestination('');
            }} />}
        </FormGrid>
        {locationRead.result?.error && <StockReadStatus result={locationRead.result} retry={locationRead.retry} />}
      </Card>
      <Card title="Informações da operação" description={descriptions[type]}>
        <FormGrid columns={2}>
          {entry && <>
            <CatalogPicker request={requestSuppliers} name="fornecedorId" label="Fornecedor" selected={supplier}
              onSelect={setSupplier} display={row => row.razaoSocial} />
            {tracksLot && <Field key={item.id + '/lot'} name="numeroLote" label="Número do lote" required />}
            {tracksExpiration && <Field key={item.id + '/date'} name="validade" label="Validade" type="date" required />}
          </>}
          {exit && <>
            <Field name="motivoSaida" label="Motivo da saída" options={stockExitReasons} value={reason}
              required onChange={event => setReason(event.target.value)} />
            {reason === 'consumo' && <Field name="setorConsumidor" label="Setor consumidor" options={consumerSectors} required />}
          </>}
          {transfer && destinationField}
          {!entry && origin && item && <OriginPositions key={item.id + '/' + origin} itemId={item.id} origin={origin}
            selected={position} onSelect={setPosition} refreshKey={balanceRevision} />}
        </FormGrid>
      </Card>
      <Card title="Documento e registro">
        <FormGrid columns={2}>
          <Field name="referencia" label="Referência do documento" />
          <Field name="observacao" label={exit && reason && reason !== 'consumo' ? 'Justificativa da baixa' : 'Observação'}
            required={exit && Boolean(reason) && reason !== 'consumo'} />
        </FormGrid>
      </Card>
    </fieldset>
    {confirmation && <Card title={'Confirmar ' + optionLabel(movementTypes, type).toLowerCase()}>
      <p role="status">{confirmation.description}</p>
      <div className="admin-inline-actions">
        {!status.uncertain && <Button variant="outline" onClick={() => { setConfirmation(null); setStatus({}); }}>Voltar à edição</Button>}
        <Button onClick={confirm}>{status.uncertain ? 'Reenviar confirmação' : 'Confirmar movimentação'}</Button>
      </div>
    </Card>}
  </AdminForm>;
}
