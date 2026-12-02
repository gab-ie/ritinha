import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Card, Field, FormGrid } from '../components/UI';
import { AdminForm } from '../components/AdminUI';
import { findById, movementTypes, recordOptions } from '../config/administration';
import { adminListPaths } from '../config/navigation';

const operationDescriptions = {
  entrada: 'Registre o fornecedor e os dados do lote recebido no local de destino.',
  saida: 'Registre a destinação para consumo ou outra baixa justificada.',
  transferencia: 'A transferência movimenta o saldo entre locais de estoque e mantém o saldo físico total.',
  ajuste: 'Corrija uma divergência de inventário com justificativa.',
};
const exitReasons = [
  { value: 'consumo', label: 'Consumo' }, { value: 'perda', label: 'Perda' },
  { value: 'avaria', label: 'Avaria' }, { value: 'vencimento', label: 'Vencimento' },
];
const adjustmentTypes = [
  { value: 'positivo', label: 'Acréscimo' }, { value: 'negativo', label: 'Redução' },
];

export function NewMovement({ itens = [], locais = [], fornecedores = [], setores = [], lotes = [], saldos = [] }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedType = searchParams.get('tipo');
  const type = movementTypes.some(option => option.value === requestedType) ? requestedType : 'entrada';
  const requestedItem = findById(itens, searchParams.get('itemId'));

  function changeType(nextType) {
    const next = new URLSearchParams(searchParams);
    next.set('tipo', nextType);
    setSearchParams(next, { replace: true });
  }

  return <MovementForm key={String(requestedItem?.id ?? '')} type={type} onTypeChange={changeType}
    initialItemId={String(requestedItem?.id ?? '')} itens={itens} locais={locais} fornecedores={fornecedores}
    setores={setores} lotes={lotes} saldos={saldos} />;
}

function MovementForm({ type, onTypeChange, initialItemId, itens, locais, fornecedores, setores, lotes, saldos }) {
  const [itemId, setItemId] = useState(initialItemId);
  const [origin, setOrigin] = useState('');
  const [destination, setDestination] = useState('');
  const [lotId, setLotId] = useState('');
  const [lotNumber, setLotNumber] = useState('');
  const [expiration, setExpiration] = useState('');
  const [reason, setReason] = useState('');
  const entry = type === 'entrada';
  const exit = type === 'saida';
  const transfer = type === 'transferencia';
  const adjustment = type === 'ajuste';
  const item = findById(itens, itemId);
  const originRecord = findById(locais, origin);
  const control = item?.controleLoteValidade;
  const tracksLot = control === 'lote' || control === 'lote_validade';
  const tracksExpiration = control === 'validade' || control === 'lote_validade';
  const showLot = !item || tracksLot;
  const showExpiration = !item || tracksExpiration;
  const locationOptions = recordOptions(locais);
  const destinationOptions = transfer ? locationOptions.filter(option => option.value !== origin) : locationOptions;
  const matchingLots = item && originRecord ? lotes.filter(lot => String(lot.itemId) === itemId && String(lot.localId) === origin) : [];
  const lotOptions = recordOptions(matchingLots, 'numeroLote');
  const selectedLot = findById(matchingLots, lotId);
  const balance = item && originRecord && (!tracksLot || selectedLot) ? saldos.find(row =>
    String(row.itemId) === itemId && String(row.localId) === origin &&
    (tracksLot ? String(row.loteId) === lotId : row.loteId == null)) : undefined;
  const requiresReason = adjustment || ['perda', 'avaria', 'vencimento'].includes(reason);

  function clearEntryLot() {
    setLotNumber('');
    setExpiration('');
  }

  function changeOrigin(event) {
    const id = event.target.value;
    setOrigin(id);
    setLotId('');
    if (id === destination) setDestination('');
  }

  function selectType(nextType) {
    const keepsOrigin = (exit || transfer) && (nextType === 'saida' || nextType === 'transferencia');
    const keepsDestination = (entry || transfer) && (nextType === 'entrada' || nextType === 'transferencia');
    if (!keepsOrigin) {
      setOrigin('');
      setLotId('');
    }
    if (!keepsDestination) setDestination('');
    clearEntryLot();
    setReason('');
    onTypeChange(nextType);
  }

  const destinationField = <Field name="localDestinoId" label="Local de destino"
    placeholder={transfer ? 'Selecionar outro local de estoque' : 'Selecionar local de estoque'}
    options={destinationOptions} value={destination} onChange={event => {
      setDestination(event.target.value);
      if (entry) clearEntryLot();
    }}
    required disabled={!destinationOptions.length || (transfer && !originRecord)} />;

  return <AdminForm title="Registrar movimentação" description="Selecione a operação e preencha os campos correspondentes."
    back={adminListPaths.movimentacoes} submitLabel="Registrar movimentação">
    <Card title="Tipo e identificação" description="Defina a operação e o item que será movimentado.">
      <FormGrid columns={2}>
        <fieldset className="admin-type-control">
          <legend>Tipo de movimentação</legend>
          <div className="admin-segments">
            {movementTypes.map(option => <label key={option.value}>
              <input name="tipo" type="radio" value={option.value} checked={type === option.value} onChange={() => selectType(option.value)} />
              <span>{option.label}</span>
            </label>)}
          </div>
        </fieldset>
        <Field name="itemId" label="Produto" placeholder="Selecionar item cadastrado" options={recordOptions(itens)}
          value={item ? itemId : ''} onChange={event => {
            setItemId(event.target.value);
            setLotId('');
            clearEntryLot();
          }} required disabled={!itens.length} />
        <Field name="quantidade" label="Quantidade" placeholder="Informar quantidade" type="number" min={0} step="any" required
          onChange={event => event.target.setCustomValidity(event.target.value && event.target.valueAsNumber <= 0 ? 'Informe uma quantidade maior que zero.' : '')} />
        {entry ? destinationField : <Field name={adjustment ? 'localEstoqueId' : 'localOrigemId'} label={adjustment ? 'Local de estoque' : 'Local de origem'}
          placeholder="Selecionar local de estoque" options={locationOptions} value={origin} onChange={changeOrigin} required disabled={!locationOptions.length} />}
      </FormGrid>
    </Card>
    <Card key={`operacao-${type}`} title="Informações da operação" description={operationDescriptions[type]}>
      <FormGrid columns={2}>
        {entry && <>
          <Field name="fornecedorId" label="Fornecedor" placeholder="Selecionar fornecedor" options={recordOptions(fornecedores, 'razaoSocial')}
            required disabled={!fornecedores.length} />
          {showLot && <Field name="numeroLote" label="Número do lote (quando exigido)" placeholder="Informar lote" required={tracksLot}
            disabled={!item} value={lotNumber} onChange={event => {
              setLotNumber(event.target.value);
              setExpiration('');
            }} />}
          {showExpiration && <Field name="validade" label="Validade (quando exigida)" type="date" required={tracksExpiration}
            disabled={!item} value={expiration} onChange={event => setExpiration(event.target.value)} />}
        </>}
        {exit && <>
          <Field name="motivoSaida" label="Motivo da saída" placeholder="Consumo / perda / avaria / vencimento" options={exitReasons}
            value={reason} onChange={event => setReason(event.target.value)} required />
          {(!reason || reason === 'consumo') && <Field name="setorConsumidorId" label="Setor consumidor (se consumo)"
            placeholder="Selecionar setor" options={recordOptions(setores)} required={reason === 'consumo'} disabled={reason !== 'consumo' || !setores.length} />}
        </>}
        {transfer && destinationField}
        {adjustment && <Field name="tipoAjuste" label="Tipo de ajuste" placeholder="Acréscimo ou redução" options={adjustmentTypes} required />}
        {!entry && showLot && <Field name="loteId" label="Lote existente (quando exigido)" placeholder="Selecionar lote do local"
          options={lotOptions} value={selectedLot ? lotId : ''} onChange={event => setLotId(event.target.value)} required={tracksLot} disabled={!lotOptions.length} />}
        {(transfer || adjustment) && <label className="field">
          <span className="field-label">{transfer ? 'Saldo disponível na origem' : 'Saldo atual'}</span>
          <input id={transfer ? 'saldoDisponivelOrigem' : 'saldoAtual'} readOnly
            value={transfer ? (selectedLot?.bloqueado || selectedLot?.vencido ? 0 : balance?.saldoDisponivel ?? '—') : balance?.saldoFisico ?? '—'} />
        </label>}
      </FormGrid>
    </Card>
    <Card title="Documento e registro" description="Informações para rastreabilidade da operação.">
      <FormGrid columns={2}>
        <Field name="documentoReferencia" label="Referência do documento (se houver)" placeholder="Informar número ou referência" />
        {exit || adjustment
          ? <Field key={type} name="justificativa" label={adjustment ? 'Motivo do ajuste' : 'Justificativa (obrigatória em perdas e baixas)'}
            placeholder="Descrever motivo" required={requiresReason} pattern={'.*\\S.*'} />
          : <Field key="observacoes" name="observacoes" label="Observações (opcional)" placeholder="Descrever observações" />}
      </FormGrid>
      <p className="admin-form-note">Data, horário e usuário responsável serão registrados pelo sistema.</p>
    </Card>
  </AdminForm>;
}
