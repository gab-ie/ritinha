import { useState } from 'react';
import { useLocation, useParams } from 'react-router';
import { useAuth } from '../auth/context';
import { Button, Card, DataTable, Empty, Field, FormGrid, PageHead, Shortcut, Stats } from '../components/UI';
import { CancelAttendanceDialog, ReceptionSummary } from '../components/ReceptionDialogs';
import { AttendanceDetailsLink, AttendanceList, AttendancePagination, AttendanceReadStatus } from '../components/ReceptionAttendanceList';
import { attendanceOperations, attendanceStatuses, cancellationReasons, displayAttendanceTime } from '../config/attendances';
import { receptionPaths } from '../config/navigation';
import { displayBirthDate } from './patient-fields';
import { useAttendanceRead } from './useAttendanceRead';
import '../styles/reception.css';

export function ReceptionOverview() {
  const { result, retry } = useAttendanceRead('/overview', { refreshOnResume: true });
  const overview = result?.data;
  return <>
    <PageHead kicker={false} title="Visão Geral" description="Acompanhe a movimentação da unidade."
      action={<Button variant="outline" data-session-control onClick={retry} disabled={!result}>Atualizar</Button>} />
    {overview ? <>
      <Stats items={[
        { title: 'Chegadas hoje', note: 'Atendimentos registrados no dia', icon: 'users', value: overview.counts.arrivalsToday },
        { title: 'Aguardando triagem', note: 'Fila atual, incluindo dias anteriores', icon: 'clock', tone: 'lilac',
          value: overview.counts.awaitingTriage },
        { title: 'Atendimentos concluídos', note: 'Total no histórico. Contagem diária ainda indisponível.',
          icon: 'circle-check', value: overview.counts.finalized },
      ]} />
      <Card className="reception-panel" title="Movimentação do dia"
        description={`Chegadas de ${displayBirthDate(overview.operationalDate)} · até 10 registros mais recentes`}>
        <ul className="reception-stages">
          <li><span>Em andamento agora</span><span>{overview.counts.inProgress}</span></li>
          <li><span>Cancelamentos hoje</span><span>{overview.counts.cancellationsToday}</span></li>
        </ul>
        <AttendanceList items={overview.movement} label="Movimentação do dia" emptyTitle="Nenhuma chegada registrada hoje" />
      </Card>
    </> : <Card><AttendanceReadStatus result={result} retry={retry} /></Card>}
    <Card className="reception-panel" title="Acesso rápido" description="Atalhos para ações frequentes da recepção.">
      <div className="shortcut-grid">
        <Shortcut compact title="Novo cadastro" text="Registrar paciente" icon="plus" to={receptionPaths.newPatient} />
        <Shortcut compact title="Consultar pacientes" text="Consultar cadastros e histórico" icon="search" to={receptionPaths.patients} />
        <Shortcut compact title="Acompanhar atendimentos" text="Monitorar chegadas e etapas" icon="activity" to={receptionPaths.attendances} />
      </div>
    </Card>
    {overview && <Card className="reception-panel" title="Últimas atualizações" description="Chegadas e cancelamentos mais recentes.">
      <DataTable scrollLabel="Últimas atualizações administrativas" columns={['ATUALIZAÇÃO', 'PACIENTE', 'HORÁRIO', 'AÇÃO']}
        empty={!overview.recentUpdates.length && <Empty icon={null} title="Nenhuma atualização registrada" />}>
        {overview.recentUpdates.length > 0 && overview.recentUpdates.map(update => (
          <tr key={update.attendanceId + ':' + update.operation}>
            <td>{attendanceOperations[update.operation]}</td>
            <td>{update.patientName}</td>
            <td>{displayAttendanceTime(update.occurredAt)}</td>
            <td><AttendanceDetailsLink id={update.attendanceId} /></td>
          </tr>
        ))}
      </DataTable>
    </Card>}
  </>;
}

export function ReceptionQueue() {
  const [filters, setFilters] = useState({ q: '', status: '', page: 1 });
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== ''));
  const { result, retry } = useAttendanceRead('?' + query, { refreshOnResume: true });
  const data = result?.data;

  function search(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const next = { q: fields.get('q').trim(), status: fields.get('status'), page: 1 };
    if (filters.q === next.q && filters.status === next.status && filters.page === 1) retry();
    else setFilters(next);
  }

  return <>
    <PageHead kicker={false} title="Atendimentos" action={<div className="reception-actions">
      <Button variant="outline" data-session-control onClick={retry} disabled={!result}>Atualizar</Button>
      <Button to={receptionPaths.patients} icon="plus">Registrar chegada</Button>
    </div>} />
    <Card>
      <form className="filters" onSubmit={search}>
        <FormGrid columns={2}>
          <Field name="q" type="search" maxLength={120} label="Nome ou prontuário" />
          <Field name="status" label="Situação" placeholder="Todas as situações"
            options={Object.entries(attendanceStatuses).map(([value, label]) => ({ value, label }))} />
        </FormGrid>
        <div className="filter-actions"><Button type="submit" variant="outline" icon="search">Pesquisar</Button></div>
      </form>
    </Card>
    <Card className={data ? 'reception-list reception-list--attendances' : ''}>
      {!data ? <AttendanceReadStatus result={result} retry={retry} /> : <>
        <AttendanceList items={data.items} label="Lista de atendimentos" emptyTitle="Nenhum atendimento encontrado" />
        <AttendancePagination page={data.page} limit={data.limit} total={data.total} label="Paginação de atendimentos"
          onPage={page => setFilters({ ...filters, page })} />
      </>}
    </Card>
  </>;
}

export function ReceptionAttendance() {
  const { atendimentoId } = useParams();
  return <AttendanceRecord key={atendimentoId} id={atendimentoId} />;
}

function AttendanceRecord({ id }) {
  const { requestAttendances, state: auth } = useAuth();
  const { state } = useLocation();
  const path = '/' + encodeURIComponent(id);
  const { result, retry } = useAttendanceRead(path, { refreshOnResume: true });
  const [confirmation, setConfirmation] = useState(null);
  const [cancelled, setCancelled] = useState(false);
  const attendance = result?.data;
  const patient = attendance?.patient;
  const canCancel = auth.status === 'authenticated' && attendance?.status === 'aguardando_triagem';

  async function cancel(reason, signal) {
    await requestAttendances(path + '/cancel', { method: 'POST', body: { reason }, signal });
    if (!signal.aborted) {
      setCancelled(true);
      setConfirmation(null);
      retry();
    }
  }

  return <>
    <PageHead kicker={false} title="Detalhes do atendimento"
      action={<div className="reception-actions">
        {attendance && !cancelled && <Button variant="outline" data-session-control onClick={retry}>Atualizar</Button>}
        <Button variant="outline" to={receptionPaths.attendances}>Voltar aos atendimentos</Button>
      </div>} />
    {cancelled && <p className="helper-banner" role="status">Atendimento cancelado.</p>}
    {attendance && !cancelled && state?.arrivalRegistered && <p className="helper-banner" role="status">Chegada registrada.</p>}
    <Card>
      {!attendance ? <AttendanceReadStatus result={result} retry={retry} /> : <>
        <ReceptionSummary fields={[
          ['Nome completo', patient.fullName],
          ...(patient.socialName ? [['Nome social', patient.socialName]] : []),
          ['Prontuário', patient.recordNumber],
          ['Data de nascimento', displayBirthDate(patient.birthDate)],
          ['Chegada', displayAttendanceTime(attendance.arrivedAt)],
          ['Situação', attendanceStatuses[attendance.status]],
          ...(attendance.status === 'cancelado' ? [
            ['Cancelamento', displayAttendanceTime(attendance.cancelledAt)],
            ['Motivo', cancellationReasons[attendance.cancellationReason]],
          ] : []),
        ]} />
        {canCancel &&
          <Button variant="outline" onClick={() => setConfirmation(result)}>Cancelar atendimento</Button>}
      </>}
    </Card>
    {canCancel && confirmation === result &&
      <CancelAttendanceDialog attendance={attendance} onDismiss={() => setConfirmation(null)} onConfirm={cancel} />}
  </>;
}
