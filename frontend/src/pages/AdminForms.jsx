import { useParams } from 'react-router';
import { Button, Card, Field, FormGrid } from '../components/UI';
import { AdminForm, AdminHeading, AdminRecordLink, AdminTable, AdminUnavailable } from '../components/AdminUI';
import { categories, optionLabel, recordOptions, registrationStatuses, stockControls } from '../config/administration';
import { adminCreatePaths, adminListPaths, adminRecordPaths } from '../config/navigation';

function matchesRecord(record, id) {
  return Boolean(id?.trim() && record?.id != null && String(record.id) === id);
}

export function ItemDetails({ item, lotes = [], preview = false }) {
  const { itemId } = useParams();
  const back = adminListPaths.estoque;

  if (!preview && !matchesRecord(item, itemId)) {
    return <AdminUnavailable title="Detalhes do item" recordName="Item" back={back} backLabel="Voltar ao estoque" />;
  }

  const fields = [
    ['Produto', item?.nome], ['Código interno', item?.codigoInterno],
    ['Categoria', optionLabel(categories, item?.categoria)], ['Unidade de medida', item?.unidade],
    ['Saldo físico total', item?.saldoFisico], ['Saldo disponível', item?.saldoDisponivel],
    ['Estoque mínimo', item?.estoqueMinimo], ['Situação do cadastro', optionLabel(registrationStatuses, item?.situacao)],
  ];

  return <>
    <AdminHeading title="Detalhes do item" description="Consulte o catálogo, lotes e saldos por local de armazenamento." />
    <Card title="Identificação do item">
      <dl className="admin-detail-grid">{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}</dl>
      <div className="admin-inline-actions">
        <Button to={back} variant="outline">Voltar ao estoque</Button>
        {preview ? <>
          <Button variant="outline" disabled>Editar item</Button>
          <Button disabled>Nova movimentação</Button>
        </> : <>
          <AdminRecordLink path={adminRecordPaths.editItem} param="itemId" id={itemId}>Editar item</AdminRecordLink>
          <Button to={`${adminCreatePaths.movimentacoes}?${new URLSearchParams({ itemId })}`}>Nova movimentação</Button>
        </>}
      </div>
    </Card>
    <Card title="Lotes e localizações" description="Consulte os saldos de cada lote por local, inclusive os indisponíveis para consumo.">
      <AdminTable label="Lotes e localizações" columns={['Lote', 'Validade', 'Local de armazenamento', 'Saldo físico', 'Disponível', 'Situação']}
        rows={lotes.map(lote => ({ id: JSON.stringify([lote.loteId, lote.localId]), cells: [
          lote.numeroLote, lote.validade, lote.local, lote.saldoFisico,
          lote.bloqueado || lote.vencido ? 0 : lote.saldoDisponivel, lote.situacao,
        ] }))}
        title="Nenhum lote ou saldo registrado" description="Os saldos por local serão exibidos após as movimentações." />
    </Card>
  </>;
}

export function ItemForm({ item, locais = [], unidades = [], editing = false, preview = false }) {
  const { itemId } = useParams();
  const title = editing ? 'Editar item de estoque' : 'Cadastrar item de estoque';
  const back = adminListPaths.estoque;

  if (editing && !preview && !matchesRecord(item, itemId)) {
    return <AdminUnavailable title={title} recordName="Item" back={back} />;
  }

  return <AdminForm title={title} description="Dados do produto e parâmetros de controle." back={back}
    submitLabel={editing ? 'Salvar alterações' : 'Salvar cadastro'} preview={preview}>
    <Card title="Identificação do item" description="Dados do catálogo, independentes dos lotes recebidos.">
      <FormGrid columns={2}>
        <Field name="nome" label="Nome ou descrição do item" placeholder="Informar nome do produto" defaultValue={item?.nome} />
        <Field name="codigoInterno" label="Código interno" placeholder="Informar código de identificação" defaultValue={item?.codigoInterno} />
        <Field name="categoria" label="Categoria" placeholder="Selecionar categoria" options={categories} defaultValue={item?.categoria} />
        <Field name="unidadeId" label="Unidade de medida" placeholder="Selecionar unidade" options={recordOptions(unidades)}
          defaultValue={item?.unidadeId} disabled={!unidades.length} />
      </FormGrid>
    </Card>
    <Card title="Controle de estoque" description="Parâmetros utilizados nos alertas e consultas.">
      <FormGrid columns={2}>
        <Field name="estoqueMinimo" label="Estoque mínimo" type="number" min={0} step="any"
          placeholder="Informar quantidade mínima" defaultValue={item?.estoqueMinimo} />
        <Field name="localPadraoId" label="Localização padrão" placeholder="Selecionar local de armazenamento" options={recordOptions(locais)}
          defaultValue={item?.localPadraoId} disabled={!locais.length} />
        <Field name="controleLoteValidade" label="Controle de lote / validade" placeholder="Selecionar exigência de controle"
          options={stockControls} defaultValue={item?.controleLoteValidade} />
        <Field name="situacao" label="Situação cadastral" placeholder="Selecionar situação"
          options={registrationStatuses} defaultValue={item?.situacao} />
      </FormGrid>
      <p className="admin-form-note">O saldo é gerado pelas movimentações.</p>
    </Card>
  </AdminForm>;
}

export function SupplierForm({ fornecedor, editing = false, preview = false }) {
  const { fornecedorId } = useParams();
  const title = editing ? 'Editar fornecedor' : 'Cadastrar fornecedor';
  const back = adminListPaths.fornecedores;

  if (editing && !preview && !matchesRecord(fornecedor, fornecedorId)) {
    return <AdminUnavailable title={title} recordName="Fornecedor" back={back} />;
  }

  return <AdminForm title={title} description="Dados cadastrais e canais de contato da empresa." back={back}
    submitLabel={editing ? 'Salvar alterações' : 'Salvar cadastro'} preview={preview}>
    <Card title="Identificação da empresa" description="Informações para localizar e relacionar o fornecedor às entradas.">
      <FormGrid columns={2}>
        <Field name="razaoSocial" label="Razão social" placeholder="Informar razão social" defaultValue={fornecedor?.razaoSocial} />
        <Field name="nomeFantasia" label="Nome fantasia" placeholder="Informar nome fantasia" defaultValue={fornecedor?.nomeFantasia} />
        <Field name="cnpj" label="CNPJ" placeholder="Informar CNPJ" defaultValue={fornecedor?.cnpj} />
        <Field name="situacao" label="Situação cadastral no Rita" placeholder="Selecionar situação"
          options={registrationStatuses} defaultValue={fornecedor?.situacao} />
      </FormGrid>
    </Card>
    <Card title="Contato" description="Informações administrativas do fornecedor.">
      <FormGrid columns={2}>
        <Field name="email" label="E-mail" type="email" placeholder="Informar endereço de e-mail" defaultValue={fornecedor?.email} />
        <Field name="telefone" label="Telefone" type="tel" placeholder="Informar telefone" defaultValue={fornecedor?.telefone} />
      </FormGrid>
    </Card>
    <Card title="Endereço" description="Localização do estabelecimento.">
      <FormGrid columns={2}>
        <Field name="cep" label="CEP" inputMode="numeric" placeholder="Informar CEP" defaultValue={fornecedor?.cep} />
        <Field name="logradouro" label="Logradouro" placeholder="Informar endereço" defaultValue={fornecedor?.logradouro} />
        <Field name="numeroComplemento" label="Número / complemento" placeholder="Informar número e complemento" defaultValue={fornecedor?.numeroComplemento} />
        <Field name="municipioUf" label="Município / UF" placeholder="Informar município e UF" defaultValue={fornecedor?.municipioUf} />
      </FormGrid>
    </Card>
  </AdminForm>;
}
