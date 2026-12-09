import { useEffect, useState } from 'react';
import { generatePath, useLocation, useParams } from 'react-router';
import { useAuth } from '../auth/context';
import { Button, Card, DataTable, Empty, Field, FormGrid, PageHead, Shortcut, Stats } from '../components/UI';
import { CancelAttendanceDialog, ReceptionSummary } from '../components/ReceptionDialogs';
import { attendanceError, attendanceStatuses, cancellationReasons, displayAttendanceTime } from '../config/attendances';
import { receptionPaths } from '../config/navigation';
import { displayBirthDate } from './patient-fields';
import '../styles/reception.css';

const indicators = [
  { title: 'Chegadas hoje', note: 'pacientes registrados', icon: 'users' },
  { title: 'Aguardando triagem', note: 'em fila de espera', icon: 'clock', tone: 'lilac' },
  { title: 'Atendimentos concluídos', note: 'finalizados hoje', icon: 'circle-check' },
];

export function ReceptionOverview() {
  return <>
    <PageHead kicker={false} title="Visão Geral" description="Bom dia! Confira o movimento da unidade hoje." />
    <Stats items={indicators} />
    <Card className="reception-panel" title="Movimentação do dia" description="Resumo das etapas acompanhadas.">
      <ul className="reception-stages">
        {['Triagem', 'Atendimento médico', 'Concluído'].map(stage => (
          <li key={stage}><span>{stage}</span><span>—</span></li>
        ))}
      </ul>
    </Card>
    <Card className="reception-panel" title="Acesso rápido" description="Atalhos para ações frequentes da recepção.">
      <div className="shortcut-grid">
        <Shortcut compact title="Novo cadastro" text="Registrar paciente" icon="plus" to={receptionPaths.newPatient} />
        <Shortcut compact title="Consultar pacientes" text="Consultar cadastros e histórico" icon="search" to={receptionPaths.patients} />
        <Shortcut compact title="Acompanhar atendimentos" text="Monitorar chegadas e etapas" icon="activity" to={receptionPaths.attendances} />
      </div>
    </Card>
    <Card title="Últimas atualizações" description="Atividades administrativas recentes.">
      <Empty icon={null} title="Nenhuma atualização registrada" description="As atividades administrativas recentes serão exibidas aqui." />
    </Card>
  </>;
}

function useAttendanceRead(path) {
  const { requestAttendances } = useAuth();
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    requestAttendances(path, { signal: abort.signal }).then(
      data => { if (!abort.signal.aborted) setResult({ path, attempt, data }); },
      error => { if (!abort.signal.aborted) setResult({ path, attempt, error }); },
    );
    return () => abort.abort();
  }, [attempt, path, requestAttendances]);
  return {
    result: result?.path === path && result.attempt === attempt ? result : null,
    retry: () => setAttempt(value => value + 1),
  };
}

function ReadStatus({ result, retry }) {
  if (!result) return <p role="status">Carregando atendimentos…</p>;
  return <>
    <p role="alert">{attendanceError(result.error)}</p>
    {result.error.status !== 404 && <Button variant="outline" onClick={retry}>Tentar novamente</Button>}
  </>;
}

export function ReceptionQueue() {
  const [filters, setFilters] = useState({ q: '', status: '', page: 1 });
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== ''));
  const { result, retry } = useAttendanceRead('?' + query);
  const data = result?.data;
  const lastPage = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;

  function search(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const next = { q: fields.get('q').trim(), status: fields.get('status'), page: 1 };
    if (filters.q === next.q && filters.status === next.status && filters.page === 1) retry();
    else setFilters(next);
  }

  return <>
    <PageHead kicker={false} title="Atendimentos" action={<Button to={receptionPaths.patients} icon="plus">Registrar chegada</Button>} />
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
      {!data ? <ReadStatus result={result} retry={retry} /> : <>
        <DataTable scrollLabel="Lista de atendimentos" columns={['PACIENTE', 'PRONTUÁRIO', 'CHEGADA', 'SITUAÇÃO DO ATENDIMENTO', 'AÇÃO']}
          empty={!data.items.length && <Empty icon={null} title="Nenhum atendimento encontrado" />}>
        {data.items.length > 0 && data.items.map(item => (
          <tr key={item.id}>
            <td>{item.patient.socialName || item.patient.fullName}</td>
            <td>{item.patient.recordNumber}</td>
            <td>{displayAttendanceTime(item.arrivedAt)}</td>
            <td>{attendanceStatuses[item.status]}</td>
            <td><Button variant="outline" to={generatePath(receptionPaths.attendance, { atendimentoId: item.id })}>Ver detalhes</Button></td>
          </tr>
        ))}
        </DataTable>
        {(lastPage > 1 || data.page > 1) && <nav className="form-actions" aria-label="Paginação de atendimentos">
          <Button variant="outline" disabled={data.page === 1}
            onClick={() => setFilters({ ...filters, page: Math.min(lastPage, data.page - 1) })}>Anterior</Button>
          <span role="status">Página {data.page} de {lastPage}</span>
          <Button variant="outline" disabled={data.page >= lastPage}
            onClick={() => setFilters({ ...filters, page: data.page + 1 })}>Próxima</Button>
        </nav>}
      </>}
    </Card>
  </>;
}

export function ReceptionAttendance() {
  const { atendimentoId } = useParams();
  return <AttendanceRecord key={atendimentoId} id={atendimentoId} />;
}

function AttendanceRecord({ id }) {
  const { requestAttendances } = useAuth();
  const { state } = useLocation();
  const path = '/' + encodeURIComponent(id);
  const { result, retry } = useAttendanceRead(path);
  const [confirming, setConfirming] = useState(false);
  const [cancelled, setCancelled] = useState(null);
  const attendance = cancelled ?? result?.data;
  const patient = attendance?.patient;

  async function cancel(reason, signal) {
    const saved = await requestAttendances(path + '/cancel', { method: 'POST', body: { reason }, signal });
    if (!signal.aborted) {
      setCancelled(saved);
      setConfirming(false);
    }
  }

  return <>
    <PageHead kicker={false} title="Detalhes do atendimento"
      action={<div className="reception-actions">
        {attendance && !cancelled && <Button variant="outline" onClick={retry}>Atualizar</Button>}
        <Button variant="outline" to={receptionPaths.attendances}>Voltar aos atendimentos</Button>
      </div>} />
    {cancelled && <p className="helper-banner" role="status">Atendimento cancelado.</p>}
    {!cancelled && state?.arrivalRegistered && <p className="helper-banner" role="status">Chegada registrada.</p>}
    <Card>
      {!attendance ? <ReadStatus result={result} retry={retry} /> : <>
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
        {attendance.status === 'aguardando_triagem' &&
          <Button variant="outline" onClick={() => setConfirming(true)}>Cancelar atendimento</Button>}
      </>}
    </Card>
    {confirming && <CancelAttendanceDialog attendance={attendance} onDismiss={() => setConfirming(false)} onConfirm={cancel} />}
  </>;
}
