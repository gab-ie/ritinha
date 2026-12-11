import { useEffect, useRef, useState } from 'react';
import { generatePath, useNavigate } from 'react-router';
import { useAuth } from '../auth/context';
import { ClinicalFilters, ClinicalHeading, ClinicalSection, ClinicalStats, ClinicalTable } from '../components/ClinicalUI';
import { AttendancePagination } from '../components/ReceptionAttendanceList';
import { Button, Card, Field } from '../components/UI';
import { attendanceStatuses, displayAttendanceTime } from '../config/attendances';
import { nursingPaths } from '../config/navigation';
import { triageError } from '../config/triages';
import { useApiRead } from './useAttendanceRead';

export function TriageReadStatus({ result, retry }) {
  if (!result) return <p role="status">Carregando…</p>;
  return <>
    <p role="alert">{triageError(result.error)}</p>
    <Button variant="outline" data-session-control onClick={retry}>Tentar novamente</Button>
  </>;
}

export function TriageQueue() {
  const { requestTriages, state } = useAuth();
  const navigate = useNavigate();
  const [filters, setFilters] = useState({ q: '', page: 1 });
  const { result, retry } = useApiRead(requestTriages, '/queue?' + new URLSearchParams(filters), { refreshOnResume: true });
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
      const saved = await requestTriages('', { method: 'POST', body: { attendanceId }, signal: abort.signal });
      if (!abort.signal.aborted) navigate(generatePath(nursingPaths.form, { triageId: saved.id }));
    } catch (error) {
      if (!abort.signal.aborted) {
        setMessage(triageError(error, true));
        retry();
      }
    } finally {
      pending.current = null;
      if (!abort.signal.aborted) setStarting(null);
    }
  }

  function search({ q = '' }) {
    setMessage('');
    if (filters.q === q.trim() && filters.page === 1) retry();
    else setFilters({ q: q.trim(), page: 1 });
  }

  return <>
    <ClinicalHeading title="Painel de Enfermagem" role="Enfermeiro(a)" professional={state.user.name} />
    <ClinicalStats items={[['awaiting', 'Aguardando triagem'], ['inTriage', 'Em triagem']]} values={data} />
    <ClinicalSection title="Fila de triagem" description="Atendimentos ativos em ordem de chegada, inclusive de dias anteriores."
      action={<Button variant="outline" data-session-control onClick={retry} disabled={!result}>Atualizar</Button>}>
      <Card><ClinicalFilters onFilter={search} submitLabel="Pesquisar">
        <Field name="q" type="search" label="Nome ou prontuário" maxLength={120} />
      </ClinicalFilters></Card>
      {message && <p role="alert">{message}</p>}
      <Card className="clinical-list">
        {!data ? <TriageReadStatus result={result} retry={retry} /> : <>
          <ClinicalTable label="Fila de triagem" columns={['Paciente', 'Prontuário', 'Chegada', 'Situação', 'Responsável', 'Ação']} size="large"
            rows={data.items.map(item => ({ id: item.attendanceId, cells: [
              item.patientName, item.recordNumber, displayAttendanceTime(item.arrivedAt), attendanceStatuses[item.status],
              item.professionalName, item.ownTriageId
                ? <Button variant="outline" to={generatePath(nursingPaths.form, { triageId: item.ownTriageId })}>Continuar triagem</Button>
                : item.status === 'aguardando_triagem' && <Button disabled={Boolean(starting)} onClick={() => start(item.attendanceId)}>
                  {starting === item.attendanceId ? 'Iniciando…' : 'Iniciar triagem'}</Button>,
            ] }))}
            emptyTitle={filters.q ? 'Nenhum atendimento encontrado' : 'Nenhum paciente na fila de triagem'} />
          <AttendancePagination page={data.page} limit={data.limit} total={data.total} label="Paginação da fila de triagem"
            onPage={page => setFilters({ ...filters, page })} />
        </>}
      </Card>
    </ClinicalSection>
  </>;
}
