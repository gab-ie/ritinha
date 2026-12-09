import { generatePath } from 'react-router';
import { attendanceError, attendanceStatuses, cancellationReasons, displayAttendanceTime } from '../config/attendances';
import { receptionPaths } from '../config/navigation';
import { Button, DataTable, Empty } from './UI';

export function AttendanceReadStatus({ result, retry }) {
  if (!result) return <p role="status">Carregando atendimentos…</p>;
  return <>
    <p role="alert">{attendanceError(result.error)}</p>
    {result.error.code !== 'ATTENDANCE_NOT_FOUND' &&
      <Button variant="outline" data-session-control onClick={retry}>Tentar novamente</Button>}
  </>;
}

export function AttendanceDetailsLink({ id }) {
  return <Button variant="outline" to={generatePath(receptionPaths.attendance, { atendimentoId: id })}>Ver detalhes</Button>;
}

export function AttendanceList({ items, label, emptyTitle, history = false }) {
  const columns = history ? ['CHEGADA', 'SITUAÇÃO DO ATENDIMENTO', 'CANCELAMENTO', 'AÇÃO']
    : ['PACIENTE', 'PRONTUÁRIO', 'CHEGADA', 'SITUAÇÃO DO ATENDIMENTO', 'AÇÃO'];
  return <DataTable scrollLabel={label} columns={columns}
    empty={!items.length && <Empty icon={null} title={emptyTitle} />}>
    {items.length > 0 && items.map(item => (
      <tr key={item.id}>
        {!history && <>
          <td>{item.patient.socialName || item.patient.fullName}</td>
          <td>{item.patient.recordNumber}</td>
        </>}
        <td>{displayAttendanceTime(item.arrivedAt)}</td>
        <td>{attendanceStatuses[item.status]}</td>
        {history && <td>{item.status === 'cancelado' ? <>
          {displayAttendanceTime(item.cancelledAt)}<br />{cancellationReasons[item.cancellationReason]}
        </> : '—'}</td>}
        <td><AttendanceDetailsLink id={item.id} /></td>
      </tr>
    ))}
  </DataTable>;
}

export function AttendancePagination({ page, limit, total, onPage, label }) {
  const lastPage = Math.max(1, Math.ceil(total / limit));
  if (lastPage === 1 && page === 1) return null;
  return <nav className="form-actions" aria-label={label}>
    <Button variant="outline" disabled={page === 1}
      onClick={() => onPage(Math.min(lastPage, page - 1))}>Anterior</Button>
    <span role="status">Página {page} de {lastPage}</span>
    <Button variant="outline" disabled={page >= lastPage} onClick={() => onPage(page + 1)}>Próxima</Button>
  </nav>;
}
