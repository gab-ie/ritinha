import { useEffect, useId, useRef, useState } from 'react';
import { Button, Field } from './UI';
import { attendanceError, cancellationReasons, displayAttendanceTime } from '../config/attendances';

export function ReceptionSummary({ fields }) {
  return <dl className="reception-summary">
    {fields.map(([label, value]) => <div key={label}>
      <dt>{label}</dt>
      <dd>{value || '—'}</dd>
    </div>)}
  </dl>;
}

function ReceptionDialog({ title, description, onDismiss, children }) {
  const dialogRef = useRef(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  return <dialog className="reception-dialog" lang="pt-BR" ref={dialogRef}
    aria-labelledby={titleId} aria-describedby={descriptionId}
    onCancel={event => { event.preventDefault(); onDismiss(); }}>
    <h2 id={titleId}>{title}</h2>
    <p id={descriptionId}>{description}</p>
    {children}
  </dialog>;
}

function useConfirmation(onDismiss, onConfirm) {
  const request = useRef(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => request.current?.abort(), []);
  const dismiss = () => { if (!request.current) onDismiss(); };

  async function submit(value) {
    if (request.current) return;
    const abort = new AbortController();
    request.current = abort;
    setPending(true);
    setError('');
    try {
      await onConfirm(value, abort.signal);
    } catch (failure) {
      if (!abort.signal.aborted) setError(attendanceError(failure, true));
    } finally {
      request.current = null;
      if (!abort.signal.aborted) setPending(false);
    }
  }

  return { pending, error, dismiss, submit };
}

export function ConfirmArrivalDialog({ patient, birthDate, onDismiss, onConfirm }) {
  const [confirmed, setConfirmed] = useState(false);
  const { pending, error, dismiss, submit } = useConfirmation(onDismiss, onConfirm);

  return <ReceptionDialog title="Registrar chegada" description="Confira os dados de identificação antes de abrir um atendimento." onDismiss={dismiss}>
    <ReceptionSummary fields={[
      ['Nome completo', patient.fullName],
      ...(patient.socialName ? [['Nome social', patient.socialName]] : []),
      ['Prontuário', patient.recordNumber],
      ['Data de nascimento', birthDate],
    ]} />
    <p>O atendimento ficará aguardando triagem.</p>
    <form onSubmit={event => {
      event.preventDefault();
      if (confirmed) submit(patient.id);
    }}>
      <label className="reception-check">
        <input type="checkbox" name="identidadeConferida" required disabled={pending}
          checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
        <span>Confirmo que conferi a identidade do paciente. *</span>
      </label>
      {error && <p className="login-message" role="alert">{error}</p>}
      <div className="reception-actions">
        <Button variant="outline" onClick={dismiss} disabled={pending}>Voltar</Button>
        <Button type="submit" disabled={!confirmed || pending}>{pending ? 'Registrando…' : 'Confirmar chegada'}</Button>
      </div>
    </form>
  </ReceptionDialog>;
}

export function CancelAttendanceDialog({ attendance, onDismiss, onConfirm }) {
  const [reason, setReason] = useState('');
  const { pending, error, dismiss, submit } = useConfirmation(onDismiss, onConfirm);

  return <ReceptionDialog title="Cancelar atendimento" description="Selecione o motivo do cancelamento." onDismiss={dismiss}>
    <ReceptionSummary fields={[
      ['Paciente', attendance.patient.socialName || attendance.patient.fullName],
      ['Prontuário', attendance.patient.recordNumber],
      ['Chegada', displayAttendanceTime(attendance.arrivedAt)],
    ]} />
    <form onSubmit={event => {
      event.preventDefault();
      if (reason) submit(reason);
    }}>
      <Field name="reason" label="Motivo" required disabled={pending} value={reason}
        onChange={event => setReason(event.target.value)}
        options={Object.entries(cancellationReasons).map(([value, label]) => ({ value, label }))} />
      <p>O registro permanecerá no histórico administrativo.</p>
      {error && <p className="login-message" role="alert">{error}</p>}
      <div className="reception-actions">
        <Button variant="outline" onClick={dismiss} disabled={pending}>Voltar</Button>
        <Button variant="danger" type="submit" disabled={!reason || pending}>{pending ? 'Cancelando…' : 'Confirmar cancelamento'}</Button>
      </div>
    </form>
  </ReceptionDialog>;
}
