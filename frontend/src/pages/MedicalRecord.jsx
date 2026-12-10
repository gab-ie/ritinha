import { useEffect, useId, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { useAuth } from '../auth/context';
import { Button, Card, Field, FormGrid } from '../components/UI';
import { ClinicalField, ClinicalHeading, ClinicalRecordUnavailable, ClinicalSummary } from '../components/ClinicalUI';
import { attendanceStatuses, displayAttendanceTime } from '../config/attendances';
import { consultationError } from '../config/consultations';
import { medicalPaths } from '../config/navigation';
import { DeclaredRisk, MedicalReadStatus } from './Medical';
import { medicalDraft, medicalPatch } from './medical-record';
import { displayBirthDate } from './patient-fields';
import { allergyOptions, measurementDisplay, measurements } from './triage-record';
import { useApiRead } from './useAttendanceRead';

const sections = [
  ['subjetivo', 'S', 'Subjetivo', 'Subjetivo • Anamnese'],
  ['objetivo', 'O', 'Objetivo', 'Objetivo • Exame físico'],
  ['avaliacao', 'A', 'Avaliação', 'Avaliação médica'],
  ['plano', 'P', 'Plano e conduta', 'Plano e conduta'],
  ['registro', '', 'Registro', 'Registro e finalização'],
];

const labels = {
  reason: 'Motivo da consulta', presentIllness: 'História da doença atual', reportedSymptoms: 'Sintomas relatados',
  personalHistory: 'Antecedentes pessoais relevantes', familyHistory: 'Antecedentes familiares relevantes',
  currentMedications: 'Medicamentos em uso', allergies: 'Alergias e reações adversas',
  physicalExam: 'Exame físico', clinicalFindings: 'Achados clínicos observados', examResults: 'Exames complementares e resultados',
  identifiedProblems: 'Problemas e condições identificados', diagnosticHypotheses: 'Hipóteses diagnósticas',
  diagnosis: 'Diagnóstico estabelecido, quando houver', icd10Code: 'Código CID-10',
  management: 'Conduta médica', requestedExams: 'Exames solicitados', instructions: 'Orientações ao paciente',
  followUpInterval: 'Prazo / intervalo', followUpDate: 'Data prevista', followUpService: 'Serviço / profissional',
  followUpNotes: 'Observações para o acompanhamento',
  certificateFrom: 'Início do período', certificateTo: 'Fim do período',
};

function SoapNavigation() {
  const [current, setCurrent] = useState(() => window.location.hash.slice(1) || 'subjetivo');
  useEffect(() => {
    const sync = () => setCurrent(window.location.hash.slice(1) || 'subjetivo');
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  return <nav className="clinical-soap-nav" aria-label="Seções do atendimento">
    {sections.map(([id, letter, label]) => <a key={id} href={`#${id}`} aria-current={current === id ? 'location' : undefined}>
      {letter && <strong aria-hidden="true">{letter}</strong>} {label}
    </a>)}
  </nav>;
}

function SoapSection({ index, children }) {
  const [id, letter, , title] = sections[index];
  return <div id={id} className="clinical-soap-anchor" tabIndex={-1}>
    <Card className={letter ? 'clinical-soap-card' : ''}
      title={<>{letter && <span className="clinical-soap-letter" aria-hidden="true">{letter}</span>}{title}</>}>
      {children}
    </Card>
  </div>;
}

function TriageSummary({ triage }) {
  const data = triage.clinical;
  const allergy = allergyOptions.find(item => item.value === data.allergyStatus)?.label;
  const recorded = value => value ?? 'Não registrado';
  return <Card title="Resumo da triagem" className="clinical-triage-summary" description="Fonte: Enfermagem"
    action={<span className="clinical-badge">Somente leitura</span>}>
    <div className="clinical-triage-columns">
      <ClinicalSummary fields={[
        ['Queixa principal', recorded(data.chiefComplaint)], ['Relato complementar', recorded(data.narrative)],
        ['Início dos sintomas', recorded(data.symptomOnset)], ['Duração dos sintomas', recorded(data.symptomDuration)],
        ['Alergias', recorded(allergy)], ['Detalhes de alergias', recorded(data.allergyDetails)],
        ['Antecedentes', recorded(data.relevantHistory)], ['Observações', recorded(data.observations)],
      ]} />
      <ClinicalSummary fields={[
        ['Classificação declarada', <DeclaredRisk code={data.riskClassification} />],
        ['Protocolo declarado', recorded(data.riskProtocol)], ['Observações da classificação', recorded(data.riskNotes)],
        ['Profissional de Enfermagem', triage.professionalName], ['Classificação registrada em', displayAttendanceTime(triage.riskClassifiedAt)],
        ['Início da triagem', displayAttendanceTime(triage.startedAt)], ['Conclusão da triagem', displayAttendanceTime(triage.finalizedAt)],
      ]} />
    </div>
    <div className="clinical-nursing-measurement">
      <h3>Medições registradas pela Enfermagem</h3>
      <ClinicalSummary fields={measurements.map(([name, label, unit]) => [label, measurementDisplay(data[name], unit)])} />
      <div className="clinical-measurement-notes">
        <ClinicalSummary fields={[[ 'Observações das medições', recorded(data.measurementNotes) ]]} />
      </div>
    </div>
  </Card>;
}

export function MedicalRecord({ readOnly = false }) {
  const { consultationId } = useParams();
  const back = readOnly ? medicalPaths.history : medicalPaths.queue;
  const backLabel = readOnly ? 'Voltar ao histórico' : 'Voltar para fila';
  if (!consultationId) return <ClinicalRecordUnavailable title="Atendimento Médico" back={back} backLabel={backLabel} />;
  return <ConsultationRecord key={consultationId} id={consultationId} back={back} backLabel={backLabel} readOnly={readOnly} />;
}

function ConsultationRecord({ id, back, backLabel, readOnly }) {
  const { requestConsultations } = useAuth();
  const path = '/' + encodeURIComponent(id);
  const { result, retry } = useApiRead(requestConsultations, path, { refreshOnResume: true });
  const [initial, setInitial] = useState(null);
  const unfinished = readOnly && result?.data && !result.data.finalizedAt;
  const unavailable = unfinished || [401, 403, 404].includes(result?.error?.status);
  if (unavailable && initial) setInitial(null);
  if (!initial && result?.data && !unavailable) setInitial(result.data);
  if (unfinished) return <ClinicalRecordUnavailable title="Atendimento Médico" back={back} backLabel={backLabel} selected />;
  return <>
    <ClinicalHeading title="Atendimento Médico"
      action={<Button variant="outline" icon="arrow-left" to={back}>{backLabel}</Button>} />
    {!initial || unavailable ? <Card><MedicalReadStatus result={result} retry={retry} /></Card>
      : <ConsultationEditor initial={initial} result={result} retry={retry} path={path}
        onAccessLost={() => { setInitial(null); retry(); }} />}
  </>;
}

function ConsultationEditor({ initial, result, retry, path, onAccessLost }) {
  const { state, requestConsultations } = useAuth();
  const [record, setRecord] = useState(initial);
  const [draft, setDraft] = useState(() => medicalDraft(initial.clinical));
  const [feedback, setFeedback] = useState(null);
  const [pending, setPending] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const confirmationId = useId();
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);

  const latest = result?.data;
  const newer = latest && latest.version > record.version;
  const previous = medicalDraft(record.clinical);
  const changed = Object.keys(draft).filter(name => draft[name] !== previous[name]);
  const dirty = changed.length > 0;
  const syncRequired = conflict || Boolean(newer);
  const viewing = Boolean(record.finalizedAt);
  const closedElsewhere = Boolean(newer && latest.finalizedAt);
  const locked = pending || state.status !== 'authenticated' || closedElsewhere;
  const required = !record.clinical.reason || !record.clinical.management;
  const canSave = dirty && !locked && !syncRequired && Boolean(latest) && !viewing;
  const canFinish = !dirty && !required && !locked && !syncRequired && Boolean(latest) && !viewing;
  const compared = newer ? medicalDraft(latest.clinical) : null;
  const overlaps = compared ? changed.filter(name => compared[name] !== previous[name] && compared[name] !== draft[name]) : [];

  function load(source, keepLocal = false) {
    const saved = medicalDraft(source.clinical);
    for (const name of keepLocal ? changed : []) saved[name] = draft[name];
    setRecord(source);
    setDraft(saved);
    setConflict(false);
    setConfirming(false);
    setFeedback(null);
  }
  if (newer && !dirty && !pending && !conflict) load(latest);

  async function write(finalize) {
    if (request.current || (finalize ? !(confirming && canFinish) : !canSave)) return;
    let body;
    try {
      body = finalize ? { version: record.version } : medicalPatch(record, draft);
    } catch (error) {
      setFeedback({ error: error.message });
      return;
    }
    const abort = new AbortController();
    request.current = abort;
    setPending(true);
    setConfirming(false);
    setFeedback(null);
    try {
      const saved = await requestConsultations(finalize ? path + '/finalize' : path,
        { method: finalize ? 'POST' : 'PATCH', body, signal: abort.signal });
      if (!abort.signal.aborted) {
        load(saved);
        setFeedback({ success: finalize ? 'Atendimento finalizado.' : 'Rascunho salvo.' });
      }
    } catch (error) {
      if (abort.signal.aborted) return;
      if (error.status === 404) return onAccessLost();
      if (error.status === 409) setConflict(true);
      if (error.status === 409 || !error.status || error.status >= 500) retry();
      setFeedback({ error: consultationError(error, finalize ? 'finalize' : 'save') });
    } finally {
      request.current = null;
      if (!abort.signal.aborted) setPending(false);
    }
  }

  function field(name, props = {}) {
    if (viewing) return <ClinicalField name={name} label={labels[name]} value={draft[name]} readOnly multi={!props.type} />;
    return <Field name={name} label={labels[name]} value={draft[name]} multi={!props.type}
      onChange={event => {
        const value = event.target.value;
        setDraft(current => ({ ...current, [name]: value }));
        setConfirming(false);
        setFeedback(null);
      }} {...props} />;
  }

  const { attendance, professional, startedAt, updatedAt, finalizedAt, documents } = record;
  const { patient } = attendance;
  const registration = professional.registration ? `${professional.council}-${professional.state} ${professional.registration}` : 'Não informado';
  return <>
    <Card title={`Paciente: ${patient.socialName || patient.fullName}`} className="clinical-patient"
      action={<span className="clinical-badge">{attendanceStatuses[attendance.status]}</span>}>
      <ClinicalSummary fields={[
        ...(patient.socialName ? [['Nome completo', patient.fullName]] : []),
        ['Nascimento', displayBirthDate(patient.birthDate)], ['Prontuário', patient.recordNumber],
        ['Chegada', displayAttendanceTime(attendance.arrivedAt)], ['Início da consulta', displayAttendanceTime(startedAt)],
        ['Profissional responsável', professional.name],
      ]} />
    </Card>
    <TriageSummary triage={record.triage} />
    <SoapNavigation />
    <form className="clinical-form clinical-form--soap" onSubmit={event => { event.preventDefault(); write(false); }}>
      <div className="clinical-finalization">
        <div aria-live="polite">
          <p>{viewing ? feedback?.success || 'Ficha concluída · Somente leitura'
            : dirty ? 'Alterações não salvas.' : feedback?.success || 'Dados salvos em ' + displayAttendanceTime(updatedAt) + '.'}</p>
          {!result && <p>Consultando a versão salva…</p>}
          {result?.error && <MedicalReadStatus result={result} retry={retry} />}
        </div>
        {!viewing && <Button type="submit" disabled={!canSave}>
          {pending ? 'Salvando…' : 'Salvar rascunho'}
        </Button>}
      </div>
      {feedback?.error && <p role="alert">{feedback.error}</p>}
      {syncRequired && <Card title="A ficha mudou em outra sessão">
        <p role="status">{closedElsewhere ? 'A consulta foi finalizada. Confira a ficha em leitura. Suas edições locais permanecem nesta tela.'
          : 'Seu rascunho continua nesta tela. Confira a versão salva antes de prosseguir.'}</p>
        {overlaps.length > 0 && <details open>
          <summary>Valores salvos em campos também editados aqui</summary>
          <ClinicalSummary fields={overlaps.map(name => [labels[name], compared[name] || 'Não registrado'])} />
        </details>}
        {newer && <div className="clinical-row-actions">
          <Button variant="outline" disabled={pending || state.status !== 'authenticated'} onClick={() => load(latest)}>
            Descartar rascunho e carregar dados salvos
          </Button>
          {!closedElsewhere && <Button variant="outline" disabled={locked} onClick={() => load(latest, true)}>
            Manter minhas edições para revisar e salvar
          </Button>}
        </div>}
      </Card>}
      <fieldset className="clinical-fields" disabled={locked} aria-label="Dados do atendimento médico">
        <SoapSection index={0}>
          {field('reason')}
          {field('presentIllness')}
          {field('reportedSymptoms')}
          <FormGrid columns={2}>
            {field('personalHistory')}{field('familyHistory')}{field('currentMedications')}{field('allergies')}
          </FormGrid>
        </SoapSection>
        <SoapSection index={1}>
          {field('physicalExam')}
          <FormGrid columns={2}>{field('clinicalFindings')}{field('examResults')}</FormGrid>
        </SoapSection>
        <SoapSection index={2}>
          {field('identifiedProblems')}
          <FormGrid columns={2}>{field('diagnosticHypotheses')}{field('diagnosis')}</FormGrid>
          {field('icd10Code', { type: 'text', hint: 'Opcional. Validação de formato.' })}
        </SoapSection>
        <SoapSection index={3}>
          {field('management')}
          <section className="clinical-request">
            <h3>Solicitação de exames</h3>
            {field('requestedExams')}
            {documents.examRequest && <ClinicalSummary fields={[
              ['Responsável', professional.name],
              ['Registro da solicitação', documents.examRequest.createdAt
                ? displayAttendanceTime(documents.examRequest.createdAt) : 'Registro anterior sem horário próprio'],
            ]} />}
          </section>
          {field('instructions')}
          <section className="clinical-request">
            <h3>Retorno e acompanhamento</h3>
            <FormGrid>
              {field('followUpInterval', { type: 'text' })}
              {field('followUpDate', { type: 'date' })}
              {field('followUpService', { type: 'text' })}
            </FormGrid>
            {field('followUpNotes')}
          </section>
        </SoapSection>
        <SoapSection index={4}>
          {(!viewing || documents.demonstrationCertificate) && <section className="clinical-request">
            <h3>Atestado demonstrativo · Sem validade jurídica</h3>
            <FormGrid columns={2}>
              {field('certificateFrom', { type: 'date' })}
              {field('certificateTo', { type: 'date' })}
            </FormGrid>
            {documents.demonstrationCertificate && <ClinicalSummary fields={[
              ['Responsável pelo registro', professional.name],
              ['Registrado em', displayAttendanceTime(documents.demonstrationCertificate.createdAt)],
            ]} />}
          </section>}
          <ClinicalSummary fields={[
            ['Profissional responsável', professional.name], ['Registro profissional', registration],
            ['Início da consulta', displayAttendanceTime(startedAt)], ['Último salvamento', displayAttendanceTime(updatedAt)],
            ...(viewing ? [['Finalizado por', professional.name], ['Conclusão', displayAttendanceTime(finalizedAt)]] : []),
          ]} />
          {viewing ? <Button variant="outline" to={medicalPaths.history}>Histórico de atendimentos</Button> : <div className="clinical-finalization">
            <p className="clinical-muted">{dirty ? 'Salve as alterações antes de finalizar.'
              : required ? 'Salve o motivo da consulta e a conduta médica para habilitar a finalização.' : 'A finalização encerra o atendimento e bloqueia a edição.'}</p>
            <div className="clinical-row-actions">
              <Button type="submit" variant="outline" disabled={!canSave}>Salvar rascunho</Button>
              {!confirming && <Button disabled={!canFinish} aria-controls={confirmationId} onClick={() => setConfirming(true)}>Finalizar atendimento</Button>}
            </div>
            {confirming && canFinish && <div id={confirmationId} className="clinical-row-actions">
              <Button variant="outline" onClick={() => setConfirming(false)}>Cancelar confirmação</Button>
              <Button onClick={() => write(true)}>Confirmar finalização</Button>
            </div>}
          </div>}
        </SoapSection>
      </fieldset>
    </form>
  </>;
}
