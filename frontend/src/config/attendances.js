export const attendanceStatuses = {
  aguardando_triagem: 'Aguardando triagem',
  em_triagem: 'Em triagem',
  aguardando_consulta: 'Aguardando consulta',
  em_consulta: 'Em consulta',
  finalizado: 'Finalizado',
  cancelado: 'Cancelado',
};

export const cancellationReasons = { desistencia: 'Desistência', registro_indevido: 'Registro indevido' };
export const attendanceOperations = {
  arrival_registered: 'Chegada registrada',
  attendance_cancelled: 'Atendimento cancelado',
};

const dateTime = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  dateStyle: 'short',
  timeStyle: 'short',
});

export function displayAttendanceTime(value) {
  return value ? dateTime.format(new Date(value)) : '—';
}

export function attendanceError(error, writing = false) {
  if (error.status === 401) return 'Sua sessão foi encerrada. Entre novamente.';
  if (error.status === 403) return 'A operação não foi autorizada. Verifique seu acesso.';
  if (error.code === 'PATIENT_NOT_FOUND') return 'Paciente não encontrado. Pesquise o cadastro novamente.';
  if (error.code === 'ATTENDANCE_ALREADY_ACTIVE') return 'Este paciente já tem um atendimento ativo. Consulte a lista de atendimentos.';
  if (error.code === 'ATTENDANCE_INVALID_TRANSITION') return 'O atendimento já avançou. Atualize a consulta para ver a situação atual.';
  if (error.code === 'ATTENDANCE_NOT_FOUND') return 'Atendimento não encontrado.';
  if (error.status === 404) return 'O endereço desta operação não está disponível.';
  if ([400, 422].includes(error.status)) return 'Confira os campos informados e tente novamente.';
  return writing ? 'Não foi possível confirmar a operação. Consulte os atendimentos antes de tentar novamente.'
    : 'Falha de comunicação ao consultar atendimentos.';
}
