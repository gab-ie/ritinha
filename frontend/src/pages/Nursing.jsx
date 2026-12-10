import { useEffect, useId, useRef, useState } from 'react';
import { generatePath, useParams } from 'react-router';
import { Button, Card, Field, FormGrid, SectionBlock, Shortcut } from '../components/UI';
import {
  ClinicalField, ClinicalFilters, ClinicalHeading, ClinicalRecordUnavailable,
  ClinicalSection, ClinicalStats, ClinicalSummary, ClinicalTable,
} from '../components/ClinicalUI';
import { AttendancePagination } from '../components/ReceptionAttendanceList';
import { nursingPaths, triageDestinations } from '../config/navigation';
import { useAuth } from '../auth/context';
import { useApiRead } from './useAttendanceRead';
import { TriageReadStatus } from './TriageQueue';
import { attendanceStatuses, displayAttendanceTime } from '../config/attendances';
import { displayBirthDate } from './patient-fields';
import { allergyOptions, directionMessage, finalizationMessage, measurementDisplay, measurements, riskCategory, riskOptions,
  triageDraft, triagePatch } from './triage-record';
import { triageError, triageHistoryPath } from '../config/triages';
import '../styles/clinical.css';

const overviewStats = [['awaiting', 'Pacientes aguardando triagem'], ['inTriage', 'Triagens em andamento'],
  ['completedToday', 'Triagens concluídas hoje']];

function CompletedTriageLink({ id }) {
  return <Button variant="outline" to={generatePath(nursingPaths.record, { triageId: id })}>Consultar ficha</Button>;
}

export function NursingOverview() {
  const { state, requestTriages } = useAuth();
  const { result, retry } = useApiRead(requestTriages, '/overview', { refreshOnResume: true });
  const data = result?.data;
  return <>
    <ClinicalHeading title="Visão Geral" role="Enfermeiro(a)" professional={state.user.name} />
    <ClinicalSection title="Atividades da Enfermagem" description="Indicadores de toda a Enfermagem."
      action={<Button variant="outline" data-session-control disabled={!result} onClick={retry}>Atualizar</Button>}>
      {data ? <ClinicalStats items={overviewStats} values={data} /> : <TriageReadStatus result={result} retry={retry} />}
    </ClinicalSection>
    {data && <ClinicalSection title="Minhas conclusões recentes">
      <Card className="clinical-list"><ClinicalTable label="Minhas conclusões recentes" size="compact"
        columns={['Paciente', 'Conclusão', 'Ação']} emptyTitle="Nenhuma triagem concluída por você."
        rows={data.recentCompletions.map(item => ({ id: item.id, cells: [
          item.patientName, displayAttendanceTime(item.finalizedAt), <CompletedTriageLink id={item.id} />,
        ] }))} /></Card>
    </ClinicalSection>}
    <ClinicalSection title="Acesso rápido" description="Atalhos para as principais funcionalidades do setor.">
      <div className="shortcut-grid">
        <Shortcut title="Acessar fila de triagem" text="Gerenciar pacientes aguardando atendimento." icon="users" to={nursingPaths.queue} ctaVariant="primary" />
        <Shortcut title="Registros de triagem" text="Consultar as triagens que você concluiu." icon="file-text" to={nursingPaths.history} cta="Abrir" ctaVariant="outline" />
      </div>
    </ClinicalSection>
  </>;
}

export function TriageForm({ readOnly = false }) {
  const { triageId } = useParams();
  const back = readOnly ? nursingPaths.history : nursingPaths.queue;
  const backLabel = readOnly ? 'Voltar aos registros de triagem' : 'Retornar à fila de triagem';
  if (!triageId) return <ClinicalRecordUnavailable title="Ficha de Triagem" back={back} backLabel={backLabel} />;
  return <TriageRecord key={triageId} id={triageId} back={back} backLabel={backLabel} readOnly={readOnly} />;
}

function TriageRecord({ id, back, backLabel, readOnly }) {
  const { requestTriages } = useAuth();
  const path = '/' + encodeURIComponent(id);
  const { result, retry } = useApiRead(requestTriages, path + '/clinical', { refreshOnResume: true });
  const [initial, setInitial] = useState(null);
  const unfinished = readOnly && result?.data && !result.data.finalizedAt;
  const unavailable = unfinished || [401, 403, 404].includes(result?.error?.status);
  if (unavailable && initial) setInitial(null);
  if (!unavailable && !initial && result?.data) setInitial(result.data);
  const heading = <ClinicalHeading title="Ficha de Triagem"
    action={<Button to={back} icon="arrow-left" variant="outline">{backLabel}</Button>} />;
  if (unfinished) return <>{heading}<Card><p role="status">Esta triagem ainda está em andamento.</p></Card></>;
  if (!initial || unavailable) return <>{heading}<Card><TriageReadStatus result={result} retry={retry} /></Card></>;
  return <>{heading}<TriageEditor initial={initial} result={result} retry={retry} path={path} readOnly={readOnly}
    onAccessLost={() => { setInitial(null); retry(); }} /></>;
}

function TriageEditor({ initial, result, retry, path, readOnly, onAccessLost }) {
  const { requestTriages, state } = useAuth();
  const [record, setRecord] = useState(initial);
  const [draft, setDraft] = useState(() => triageDraft(initial.clinical));
  const [feedback, setFeedback] = useState(null);
  const [pending, setPending] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [directionRequested, setDirectionRequested] = useState(false);
  const directionId = useId();
  const completionId = useId();
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);

  const previous = triageDraft(record.clinical);
  const dirty = Object.keys(draft).some(name => draft[name] !== previous[name]);
  const latest = result?.data;
  const newer = latest && latest.version > record.version;
  const syncRequired = conflict || Boolean(newer);
  const view = latest && latest.version >= record.version ? latest : record;
  const finalized = Boolean(view.finalizedAt);
  const active = !finalized && view.attendance.status === 'em_triagem';
  const viewing = readOnly || Boolean(record.finalizedAt) || record.attendance.status !== 'em_triagem';
  const locked = state.status !== 'authenticated' || !latest || pending || syncRequired || !active;
  const completionMessage = finalizationMessage(record.clinical);
  const directionBlocked = Boolean(directionMessage(draft, true));
  const directionNotice = directionMessage(draft, directionRequested);
  const completionNotice = directionBlocked ? '' : dirty ? 'Salve as alterações antes de finalizar.' : completionMessage;

  function load(source) {
    setRecord(source);
    setDraft(triageDraft(source.clinical));
    setConflict(false);
    setConfirming(false);
    setDirectionRequested(false);
    setFeedback(null);
  }
  if (newer && !dirty && !pending && !conflict) load(latest);

  function updateField(name, value) {
    setConfirming(false);
    if (name === 'destination' || name === 'riskClassification') setDirectionRequested(false);
    setDraft(current => ({
      ...current, [name]: value,
      ...(name === 'allergyStatus' && value !== 'presenca_relatada' ? { allergyDetails: '' } : {}),
      ...(name === 'riskClassification' && !value.trim() ? { riskProtocol: '' } : {}),
    }));
  }

  async function write(finalize) {
    if (locked || viewing || request.current || (finalize ? dirty || completionMessage : !dirty)) return;
    let body;
    try {
      body = finalize ? { version: record.version } : triagePatch(record, draft);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      setFeedback({ error: error.message });
      return;
    }
    const abort = new AbortController();
    request.current = abort;
    setPending(true);
    setConfirming(false);
    setFeedback(null);
    try {
      const saved = await requestTriages(path + (finalize ? '/finalize' : ''), {
        method: finalize ? 'POST' : 'PATCH', body, signal: abort.signal,
      });
      if (!abort.signal.aborted) {
        load(saved);
        setFeedback({ message: finalize ? 'Triagem finalizada e atendimento encaminhado para consulta.' : 'Rascunho salvo.' });
      }
    } catch (error) {
      if (abort.signal.aborted) return;
      if (error.code === 'TRIAGE_ACCESS_DENIED' || error.code === 'TRIAGE_NOT_FOUND') {
        onAccessLost();
        return;
      } else if (error.status === 409) {
        setConflict(true);
        retry();
      }
      setFeedback({ error: error.status >= 500 || !error.status
        ? 'A gravação não pôde ser confirmada. Confira a ficha antes de tentar novamente.'
        : triageError(error, true) });
    } finally {
      request.current = null;
      if (!abort.signal.aborted) setPending(false);
    }
  }

  const { attendance, professionalName, startedAt } = view;
  const { patient } = attendance;
  const category = riskCategory(draft.riskClassification);
  const legacyCategory = draft.riskClassification && !category;
  function field(name, label, props = {}) {
    const value = draft[name];
    if (viewing) {
      const display = props.options?.find(option => option.value === value)?.label ?? value;
      return <ClinicalField key={name} name={name} label={label} value={display} multi={props.multi} readOnly />;
    }
    return <Field key={name} name={name} label={label} value={value}
      onChange={event => updateField(name, event.target.value)} {...props} />;
  }

  return <>
    <Card className="clinical-patient" title={patient.socialName || patient.fullName}
      description={`Prontuário ${patient.recordNumber} · ${attendanceStatuses[attendance.status]}`} />
    <form className="clinical-form clinical-form--triage" aria-busy={pending} onSubmit={event => { event.preventDefault(); write(false); }}>
      {feedback?.message && <p className="helper-banner" role="status">{feedback.message}</p>}
      {feedback?.error && <p role="alert">{feedback.error}</p>}
      {pending && <p role="status">Gravando a ficha…</p>}
      {!result && <p role="status">Verificando a ficha…</p>}
      {result?.error && <Card><TriageReadStatus result={result} retry={retry} /></Card>}
      {syncRequired && <Card>
        <p role="alert">{finalized ? 'A triagem foi concluída em outra sessão.' : 'A ficha mudou em outra sessão.'}</p>
        <Button variant="outline" disabled={!latest || latest.version <= record.version} onClick={() => load(latest)}>
          {dirty ? 'Descartar alterações locais e carregar versão atual' : 'Carregar versão atual'}
        </Button>
      </Card>}
      <fieldset className="clinical-fields" disabled={locked || viewing} aria-label="Dados da triagem">
        <SectionBlock number="1" title="Identificação do paciente" subtitle="Dados existentes no cadastro.">
          <ClinicalSummary fields={[
            ['Nome completo', patient.fullName], ...(patient.socialName ? [['Nome social', patient.socialName]] : []),
            ['Prontuário', patient.recordNumber], ['Data de nascimento', displayBirthDate(patient.birthDate)],
            ['Chegada', displayAttendanceTime(attendance.arrivedAt)], ['Situação do atendimento', attendanceStatuses[attendance.status]],
          ]} />
        </SectionBlock>
        <SectionBlock number="2" title="Motivo do atendimento" subtitle="Queixa, relato, alergias e antecedentes pertinentes.">
          {field('chiefComplaint', 'Queixa principal', { maxLength: 500 })}
          {field('narrative', 'Relato complementar', { multi: true, maxLength: 2000 })}
          <FormGrid columns={2}>
            {field('symptomOnset', 'Início dos sintomas', { maxLength: 160 })}
            {field('symptomDuration', 'Duração dos sintomas', { maxLength: 160 })}
          </FormGrid>
          {field('allergyStatus', 'Alergias', { options: allergyOptions, placeholder: 'Informação não registrada' })}
          {draft.allergyStatus === 'presenca_relatada' && field('allergyDetails', 'Alergias relatadas', { multi: true, maxLength: 1000 })}
          {field('relevantHistory', 'Antecedentes pertinentes', { multi: true, maxLength: 2000 })}
          {field('observations', 'Observações do profissional', { multi: true, maxLength: 2000 })}
        </SectionBlock>
        <SectionBlock number="3" title="Avaliação e medições" subtitle="Registre as medições realizadas.">
          <div className="form-grid form-grid-3 triage-measurements">
            {measurements.map(([name, label, unit, scale]) => viewing
              ? <ClinicalField key={name} name={name} label={label} value={measurementDisplay(draft[name], unit)} readOnly />
              : field(name, `${label} (${unit})`, {
                inputMode: scale ? 'decimal' : 'numeric',
                hint: scale ? `até ${scale} ${scale === 1 ? 'casa decimal' : 'casas decimais'}` : undefined,
              }))}
          </div>
          {field('measurementNotes', 'Observações das medições', { multi: true, maxLength: 1000 })}
        </SectionBlock>
        <SectionBlock number="4" title="Classificação de risco/vulnerabilidade" subtitle="Registro da classificação atribuída pelo profissional.">
          {viewing
            ? <ClinicalField name="riskClassification" label={legacyCategory ? 'Classificação anterior registrada' : 'Classificação feita pelo profissional'}
              value={category
                ? <span className="triage-risk-label" data-risk-category={category.value}>{category.label}</span>
                : draft.riskClassification || 'Não registrada'} readOnly />
            : <div className="triage-risk-select" data-risk-category={category?.value}>
              <Field name="riskClassification" label="Classificação feita pelo profissional" options={riskOptions}
                placeholder={legacyCategory ? 'Selecionar categoria para substituir' : 'Sem classificação registrada'}
                value={category?.value ?? ''}
                onChange={event => updateField('riskClassification', event.target.value)} />
              {legacyCategory && <>
                <ClinicalField name="legacyRisk" label="Classificação anterior registrada" value={draft.riskClassification} readOnly />
                <Button variant="outline" onClick={() => updateField('riskClassification', '')}>Remover classificação anterior</Button>
              </>}
            </div>}
          {field('riskProtocol', 'Protocolo institucional declarado', { maxLength: 160, disabled: !draft.riskClassification?.trim() })}
          {field('riskNotes', 'Observações da classificação', { multi: true, maxLength: 1000 })}
          {record.riskClassifiedAt && <ClinicalSummary fields={[
            ['Classificação registrada por', professionalName], ['Horário do registro', displayAttendanceTime(record.riskClassifiedAt)],
          ]} />}
        </SectionBlock>
        <SectionBlock number="5" title="Direcionamento interno" subtitle="Destino informado pelo profissional.">
          {field('destination', 'Destino', { options: triageDestinations, placeholder: 'Selecionar destino interno' })}
          {!viewing && active && directionNotice && <p id={directionId} role="status">{directionNotice}</p>}
        </SectionBlock>
        <SectionBlock number="6" title="Responsável e finalização" subtitle="Registro profissional e estado da ficha.">
          <ClinicalSummary fields={[
            ['Profissional responsável', professionalName], ['Início', displayAttendanceTime(startedAt)],
            ['Situação da triagem', finalized ? 'Concluída' : 'Em andamento'],
            ...(finalized ? [['Finalizada por', professionalName], ['Conclusão', displayAttendanceTime(view.finalizedAt)]] : []),
          ]} />
          {!viewing && active && <div className="clinical-action-row">
            <Button type="submit" variant="outline" disabled={locked || !dirty}>Salvar rascunho</Button>
            <Button disabled={locked || (!directionBlocked && (dirty || Boolean(completionMessage)))}
              aria-describedby={directionNotice ? directionId : completionNotice ? completionId : undefined}
              onClick={() => directionBlocked ? setDirectionRequested(true) : setConfirming(true)}>Finalizar triagem</Button>
            {dirty && <p role="status">Alterações não salvas.</p>}
            {completionNotice && <p id={completionId}>{completionNotice}</p>}
          </div>}
          {confirming && !locked && !dirty && <div className="clinical-action-row" role="group" aria-label="Confirmar finalização">
            <p>A ficha ficará disponível para leitura e o atendimento seguirá para consulta.</p>
            <Button variant="outline" onClick={() => setConfirming(false)}>Voltar</Button>
            <Button onClick={() => write(true)}>Confirmar finalização</Button>
          </div>}
        </SectionBlock>
      </fieldset>
    </form>
  </>;
}

const initialHistory = { q: '', from: '', to: '', page: 1 };

export function TriageHistory() {
  const { state, requestTriages } = useAuth();
  const [filters, setFilters] = useState(initialHistory);
  const [filterError, setFilterError] = useState('');
  const path = triageHistoryPath(filters);
  const { result, retry } = useApiRead(requestTriages, path, { refreshOnResume: true });
  const data = result?.data;

  function search({ q = '', from = '', to = '' }) {
    if (from && to && from > to) {
      setFilterError('A data final deve ser igual ou posterior à data inicial.');
      return;
    }
    setFilterError('');
    const next = { q: q.trim(), from, to, page: 1 };
    if (triageHistoryPath(next) === path) retry();
    else setFilters(next);
  }

  return <>
    <ClinicalHeading title="Registros de Triagem" role="Enfermeiro(a)" professional={state.user.name} />
    <Card title="Filtros de busca" description="Pesquise as triagens concluídas por você."
      action={<Button variant="outline" data-session-control disabled={!result} onClick={retry}>Atualizar</Button>}>
      <ClinicalFilters onFilter={search} submitLabel="Pesquisar">
        <FormGrid columns={3}>
          <Field name="q" type="search" label="Nome ou prontuário" maxLength={120} />
          <Field name="from" type="date" label="Conclusão a partir de" />
          <Field name="to" type="date" label="Conclusão até" />
        </FormGrid>
      </ClinicalFilters>
      {filterError && <p role="alert">{filterError}</p>}
    </Card>
    <Card className="clinical-list">
      {!data ? <TriageReadStatus result={result} retry={retry} /> : <>
        <ClinicalTable label="Registros de triagem" size="history"
          columns={['Paciente', 'Prontuário', 'Início', 'Conclusão', 'Responsável', 'Situação da triagem', 'Ação']}
          rows={data.items.map(item => ({ id: item.id, cells: [
            item.patientName, item.recordNumber, displayAttendanceTime(item.startedAt), displayAttendanceTime(item.finalizedAt),
            item.professionalName, 'Concluída', <CompletedTriageLink id={item.id} />,
          ] }))} emptyTitle="Nenhuma triagem concluída encontrada" />
        <AttendancePagination page={data.page} limit={data.limit} total={data.total} label="Paginação do histórico de triagens"
          onPage={page => setFilters({ ...filters, page })} />
      </>}
    </Card>
  </>;
}
