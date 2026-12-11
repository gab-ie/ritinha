import { attendanceError } from './attendances.js';

export function triageHistoryPath({ q, from, to, page }) {
  const query = new URLSearchParams({ page });
  for (const [field, value] of Object.entries({ q, from, to })) {
    if (value) query.set(field, value);
  }
  return '/history?' + query;
}

export function triageError(error, writing = false) {
  if (error.code === 'TRIAGE_ALREADY_ASSIGNED') return 'Outro profissional já iniciou esta triagem.';
  if (error.code === 'TRIAGE_ACCESS_DENIED') return 'Somente o profissional responsável pode abrir esta ficha.';
  if (error.code === 'TRIAGE_NOT_FOUND') return 'Ficha de triagem não encontrada.';
  if (error.code === 'INVALID_TRIAGE_ID') return 'Identificador de triagem inválido.';
  if (error.code === 'INVALID_TRIAGE_PERIOD') return error.message;
  if (['TRIAGE_VERSION_CONFLICT', 'TRIAGE_NOT_ACTIVE', 'TRIAGE_DESTINATION_UNSUPPORTED',
    'TRIAGE_FINALIZATION_INCOMPLETE', 'TRIAGE_LEGACY_RISK_CLASSIFICATION', 'INVALID_TRIAGE_FIELD'].includes(error.code)) return error.message;
  if (error.code === 'ATTENDANCE_INVALID_TRANSITION') return 'O atendimento já saiu da fila de espera.';
  if (!error.status || error.status >= 500) return writing
    ? 'Não foi possível confirmar o início. Atualize a fila para consultar a situação do atendimento.'
    : 'Falha de comunicação ao consultar a triagem.';
  return attendanceError(error, writing);
}
