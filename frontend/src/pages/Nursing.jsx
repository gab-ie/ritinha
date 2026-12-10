import { useParams } from 'react-router';
import { Button, Card, Field, FormGrid, SectionBlock, Shortcut } from '../components/UI';
import {
  ClinicalField, ClinicalHeading, ClinicalRecordUnavailable,
  ClinicalSection, ClinicalStats, ClinicalSummary, ClinicalTable,
} from '../components/ClinicalUI';
import { nursingPaths, triageDestinations } from '../config/navigation';
import { useAuth } from '../auth/context';
import { useApiRead } from './useAttendanceRead';
import { TriageReadStatus } from './TriageQueue';
import { attendanceStatuses, displayAttendanceTime } from '../config/attendances';
import { displayBirthDate } from './patient-fields';
import '../styles/clinical.css';

const overviewStats = [['awaiting', 'Pacientes aguardando triagem'], ['inTriage', 'Triagens em andamento']];

export function NursingOverview() {
  const { state, requestTriages } = useAuth();
  const { result, retry } = useApiRead(requestTriages, '/queue?limit=1', { refreshOnResume: true });
  return <>
    <ClinicalHeading title="Visão Geral" role="Enfermeiro(a)" professional={state.user.name} />
    <ClinicalSection title="Atividades da Enfermagem" description="Atendimentos ativos no setor."
      action={<Button variant="outline" data-session-control disabled={!result} onClick={retry}>Atualizar</Button>}>
      {result?.data ? <ClinicalStats items={overviewStats} values={result.data} /> : <TriageReadStatus result={result} retry={retry} />}
    </ClinicalSection>
    <ClinicalSection title="Acesso rápido" description="Atalhos para as principais funcionalidades do setor.">
      <div className="shortcut-grid">
        <Shortcut title="Acessar fila de triagem" text="Gerenciar pacientes aguardando atendimento." icon="users" to={nursingPaths.queue} ctaVariant="primary" />
        <Shortcut title="Registros de triagem" text="Consultar a disponibilidade do histórico de triagens concluídas." icon="file-text" to={nursingPaths.history} cta="Abrir" ctaVariant="outline" />
      </div>
    </ClinicalSection>
  </>;
}

const measurements = [
  ['pressaoArterial', 'Pressão arterial', 'mmHg'],
  ['frequenciaCardiaca', 'Frequência cardíaca', 'bpm'],
  ['frequenciaRespiratoria', 'Frequência respiratória', 'ipm'],
  ['temperaturaC', 'Temperatura', '°C'],
  ['saturacaoO2', 'Saturação O₂', '%'],
  ['pesoKg', 'Peso', 'kg'],
  ['alturaM', 'Altura', 'm'],
  ['glicemiaCapilar', 'Glicemia capilar', 'mg/dL'],
];

export function TriageForm({ readOnly = false }) {
  const { triageId } = useParams();
  const back = readOnly ? nursingPaths.history : nursingPaths.queue;
  const backLabel = readOnly ? 'Voltar aos registros de triagem' : 'Retornar à fila de triagem';
  if (!triageId) return <ClinicalRecordUnavailable title="Ficha de Triagem" back={back} backLabel={backLabel} />;
  return <TriageRecord key={triageId} id={triageId} back={back} backLabel={backLabel} />;
}

function TriageRecord({ id, back, backLabel }) {
  const { requestTriages } = useAuth();
  const { result, retry } = useApiRead(requestTriages, '/' + encodeURIComponent(id), { refreshOnResume: true });
  const record = result?.data;
  const heading = <ClinicalHeading title="Ficha de Triagem"
    action={<Button to={back} icon="arrow-left" variant="outline">{backLabel}</Button>} />;
  if (!record) return <>{heading}<Card><TriageReadStatus result={result} retry={retry} /></Card></>;

  const { attendance } = record;
  const { patient } = attendance;
  const field = (name, label, props) => <ClinicalField key={name} name={name} label={label} disabled {...props} />;
  return <>
    {heading}
    <Card className="clinical-patient" title={patient.socialName || patient.fullName}
      description={`Prontuário ${patient.recordNumber} · ${attendanceStatuses[attendance.status]}`} />
    <div className="clinical-form clinical-form--triage">
      <p className="helper-banner">Triagem iniciada. O preenchimento clínico e a finalização estarão disponíveis em uma próxima etapa.</p>
      <fieldset className="clinical-fields" disabled aria-label="Dados da triagem">
        <SectionBlock number="1" title="Identificação do paciente" subtitle="Dados existentes no cadastro.">
          <ClinicalSummary fields={[
            ['Nome completo', patient.fullName], ...(patient.socialName ? [['Nome social', patient.socialName]] : []),
            ['Prontuário', patient.recordNumber], ['Data de nascimento', displayBirthDate(patient.birthDate)],
            ['Chegada', displayAttendanceTime(attendance.arrivedAt)], ['Situação', attendanceStatuses[attendance.status]],
          ]} />
        </SectionBlock>
        <SectionBlock number="2" title="Motivo do atendimento" subtitle="Queixa principal, relato subjetivo e observações do profissional.">
          {field('queixaPrincipal', 'Queixa principal', { placeholder: 'Descrever a queixa principal relatada pelo paciente ou acompanhante.' })}
          {field('relatoPaciente', 'Descrição da queixa e relato do paciente', { multi: true, placeholder: 'Registrar o relato subjetivo, incluindo início, duração, intensidade e localização.' })}
          <FormGrid columns={2}>
            {field('inicioSintomas', 'Início dos sintomas', { placeholder: 'Informar data e horário de início quando disponível.' })}
            {field('duracaoSintomas', 'Duração dos sintomas', { placeholder: 'Tempo de evolução dos sintomas.' })}
          </FormGrid>
          {field('informacoesComplementares', 'Informações complementares', { multi: true, placeholder: 'Registrar informações adicionais relatadas pelo paciente ou acompanhante.' })}
          {field('observacoesProfissional', 'Observações do profissional', { multi: true, placeholder: 'Registrar observações objetivas, achados clínicos e contexto de atendimento.' })}
        </SectionBlock>
        <SectionBlock number="3" title="Avaliação e medições" subtitle="Medições opcionais conforme a avaliação e o protocolo da unidade.">
          <FormGrid>
            {measurements.map(([name, label, placeholder]) => field(name, label, { placeholder, inputMode: name === 'pressaoArterial' ? undefined : 'decimal' }))}
            {field('observacoesMedicoes', 'Observações das medições', { multi: true, placeholder: 'Registrar condições de aferição, equipamentos utilizados e achados relevantes.' })}
          </FormGrid>
        </SectionBlock>
        <SectionBlock number="4" title="Classificação de risco/vulnerabilidade" subtitle="Decisão registrada pelo profissional, conforme o protocolo institucional.">
          {field('protocoloInstitucional', 'Protocolo institucional utilizado', { placeholder: 'Protocolo de classificação adotado pela unidade.', disabled: true })}
          {field('classificacaoRiscoId', 'Classificação feita pelo profissional', {
            options: [], placeholder: 'Classificação indisponível nesta etapa',
          })}
          {field('observacoesClassificacao', 'Observações complementares', { multi: true, placeholder: 'Justificar a decisão profissional com base nos achados clínicos e no protocolo.' })}
        </SectionBlock>
        <SectionBlock number="5" title="Direcionamento interno" subtitle="Definição do fluxo de atendimento após a triagem.">
          {field('destino', 'Destino', { options: triageDestinations, placeholder: 'Selecionar destino interno' })}
        </SectionBlock>
        <SectionBlock number="6" title="Responsável e finalização" subtitle="Registro profissional e estado da ficha.">
          <ClinicalSummary fields={[
            ['Profissional responsável', record.professionalName], ['Início', displayAttendanceTime(record.startedAt)],
          ]} />
          <div className="clinical-action-row">
            <Button variant="outline" disabled>Salvar rascunho</Button>
            <Button disabled>Finalizar triagem</Button>
          </div>
        </SectionBlock>
      </fieldset>
    </div>
  </>;
}

export function TriageHistory() {
  const { state } = useAuth();
  return <>
    <ClinicalHeading title="Registros de Triagem" role="Enfermeiro(a)" professional={state.user.name} />
    <Card title="Filtros de busca" description="A pesquisa ficará disponível com os registros concluídos.">
      <fieldset className="clinical-fields" disabled aria-label="Filtros do histórico">
        <FormGrid columns={4}>
          <Field name="busca" type="search" label="Nome ou prontuário" />
          <Field name="dataInicial" type="date" label="Data inicial" />
          <Field name="dataFinal" type="date" label="Data final" />
          <Field name="profissionalId" label="Profissional responsável" options={[]} />
        </FormGrid>
      </fieldset>
    </Card>
    <Card className="clinical-list">
      <ClinicalTable label="Registros de triagem" columns={['Paciente', 'Data da triagem', 'Profissional responsável', 'Direcionamento interno']} size="history"
        emptyTitle="Histórico de triagens concluídas indisponível"
        description="Acesse a fila para retomar uma triagem em andamento." />
      <Button variant="outline" to={nursingPaths.queue}>Acessar fila de triagem</Button>
    </Card>
  </>;
}
