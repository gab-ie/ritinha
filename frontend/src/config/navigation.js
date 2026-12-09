export const sectors = {
  recepcao: {
    label: 'Recepção', role: 'Recepcionista', subtitle: 'Atendimento e recepção',
    start: '/recepcao',
  },
  enfermagem: {
    label: 'Enfermagem', role: 'Enfermeiro(a)', subtitle: 'Policlínica',
    start: '/enfermagem',
  },
  medico: {
    label: 'Área médica', role: 'Médico(a)', subtitle: 'Policlínica',
    start: '/medico',
  },
  admin: {
    label: 'Administração', role: 'Administrador', subtitle: 'Gestão administrativa',
    start: '/admin',
  },
};

export const adminListPaths = {
  estoque: '/admin/estoque',
  movimentacoes: '/admin/movimentacoes',
  fornecedores: '/admin/fornecedores',
  usuarios: '/admin/usuarios',
};

export const adminCreatePaths = {
  estoque: `${adminListPaths.estoque}/novo`,
  movimentacoes: `${adminListPaths.movimentacoes}/nova`,
  fornecedores: `${adminListPaths.fornecedores}/novo`,
  usuarios: `${adminListPaths.usuarios}/novo`,
};

export const adminRecordPaths = {
  item: `${adminListPaths.estoque}/:itemId`,
  editItem: `${adminListPaths.estoque}/:itemId/editar`,
  editSupplier: `${adminListPaths.fornecedores}/:fornecedorId/editar`,
  editUser: `${adminListPaths.usuarios}/:userId/editar`,
};

export const adminPreviewPaths = {
  item: `${adminListPaths.estoque}/detalhes`,
  editItem: `${adminListPaths.estoque}/editar`,
  editSupplier: `${adminListPaths.fornecedores}/editar`,
};

const patientsPath = '/recepcao/pacientes';
const patientPath = `${patientsPath}/:pacienteId`;
const attendancesPath = '/recepcao/atendimentos';

export const receptionPaths = {
  overview: sectors.recepcao.start,
  attendances: attendancesPath,
  attendance: `${attendancesPath}/:atendimentoId`,
  patients: patientsPath,
  newPatient: `${patientsPath}/novo`,
  patient: patientPath,
  editPatient: `${patientPath}/editar`,
};

export const nursingPaths = {
  overview: sectors.enfermagem.start,
  queue: '/enfermagem/fila',
  form: '/enfermagem/ficha/:atendimentoId?',
  history: '/enfermagem/registros',
  record: '/enfermagem/registros/:atendimentoId',
};

export const medicalPaths = {
  overview: sectors.medico.start,
  queue: '/medico/fila',
  form: '/medico/atendimento/:atendimentoId?',
  history: '/medico/historico',
  record: '/medico/registro/:atendimentoId?',
};

export const triageDestinations = [
  { value: 'sala_espera', label: 'Sala de espera' },
  { value: 'emergencia', label: 'Emergência / sala de choque' },
];
