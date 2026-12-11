import Login from '../pages/Login';
import { ReceptionAttendance, ReceptionOverview, ReceptionQueue } from '../pages/Reception';
import { PatientDetails, PatientEdit, PatientList, PatientRegistration } from '../pages/ReceptionPatients';
import { NursingOverview, TriageForm, TriageHistory } from '../pages/Nursing';
import { TriageQueue } from '../pages/TriageQueue';
import { MedicalOverview, MedicalQueue, MedicalHistory } from '../pages/Medical';
import { MedicalRecord } from '../pages/MedicalRecord';
import { AdminOverview, Reports } from '../pages/AdminReports';
import { CatalogList, CatalogRecord } from '../pages/AdminForms';
import { UserForm, UserList } from '../pages/AdminUsers';
import { NewMovement } from '../pages/AdminMovement';
import { MovementDetails, MovementHistory } from '../pages/AdminStockRead';
import { adminCreatePaths, adminListPaths, adminRecordPaths, receptionPaths, nursingPaths, medicalPaths } from './navigation';

export const routes = [
  { path: '/', profile: null, render: () => <Login /> },
  { path: receptionPaths.overview, profile: 'recepcao', topbarTitle: 'Visão Geral', render: () => <ReceptionOverview />, menu: { label: 'Visão geral', icon: 'house' } },
  { path: receptionPaths.attendances, profile: 'recepcao', topbarTitle: 'Atendimentos', render: () => <ReceptionQueue />, menu: { label: 'Recepção', icon: 'users' } },
  { path: receptionPaths.attendance, profile: 'recepcao', topbarTitle: 'Atendimentos', render: () => <ReceptionAttendance />, activePath: receptionPaths.attendances },
  { path: receptionPaths.patients, profile: 'recepcao', topbarTitle: 'Pacientes', render: () => <PatientList />, menu: { label: 'Pacientes', icon: 'user-round' } },
  { path: receptionPaths.newPatient, profile: 'recepcao', topbarTitle: 'Cadastro de Paciente', render: () => <PatientRegistration />, activePath: receptionPaths.patients },
  { path: receptionPaths.patient, profile: 'recepcao', topbarTitle: 'Pacientes', render: () => <PatientDetails />, activePath: receptionPaths.patients },
  { path: receptionPaths.editPatient, profile: 'recepcao', topbarTitle: 'Editar paciente', render: () => <PatientEdit />, activePath: receptionPaths.patients },
  { path: nursingPaths.overview, profile: 'enfermagem', render: () => <NursingOverview />, menu: { label: 'Visão geral', icon: 'house' } },
  { path: nursingPaths.queue, profile: 'enfermagem', render: () => <TriageQueue />, menu: { label: 'Fila de triagem', icon: 'users' } },
  { path: nursingPaths.form, profile: 'enfermagem', render: () => <TriageForm />, activePath: nursingPaths.queue },
  { path: nursingPaths.history, profile: 'enfermagem', render: () => <TriageHistory />, menu: { label: 'Registros de triagem', icon: 'file-text' } },
  { path: nursingPaths.record, profile: 'enfermagem', render: () => <TriageForm readOnly />, activePath: nursingPaths.history },
  { path: medicalPaths.overview, profile: 'medico', render: () => <MedicalOverview />, menu: { label: 'Visão Geral', icon: 'house' } },
  { path: medicalPaths.queue, profile: 'medico', render: () => <MedicalQueue />, menu: { label: 'Fila de Atendimento', icon: 'users' } },
  { path: medicalPaths.form, profile: 'medico', render: () => <MedicalRecord />, activePath: medicalPaths.queue },
  { path: medicalPaths.history, profile: 'medico', render: () => <MedicalHistory />, menu: { label: 'Histórico de Atendimentos', icon: 'file-text' } },
  { path: medicalPaths.record, profile: 'medico', render: () => <MedicalRecord readOnly />, activePath: medicalPaths.history },
  { path: '/admin', profile: 'admin', render: () => <AdminOverview />, menu: { label: 'Visão geral', icon: 'layout-dashboard' } },
  { path: adminListPaths.estoque, profile: 'admin', render: () => <CatalogList key="estoque" />, menu: { label: 'Estoque', icon: 'package' } },
  { path: adminListPaths.movimentacoes, profile: 'admin', render: () => <MovementHistory />, menu: { label: 'Movimentações', icon: 'arrow-left-right' } },
  { path: adminListPaths.fornecedores, profile: 'admin', render: () => <CatalogList key="fornecedores" suppliers />, menu: { label: 'Fornecedores', icon: 'truck' } },
  { path: adminListPaths.usuarios, profile: 'admin', render: () => <UserList />, menu: { label: 'Usuários', icon: 'users' } },
  { path: '/admin/relatorios', profile: 'admin', render: () => <Reports />, menu: { label: 'Relatórios', icon: 'chart-no-axes-column' } },
  { path: adminCreatePaths.usuarios, profile: 'admin', activePath: adminListPaths.usuarios, render: () => <UserForm /> },
  { path: adminRecordPaths.editUser, profile: 'admin', activePath: adminListPaths.usuarios, render: () => <UserForm editing /> },
  { path: adminCreatePaths.estoque, profile: 'admin', activePath: adminListPaths.estoque, render: () => <CatalogRecord creating /> },
  { path: adminRecordPaths.item, profile: 'admin', activePath: adminListPaths.estoque, render: () => <CatalogRecord /> },
  { path: adminRecordPaths.editItem, profile: 'admin', activePath: adminListPaths.estoque, render: () => <CatalogRecord editing /> },
  { path: adminCreatePaths.fornecedores, profile: 'admin', activePath: adminListPaths.fornecedores, render: () => <CatalogRecord suppliers creating /> },
  { path: adminRecordPaths.supplier, profile: 'admin', activePath: adminListPaths.fornecedores, render: () => <CatalogRecord suppliers /> },
  { path: adminRecordPaths.editSupplier, profile: 'admin', activePath: adminListPaths.fornecedores, render: () => <CatalogRecord suppliers editing /> },
  { path: adminCreatePaths.movimentacoes, profile: 'admin', activePath: adminListPaths.movimentacoes, render: () => <NewMovement /> },
  { path: adminRecordPaths.movement, profile: 'admin', activePath: adminListPaths.movimentacoes, render: () => <MovementDetails /> },
];
