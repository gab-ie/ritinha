import { useEffect, useRef, useState } from 'react';
import { generatePath, useLocation, useNavigate, useParams } from 'react-router';
import { useAuth } from '../auth/context';
import { Button, Card, Field, FormGrid } from '../components/UI';
import { AdminForm, AdminHeading, AdminRecordLink, AdminUnavailable } from '../components/AdminUI';
import { categories, optionLabel, registrationStatuses, states, stockControls, stockUnits } from '../config/administration';
import { adminCreatePaths, adminListPaths, adminRecordPaths } from '../config/navigation';
import { displayCalendarInput } from '../config/dates';
import { AdminList } from './Admin';
import { StockPositions } from './AdminStockRead';
import { displayCnpj, displayMinimum, displayPhone, displayPostalCode, inventoryPayload } from './inventory-fields';
import { useApiRead } from './useAttendanceRead';

const statusField = { name: 'situacao', label: 'Situação cadastral no Rita', options: registrationStatuses, required: true, initial: 'ativo' };
const supplier = {
  list: 'fornecedores', name: 'fornecedor', title: 'fornecedor', record: 'Fornecedor', param: 'fornecedorId',
  detail: adminRecordPaths.supplier, edit: adminRecordPaths.editSupplier,
  groups: [
    { title: 'Identificação da empresa', fields: [
      { name: 'razaoSocial', label: 'Razão social', required: true },
      { name: 'nomeFantasia', label: 'Nome fantasia' },
      { name: 'cnpj', label: 'CNPJ', required: true, format: displayCnpj },
      statusField,
    ] },
    { title: 'Contato', fields: [
      { name: 'email', label: 'E-mail', type: 'email' },
      { name: 'telefone', label: 'Telefone', type: 'tel', format: displayPhone },
    ] },
    { title: 'Endereço', fields: [
      { name: 'cep', label: 'CEP', inputMode: 'numeric', format: displayPostalCode },
      { name: 'logradouro', label: 'Logradouro' },
      { name: 'numero', label: 'Número' },
      { name: 'complemento', label: 'Complemento' },
      { name: 'bairro', label: 'Bairro' },
      { name: 'municipio', label: 'Município' },
      { name: 'uf', label: 'UF', options: states },
    ] },
  ],
};
const item = {
  list: 'estoque', name: 'item', title: 'item de estoque', record: 'Item', param: 'itemId',
  detail: adminRecordPaths.item, edit: adminRecordPaths.editItem,
  groups: [
    { title: 'Identificação do item', fields: [
      { name: 'nome', label: 'Nome do item', required: true },
      { name: 'codigoInterno', label: 'Código interno', required: true, immutable: true },
      { name: 'categoria', label: 'Categoria', options: categories, required: true },
      { name: 'unidade', label: 'Unidade de medida', options: stockUnits, required: true },
      { name: 'descricao', label: 'Descrição' },
    ] },
    { title: 'Controle de estoque', fields: [
      { name: 'estoqueMinimo', label: 'Estoque mínimo', hint: 'Até 3 casas decimais para unidades fracionáveis',
        inputMode: 'decimal', format: displayMinimum },
      { name: 'controleLoteValidade', label: 'Controle de lote / validade', options: stockControls, required: true, initial: 'nenhum' },
      statusField,
    ] },
  ],
};

function useCatalogRequest(catalog) {
  const { requestSuppliers, requestStockItems } = useAuth();
  return catalog === supplier ? requestSuppliers : requestStockItems;
}

function errorMessage(error, saving = false) {
  if (error.status === 400 || error.status === 404 || error.status === 409 || error.status === 422) return error.message;
  if (error.status === 403) return 'A operação foi recusada. Confira seu acesso.';
  return saving ? 'Não foi possível confirmar o salvamento. Consulte o cadastro antes de tentar novamente.'
    : 'Não foi possível consultar os cadastros.';
}

function ReadStatus({ result, retry }) {
  if (!result) return <p role="status">Carregando cadastros…</p>;
  return <>
    <p role="alert">{errorMessage(result.error)}</p>
    <Button variant="outline" data-session-control onClick={retry}>Tentar novamente</Button>
  </>;
}

export function CatalogList({ suppliers = false }) {
  const catalog = suppliers ? supplier : item;
  const request = useCatalogRequest(catalog);
  const [filters, setFilters] = useState({});
  const [page, setPage] = useState(1);
  const query = new URLSearchParams({ ...filters, page, ...(suppliers ? {} : { saldos: '1' }) });
  const { result, retry } = useApiRead(request, '?' + query, { refreshOnResume: true });
  const data = result?.data;
  const last = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.limit ?? 20)));

  function apply({ busca, ...fields }) {
    setPage(1);
    setFilters(Object.fromEntries(Object.entries({ q: busca, ...fields }).map(([key, value]) =>
      [key, value.trim()]).filter(([, value]) => value)));
  }

  return <AdminList kind={catalog.list} registros={data?.items} onFilter={apply} onRefresh={retry}
    filtered={Object.keys(filters).length > 0}
    notice={data ? undefined : <ReadStatus result={result} retry={retry} />}
    pagination={data && (last > 1 || page > 1) && <nav className="form-actions" aria-label="Paginação dos cadastros">
      <Button variant="outline" data-session-control disabled={page === 1} onClick={() => setPage(Math.min(last, page - 1))}>Anterior</Button>
      <span role="status">Página {page} de {last}</span>
      <Button variant="outline" data-session-control disabled={page >= last} onClick={() => setPage(page + 1)}>Próxima</Button>
    </nav>} />;
}

function displayField(field, value) {
  if (value == null) return undefined;
  if (field.format) return field.format(value);
  return field.options && typeof field.options[0] !== 'string' ? optionLabel(field.options, value) : value;
}

function DetailFields({ fields }) {
  return <dl className="admin-detail-grid">{fields.map(([label, value]) =>
    <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}</dl>;
}

function Details({ catalog, record, retry }) {
  const { state } = useLocation();
  return <>
    <AdminHeading title={'Detalhes do ' + catalog.name} />
    {state?.message && <p className="helper-banner" role="status">{state.message}</p>}
    {catalog.groups.map(group => <Card key={group.title} title={group.title}>
      <DetailFields fields={group.fields.map(field => [field.label, displayField(field, record[field.name])])} />
    </Card>)}
    {catalog === item && <>
      <Card title="Saldos da unidade" description={record.saldoFisico === null ? 'Nenhuma movimentação registrada para este item.' : undefined}>
        <DetailFields fields={[
          ['Saldo físico total', record.saldoFisico == null ? null : displayMinimum(record.saldoFisico) + ' ' + record.unidade],
          ['Saldo disponível total', record.saldoDisponivel == null ? null : displayMinimum(record.saldoDisponivel) + ' ' + record.unidade],
          ['Validade mais próxima', displayCalendarInput(record.validadeMaisProxima) || null],
        ]} />
      </Card>
      <StockPositions itemId={record.id} />
    </>}
    <Card title="Registro no Rita">
      <DetailFields fields={[
        ['Criado em', displayCalendarInput(record.createdAt)],
        ['Atualizado em', displayCalendarInput(record.updatedAt)],
      ]} />
      <div className="admin-inline-actions">
        <Button variant="outline" to={adminListPaths[catalog.list]}>Voltar à listagem</Button>
        <Button variant="outline" data-session-control onClick={retry}>Atualizar detalhes</Button>
        <AdminRecordLink path={catalog.edit} param={catalog.param} id={record.id}>Editar {catalog.name}</AdminRecordLink>
        {catalog === item && record.situacao === 'ativo' && <Button
          to={adminCreatePaths.movimentacoes + '?' + new URLSearchParams({ itemId: record.id })}>Nova movimentação</Button>}
      </div>
    </Card>
  </>;
}

function CatalogEditor({ catalog, request, initialRecord, observed, refreshError, retry }) {
  const navigate = useNavigate();
  const [record] = useState(initialRecord);
  const [status, setStatus] = useState({});
  const pending = useRef(null);
  const original = Object.fromEntries(catalog.groups.flatMap(group => group.fields.map(field => [
    field.name, field.format ? field.format(record?.[field.name]) : record?.[field.name] ?? field.initial,
  ])));
  const currentLink = record && generatePath(catalog.detail, { [catalog.param]: record.id });
  const conflict = status.conflict || Boolean(record && observed && observed.revision !== record.revision);
  useEffect(() => () => pending.current?.abort(), []);

  async function save(event) {
    event.preventDefault();
    if (pending.current) return;
    let body;
    try {
      body = inventoryPayload(new FormData(event.currentTarget), record ? original : {});
    } catch (error) {
      setStatus({ error: error.message });
      return;
    }
    if (record && !Object.keys(body).length) {
      setStatus({ message: 'Nenhuma alteração para salvar.' });
      return;
    }
    if (record) body.expectedRevision = record.revision;
    const abort = new AbortController();
    pending.current = abort;
    setStatus({ pending: true });
    try {
      const saved = await request(record ? '/' + record.id : '', {
        method: record ? 'PATCH' : 'POST', body, signal: abort.signal,
      });
      if (!abort.signal.aborted) {
        navigate(generatePath(catalog.detail, { [catalog.param]: saved.id }), {
          replace: true, state: { message: record ? 'Alterações salvas.' : 'Cadastro salvo.' },
        });
      }
    } catch (error) {
      if (!abort.signal.aborted) setStatus({ error: errorMessage(error, true), conflict: error.code === 'INVENTORY_EDIT_CONFLICT' });
    } finally {
      pending.current = null;
    }
  }

  return <AdminForm title={(record ? 'Editar ' : 'Cadastrar ') + catalog.title} back={adminListPaths[catalog.list]}
    submitLabel={record ? 'Salvar alterações' : 'Salvar cadastro'} onSubmit={save} pending={status.pending}>
    {status.message && <p className="helper-banner" role="status">{status.message}</p>}
    {status.error && <p className="login-message" role="alert">{status.error}</p>}
    {refreshError && <div className="helper-banner">
      <p role="alert">Não foi possível atualizar a consulta. Seu rascunho continua nesta tela.</p>
      <Button variant="outline" data-session-control onClick={retry}>Tentar atualizar a consulta</Button>
    </div>}
    {conflict && <div className="helper-banner">
      <p role="status">O cadastro foi atualizado em outra sessão. Seu rascunho continua nesta tela.</p>
      <Button variant="outline" to={currentLink} target="_blank" rel="noopener">Consultar versão atual em nova aba</Button>
    </div>}
    {catalog.groups.map(group => <Card key={group.title} title={group.title}>
      <FormGrid columns={2}>
        {group.fields.map(({ format, immutable, initial, ...field }) =>
          <Field key={field.name} {...field} readOnly={Boolean(immutable && record)}
            defaultValue={original[field.name] ?? initial ?? ''}
            onBlur={format && (event => { event.target.value = format(event.target.value); })} />)}
      </FormGrid>
    </Card>)}
  </AdminForm>;
}

function ReadCatalog({ catalog, request, id, editing }) {
  const suffix = catalog === item && !editing ? '?saldos=1' : '';
  const { result, retry, retainedData } = useApiRead(request, '/' + encodeURIComponent(id) + suffix,
    { refreshOnResume: true, retainData: editing });
  const title = editing ? 'Editar ' + catalog.title : 'Detalhes do ' + catalog.name;
  if (editing && retainedData) return <CatalogEditor catalog={catalog} request={request}
    initialRecord={retainedData} observed={result?.data} refreshError={result?.error} retry={retry} />;
  if (result?.data) return <Details catalog={catalog} record={result.data} retry={retry} />;
  if ([400, 404].includes(result?.error?.status)) {
    return <AdminUnavailable title={title} recordName={catalog.record} back={adminListPaths[catalog.list]} />;
  }
  return <><AdminHeading title={title} /><Card><ReadStatus result={result} retry={retry} /></Card></>;
}

export function CatalogRecord({ suppliers = false, editing = false, creating = false }) {
  const catalog = suppliers ? supplier : item;
  const request = useCatalogRequest(catalog);
  const id = useParams()[catalog.param];
  if (creating) return <CatalogEditor key={catalog.list} catalog={catalog} request={request} />;
  return <ReadCatalog key={id + (editing ? '/edit' : '')} catalog={catalog} request={request} id={id} editing={editing} />;
}
