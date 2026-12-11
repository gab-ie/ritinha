export const profiles = [
  { value: 'recepcao', label: 'Recepção', description: 'Cadastro e fluxo de chegada' },
  { value: 'enfermagem', label: 'Enfermagem', description: 'Triagem e registros pertinentes' },
  { value: 'medico', label: 'Médico', description: 'Atendimento e prontuário' },
  { value: 'admin', label: 'Administrador', description: 'Estoque, cadastros e acessos' },
];

export const categories = [
  { value: 'medicamento', label: 'Medicamento' },
  { value: 'insumo', label: 'Insumo' },
  { value: 'material', label: 'Material' },
];

export const stockControls = [
  { value: 'nenhum', label: 'Sem controle de lote ou validade' },
  { value: 'lote', label: 'Controle por lote' },
  { value: 'validade', label: 'Controle de validade' },
  { value: 'lote_validade', label: 'Controle por lote e validade' },
];

export const stockUnits = [
  { value: 'un', label: 'Unidade (un)' },
  { value: 'cx', label: 'Caixa (cx)' },
  { value: 'pct', label: 'Pacote (pct)' },
  { value: 'fr', label: 'Frasco (fr)' },
  { value: 'amp', label: 'Ampola (amp)' },
  { value: 'kg', label: 'Quilograma (kg)' },
  { value: 'g', label: 'Grama (g)' },
  { value: 'l', label: 'Litro (L)' },
  { value: 'ml', label: 'Mililitro (mL)' },
  { value: 'm', label: 'Metro (m)' },
];

export const movementTypes = [
  { value: 'entrada', label: 'Entrada' },
  { value: 'saida', label: 'Saída' },
  { value: 'transferencia', label: 'Transferência' },
];

export const stockExitReasons = [
  { value: 'consumo', label: 'Consumo' }, { value: 'perda', label: 'Perda' },
  { value: 'avaria', label: 'Avaria' }, { value: 'vencimento', label: 'Vencimento' },
];

export const consumerSectors = [
  { value: 'recepcao', label: 'Recepção' }, { value: 'enfermagem', label: 'Enfermagem' },
  { value: 'medico', label: 'Medicina' }, { value: 'admin', label: 'Administração' },
];

export const registrationStatuses = [
  { value: 'ativo', label: 'Ativo' }, { value: 'inativo', label: 'Inativo' },
];

export const accountStatuses = [
  { value: 'pending', label: 'Aguardando ativação' },
  { value: 'active', label: 'Ativa' },
  { value: 'disabled', label: 'Desativada administrativamente' },
];

export const states = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');

export function optionLabel(options, value) {
  return options.find(option => option.value === value)?.label ?? value;
}

export function findById(items, id) {
  if (!id?.trim()) return undefined;
  return items.find(item => item.id != null && String(item.id) === id);
}

export function recordOptions(records, label = 'nome') {
  return records.filter(item => item.id != null && String(item.id).trim())
    .map(item => ({ value: String(item.id), label: item[label] }));
}
