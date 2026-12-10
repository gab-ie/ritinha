import { useEffect, useRef, useState } from 'react';
import { generatePath, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../auth/context';
import { AttendancePagination } from '../components/ReceptionAttendanceList';
import { Button, Card, Field, FormGrid, Shortcut } from '../components/UI';
import { ClinicalFilters, ClinicalHeading, ClinicalSection, ClinicalStats, ClinicalTable } from '../components/ClinicalUI';
import { medicalPaths } from '../config/navigation';
import { attendanceStatuses, displayAttendanceTime } from '../config/attendances';
import { consultationError, consultationHistoryPath, consultationQueuePath } from '../config/consultations';
import { displayCalendarDate } from '../config/dates';
import { riskCategory } from './triage-record';
import { useApiRead } from './useAttendanceRead';
import '../styles/clinical.css';

const queueStats = [
  ['awaiting', 'Aguardando consulta', 'users', 'green'],
  ['inConsultation', 'Em consulta', 'activity', 'lilac'],
];
const statuses = ['aguardando_consulta', 'em_consulta'].map(value => ({ value, label: attendanceStatuses[value] }));

function RecordLink({ id }) {
  return <Button variant="outline" to={generatePath(medicalPaths.record, { consultationId: id })}>Consultar ficha</Button>;
}

export function MedicalReadStatus({ result, retry }) {
  if (!result) return <p role="status">Carregando…</p>;
  return <>
    <p role="alert">{consultationError(result.error)}</p>
    <Button variant="outline" data-session-control onClick={retry}>Tentar novamente</Button>
  </>;
}

export function DeclaredRisk({ code }) {
  const category = riskCategory(code);
  return category ? <span className="triage-risk-label" data-risk-category={category.value}>{category.label}</span> : code;
}

export function MedicalOverview() {
  const { state, requestConsultations } = useAuth();
  const { result, retry } = useApiRead(requestConsultations, '/overview', { refreshOnResume: true });
  const data = result?.data;
  return <>
    <ClinicalHeading title="Visão Geral" role="Médico(a)" professional={state.user.name} />
    <ClinicalSection title="Movimentação dos atendimentos"
      description={data ? `Indicadores coletivos em ${displayCalendarDate(data.operationalDate)}. A fila inclui dias anteriores.` : 'Indicadores coletivos da Medicina.'}
      action={<Button variant="outline" data-session-control disabled={!result} onClick={retry}>Atualizar</Button>}>
      {data ? <ClinicalStats items={[...queueStats, ['completedToday', 'Consultas concluídas hoje', 'circle-check', 'green']]}
        values={data} /> : <MedicalReadStatus result={result} retry={retry} />}
    </ClinicalSection>
    {data && <ClinicalSection title="Minhas conclusões recentes">
      <Card className="clinical-list"><ClinicalTable label="Minhas conclusões recentes" size="compact"
        columns={['Paciente', 'Conclusão', 'Ação']} emptyTitle="Nenhuma consulta concluída por você."
        rows={data.recentCompletions.map(item => ({ id: item.id, cells: [
          item.patientName, displayAttendanceTime(item.finalizedAt), <RecordLink id={item.id} />,
        ] }))} /></Card>
    </ClinicalSection>}
    <ClinicalSection title="Acesso rápido">
      <div className="shortcut-grid">
        <Shortcut title="Acessar fila de atendimento" icon="users" to={medicalPaths.queue} cta="Abrir fila" ctaVariant="primary" />
        <Shortcut title="Consultar minhas fichas concluídas" icon="file-text" to={medicalPaths.history} cta="Abrir histórico" />
        <Shortcut title="Visualizar pacientes aguardando consulta" icon="users" to={`${medicalPaths.queue}?situacao=aguardando_consulta`}
          cta="Ver aguardando" ctaVariant="primary" />
      </div>
    </ClinicalSection>
  </>;
}

export function MedicalQueue() {
  const [params, setParams] = useSearchParams();
  const requestedStatus = params.get('situacao');
  const status = statuses.some(item => item.value === requestedStatus) ? requestedStatus : '';
  const { requestConsultations, state } = useAuth();
  const navigate = useNavigate();
  const [filters, setFilters] = useState({ q: '', page: 1, status });
  const page = filters.status === status ? filters.page : 1;
  const { result, retry } = useApiRead(requestConsultations, consultationQueuePath({ q: filters.q, page, status }),
    { refreshOnResume: true });
  const [starting, setStarting] = useState(null);
  const [message, setMessage] = useState('');
  const pending = useRef(null);
  const data = result?.data;
  useEffect(() => () => pending.current?.abort(), []);

  async function start(attendanceId) {
    if (pending.current) return;
    const abort = new AbortController();
    pending.current = abort;
    setStarting(attendanceId);
    setMessage('');
    try {
      const saved = await requestConsultations('', { method: 'POST', body: { attendanceId }, signal: abort.signal });
      if (!abort.signal.aborted) navigate(generatePath(medicalPaths.form, { consultationId: saved.id }));
    } catch (error) {
      if (!abort.signal.aborted) {
        setMessage(consultationError(error, 'start'));
        retry();
      }
    } finally {
      pending.current = null;
      if (!abort.signal.aborted) setStarting(null);
    }
  }

  function search({ q = '', status: nextStatus = '' }) {
    setMessage('');
    if (filters.q === q.trim() && page === 1 && nextStatus === status) retry();
    setFilters({ q: q.trim(), page: 1, status: nextStatus });
    if (nextStatus !== status) setParams(nextStatus ? { situacao: nextStatus } : {}, { replace: true });
  }

  return <>
    <ClinicalHeading title="Fila de Atendimento" role="Médico(a)" professional={state.user.name} />
    <ClinicalStats items={queueStats} values={data} />
    <ClinicalSection title="Pacientes" description="Ordem de chegada, inclusive de dias anteriores."
      action={<Button variant="outline" data-session-control disabled={!result} onClick={retry}>Atualizar</Button>}>
      <Card><ClinicalFilters onFilter={search} submitLabel="Pesquisar">
        <FormGrid columns={2}>
          <Field name="q" type="search" label="Nome ou prontuário" maxLength={120} />
          <Field key={status} name="status" label="Situação do atendimento" placeholder="Todas as situações"
            options={statuses} defaultValue={status} />
        </FormGrid>
      </ClinicalFilters></Card>
      {message && <p role="alert">{message}</p>}
      <Card className="clinical-list">
        {!data ? <MedicalReadStatus result={result} retry={retry} /> : <>
          <ClinicalTable label="Fila de atendimento" size="large"
            columns={['Paciente', 'Prontuário', 'Chegada', 'Triagem concluída', 'Risco declarado pela Enfermagem', 'Situação', 'Responsável', 'Ação']}
            rows={data.items.map(item => ({ id: item.attendanceId, cells: [
              item.patientName, item.recordNumber, displayAttendanceTime(item.arrivedAt), displayAttendanceTime(item.triageFinalizedAt),
              <DeclaredRisk code={item.riskClassification} />, attendanceStatuses[item.status], item.professionalName,
              item.ownConsultationId
                ? <Button variant="outline" to={generatePath(medicalPaths.form, { consultationId: item.ownConsultationId })}>Continuar consulta</Button>
                : item.status === 'aguardando_consulta' && <Button disabled={Boolean(starting)} onClick={() => start(item.attendanceId)}>
                  {starting === item.attendanceId ? 'Iniciando…' : 'Iniciar consulta'}</Button>,
            ] }))}
            emptyTitle={filters.q ? 'Nenhum atendimento encontrado' : 'Nenhum paciente na fila de atendimento'} />
          <AttendancePagination page={data.page} limit={data.limit} total={data.total} label="Paginação da fila médica"
            onPage={page => setFilters({ ...filters, page, status })} />
        </>}
      </Card>
    </ClinicalSection>
  </>;
}

export function MedicalHistory() {
  const { requestConsultations } = useAuth();
  const [filters, setFilters] = useState({ q: '', from: '', to: '', page: 1 });
  const [periodError, setPeriodError] = useState('');
  const { result, retry } = useApiRead(requestConsultations, consultationHistoryPath(filters), { refreshOnResume: true });
  const data = result?.data;
  function search({ q = '', from = '', to = '' }) {
    if (from && to && from > to) {
      setPeriodError('A data final deve ser igual ou posterior à data inicial.');
      return;
    }
    setPeriodError('');
    if (q.trim() === filters.q && from === filters.from && to === filters.to && filters.page === 1) retry();
    else setFilters({ q: q.trim(), from, to, page: 1 });
  }
  return <>
    <ClinicalHeading title="Histórico de Atendimentos" description="Consultas concluídas por você."
      action={<Button variant="outline" data-session-control disabled={!result} onClick={retry}>Atualizar</Button>} />
    <Card>
      <ClinicalFilters onFilter={search} submitLabel="Aplicar filtros" resetFirst>
        <div className="clinical-history-filters">
          <Field name="q" type="search" label="Nome ou prontuário" maxLength={120} />
          <Field name="from" type="date" label="Conclusão a partir de" />
          <Field name="to" type="date" label="Conclusão até" />
        </div>
      </ClinicalFilters>
      {periodError && <p role="alert">{periodError}</p>}
    </Card>
    <Card className="clinical-list" title="Atendimentos concluídos">
      {!data ? <MedicalReadStatus result={result} retry={retry} /> : <>
        <ClinicalTable label="Histórico de atendimentos médicos" size="history"
          columns={['Paciente', 'Prontuário', 'Início da consulta', 'Conclusão', 'Responsável', 'Situação', 'Ação']}
          rows={data.items.map(item => ({ id: item.id, cells: [
            item.patientName, item.recordNumber, displayAttendanceTime(item.startedAt), displayAttendanceTime(item.finalizedAt),
            item.professionalName, attendanceStatuses[item.status], <RecordLink id={item.id} />,
          ] }))}
          emptyTitle="Nenhum atendimento encontrado" />
        <AttendancePagination page={data.page} limit={data.limit} total={data.total} label="Paginação do histórico médico"
          onPage={page => setFilters({ ...filters, page })} />
      </>}
    </Card>
  </>;
}
