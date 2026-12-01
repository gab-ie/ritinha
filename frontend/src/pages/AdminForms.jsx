import { useParams } from 'react-router';
import { Button, Card, Field, FormGrid } from '../components/UI';
import { AdminForm, AdminHeading, AdminRecordLink, AdminTable, AdminUnavailable } from '../components/AdminUI';
import { accountStatuses, categories, optionLabel, profiles, recordOptions, registrationStatuses, states, stockControls } from '../config/administration';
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

export function UserForm({ usuario, unidades = [], editing = false, preview = false }) {
  const { userId } = useParams();
  const title = editing ? 'Editar usuário' : 'Cadastrar usuário';
  const back = adminListPaths.usuarios;

  if (editing && !preview && !matchesRecord(usuario, userId)) {
    return <AdminUnavailable title={title} recordName="Usuário" back={back} />;
  }

  return <AdminForm title={title} back={back} description={editing
    ? 'Atualize os dados, o vínculo e o perfil da conta.' : 'Identificação, vínculo institucional e perfil de acesso.'}
    submitLabel={editing ? 'Salvar alterações' : 'Salvar cadastro'} preview={preview}>
    <Card title="Dados do usuário" description={editing ? 'Consulte e atualize as informações cadastrais.' : 'Identificação da conta individual.'}>
      <FormGrid columns={2}>
        <Field name="nomeCompleto" label="Nome completo" placeholder="Informar nome completo" defaultValue={usuario?.nomeCompleto} />
        <Field name="email" label="E-mail institucional" type="email" placeholder="Informar endereço de e-mail" defaultValue={usuario?.email} />
        <Field name="login" label="Identificação do usuário" placeholder="Informar identificador ou login" defaultValue={usuario?.login} />
        <Field name="situacao" label="Situação da conta" placeholder="Selecionar situação" options={accountStatuses} defaultValue={usuario?.situacao} />
      </FormGrid>
    </Card>
    <Card title="Vínculo e permissões" description="Atribua o perfil de acordo com as atividades do profissional.">
      <FormGrid columns={2}>
        <Field name="unidadeId" label="Unidade de saúde" placeholder="Selecionar unidade" options={recordOptions(unidades)}
          defaultValue={usuario?.unidadeId} disabled={!unidades.length} />
        <Field name="perfil" label="Perfil de acesso" placeholder="Selecionar perfil" options={profiles} defaultValue={usuario?.perfil} />
        <Field name="registroProfissional" label="Registro profissional (quando aplicável)" placeholder="Informar conselho e número" defaultValue={usuario?.registroProfissional} />
        <Field name="ufRegistro" label="UF do registro (quando aplicável)" placeholder="Selecionar UF" options={states} defaultValue={usuario?.ufRegistro} />
      </FormGrid>
    </Card>
    <Card title={editing ? 'Segurança e acesso' : 'Acesso à conta'} description={editing
      ? 'Recuperação de acesso da conta individual.' : 'Credenciais individuais e ativação segura.'}>
      <p className="admin-form-note">{editing
        ? 'A redefinição deve ser concluída pelo titular da conta, por um link seguro.'
        : 'O usuário deverá definir sua própria senha no fluxo de ativação da conta.'}</p>
      <div className="field">
        <span className="field-label">{editing ? 'Redefinição de senha' : 'Convite de ativação'}</span>
        <Button className="admin-form-account-action" variant={editing ? 'soft' : 'outline'} disabled>
          {editing ? 'Enviar link de redefinição' : 'Enviar convite após cadastrar'}
        </Button>
      </div>
    </Card>
  </AdminForm>;
}
