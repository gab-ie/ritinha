import { useEffect, useId, useRef, useState } from 'react';
import { Button, Field } from './UI';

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

export function ConfirmArrivalDialog({ paciente, nascimento, onDismiss, onConfirm }) {
  const [confirmed, setConfirmed] = useState(false);
  if (!paciente?.id) return null;

  return <ReceptionDialog title="Registrar chegada" description="Confira os dados de identificação antes de abrir um atendimento." onDismiss={onDismiss}>
    <ReceptionSummary fields={[
      ['Paciente', paciente.nomeCompleto],
      ['Prontuário', paciente.prontuario],
      ['Data de nascimento', nascimento],
      ['CPF / CNS', [paciente.cpf, paciente.cns].filter(Boolean).join(' / ')],
      ['Situação da identificação', paciente.situacaoIdentificacao],
      ['DNV (se aplicável)', paciente.dnv],
    ]} />
    <p>O atendimento será encaminhado à fila de triagem.</p>
    <form onSubmit={event => {
      event.preventDefault();
      if (confirmed) onConfirm?.({ pacienteId: paciente.id, identidadeConferida: true });
    }}>
      <label className="reception-check">
        <input type="checkbox" name="identidadeConferida" required checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
        <span>Confirmo que conferi a identidade do paciente ou registrei a exceção de identificação. *</span>
      </label>
      <div className="reception-actions">
        <Button variant="outline" onClick={onDismiss}>Voltar</Button>
        <Button type="submit" disabled={!confirmed || !onConfirm}>Confirmar chegada</Button>
      </div>
    </form>
  </ReceptionDialog>;
}

export function CancelAttendanceDialog({ atendimento, onDismiss, onConfirm }) {
  const [reasonFilled, setReasonFilled] = useState(false);
  if (!atendimento?.id) return null;

  return <ReceptionDialog title="Cancelar atendimento" description="Informe o motivo da interrupção do atendimento." onDismiss={onDismiss}>
    <ReceptionSummary fields={[
      ['Paciente', atendimento.nomePaciente],
      ['Atendimento', atendimento.numero || atendimento.id],
    ]} />
    <form onChange={event => setReasonFilled(Boolean(event.target.value.trim()))} onSubmit={event => {
      event.preventDefault();
      const motivo = new FormData(event.currentTarget).get('motivo').trim();
      if (motivo) onConfirm?.({ atendimentoId: atendimento.id, motivo });
    }}>
      <Field name="motivo" label="Motivo" required placeholder="Descreva o motivo" />
      <p>O registro permanecerá no histórico administrativo.</p>
      <div className="reception-actions">
        <Button variant="outline" onClick={onDismiss}>Voltar</Button>
        <Button variant="danger" type="submit" disabled={!reasonFilled || !onConfirm}>Confirmar cancelamento</Button>
      </div>
    </form>
  </ReceptionDialog>;
}
