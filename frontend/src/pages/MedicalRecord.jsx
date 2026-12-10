import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { Button, Card, FormGrid } from '../components/UI';
import { ClinicalField, ClinicalHeading, ClinicalRecordUnavailable, ClinicalSummary, ClinicalTable } from '../components/ClinicalUI';
import { medicalPaths } from '../config/navigation';
import { displayCalendarInput } from '../config/dates';
import { TriageSummary } from './Medical';

const sections = [
  ['subjetivo', 'S', 'Subjetivo', 'Subjetivo • Anamnese', 'Relato do paciente e antecedentes relevantes para a consulta.'],
  ['objetivo', 'O', 'Objetivo', 'Objetivo • Exame físico', 'Medições, achados observados e exames complementares.'],
  ['avaliacao', 'A', 'Avaliação', 'Avaliação médica', 'Problemas, hipóteses e classificação diagnóstica da consulta.'],
  ['plano', 'P', 'Plano e conduta', 'Plano e conduta', 'Decisões, solicitações e acompanhamento.'],
  ['finalizacao', '', 'Finalização', 'Finalização do atendimento'],
];

const vitals = [
  ['pressaoSistolica', 'PAS (mmHg)'], ['pressaoDiastolica', 'PAD (mmHg)'],
  ['frequenciaCardiaca', 'FC (bpm)'], ['frequenciaRespiratoria', 'FR (irpm)'],
  ['saturacaoO2', 'SpO₂ (%)'], ['temperaturaC', 'Temp. (°C)'], ['pesoKg', 'Peso (kg)'], ['alturaCm', 'Altura (cm)'],
];
const nursingVitals = [
  ['PA', 'pressaoArterial', 'mmHg'], ['FC', 'frequenciaCardiaca', 'bpm'], ['FR', 'frequenciaRespiratoria', 'irpm'],
  ['SpO₂', 'saturacaoO2', '%'], ['Temperatura', 'temperaturaC', '°C'],
];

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

function SoapSection({ section, children, action, description }) {
  const [id, letter, , title, subtitle] = section;
  return <div id={id} className="clinical-soap-anchor" tabIndex={-1}>
    <Card className={letter ? 'clinical-soap-card' : ''}
      title={<>{letter && <span className="clinical-soap-letter" aria-hidden="true">{letter}</span>}{title}</>}
      description={description ?? subtitle} action={action}>
      {children}
    </Card>
  </div>;
}

function NursingMeasurements({ triagem }) {
  return <div className="clinical-nursing-measurement">
    <div>
      <h3>Última aferição • enfermagem</h3>
      {!nursingVitals.some(([, key]) => triagem?.[key] != null && triagem[key] !== '') && <p>Nenhuma aferição registrada</p>}
      <small>Registro: {displayCalendarInput(triagem?.dataHoraAfericao) || '—'} • somente leitura</small>
    </div>
    <ClinicalSummary fields={nursingVitals.map(([label, key, unit]) => [label, `${triagem?.[key] ?? '—'} ${unit}`])} />
  </div>;
}

function ClinicalRequest({ title, columns, emptyTitle, rows, readOnly, actionLabel = 'Adicionar', children }) {
  return <section className="clinical-request">
    <div className="clinical-inline-heading"><h3>{title}</h3>
      {!readOnly && <Button icon="plus" variant="outline" disabled>{actionLabel}</Button>}
    </div>
    {children}
    <ClinicalTable size="compact" label={title} columns={columns} rows={rows} emptyTitle={emptyTitle} />
  </section>;
}

function DiagnosticClassification({ codigos = [], readOnly }) {
  return <section className="clinical-classification">
    <h3>Classificação diagnóstica</h3>
    {!readOnly && <div className="clinical-diagnostic-controls">
      <fieldset className="clinical-code-system" aria-label="Sistema de classificação diagnóstica">
        <label><input type="radio" name="sistemaDiagnostico" value="cid10" defaultChecked /><span>CID-10</span></label>
        <label><input type="radio" name="sistemaDiagnostico" value="ciap2" /><span>CIAP-2</span></label>
      </fieldset>
      <ClinicalField name="buscaDiagnostico" label="Código ou descrição" type="search" placeholder="Pesquisar por código ou descrição" />
      <Button icon="plus" disabled>Adicionar código</Button>
    </div>}
    <ClinicalTable label="Classificações diagnósticas" size="compact" columns={['Código', 'Descrição', 'Classificação']}
      rows={codigos.map(item => ({ id: item.id, cells: [item.codigo, item.descricao, item.classificacao] }))}
      emptyTitle="Nenhum código adicionado." />
  </section>;
}

function MedicalPlan({ field, consulta, readOnly }) {
  const requestRows = items => items?.map(item => ({ id: item.id, cells: [item.nome] }));

  return <>
    {field('condutaMedica', 'Conduta médica', { multi: true, placeholder: 'Registrar a conduta definida para esta consulta' })}
    <FormGrid columns={2}>
      <ClinicalRequest title="Solicitação de exames" columns={['Item solicitado']} rows={requestRows(consulta?.exames)}
        emptyTitle="Nenhum exame solicitado." readOnly={readOnly}>
        {!readOnly && field('buscaExame', 'Exame', { type: 'search', placeholder: 'Pesquisar exame' })}
      </ClinicalRequest>
      <ClinicalRequest title="Procedimentos e intervenções" columns={['Item solicitado']} rows={requestRows(consulta?.procedimentos)}
        emptyTitle="Nenhum procedimento adicionado." readOnly={readOnly}>
        {!readOnly && field('buscaProcedimento', 'Procedimento ou intervenção', { type: 'search', placeholder: 'Pesquisar procedimento ou intervenção' })}
      </ClinicalRequest>
    </FormGrid>
    <ClinicalRequest title="Encaminhamentos" columns={['Especialidade / serviço', 'Justificativa']}
      rows={consulta?.encaminhamentos?.map(item => ({ id: item.id, cells: [item.servico, item.justificativa] }))}
      emptyTitle="Nenhum encaminhamento adicionado." readOnly={readOnly} actionLabel="Adicionar encaminhamento">
      {!readOnly && <FormGrid columns={2}>
        {field('buscaServicoEncaminhamento', 'Especialidade ou serviço', { type: 'search', placeholder: 'Pesquisar especialidade ou serviço' })}
        {field('justificativaEncaminhamento', 'Justificativa do encaminhamento')}
      </FormGrid>}
    </ClinicalRequest>
    {field('orientacoesPaciente', 'Orientações ao paciente', { multi: true, placeholder: 'Registrar orientações, cuidados e sinais de alerta abordados na consulta' })}
    <section className="clinical-request">
      <h3>Retorno e acompanhamento</h3>
      <FormGrid>
        {field('prazoRetorno', 'Prazo / intervalo', { placeholder: 'Informar prazo' })}
        {field('dataPrevistaRetorno', 'Data prevista', { type: 'date' })}
        {field('servicoRetorno', 'Serviço / profissional', { placeholder: 'Informar serviço ou profissional' })}
      </FormGrid>
      {field('observacoesRetorno', 'Observações para o acompanhamento')}
    </section>
  </>;
}

export function MedicalRecord({ atendimento, readOnly = false }) {
  const { atendimentoId } = useParams();
  const back = readOnly ? medicalPaths.history : medicalPaths.queue;
  const backLabel = readOnly ? 'Voltar ao histórico' : 'Voltar para fila';

  if (atendimentoId !== undefined &&
    (!atendimentoId.trim() || atendimento?.id == null || String(atendimento.id) !== atendimentoId || (readOnly && !atendimento.consulta))) {
    return <ClinicalRecordUnavailable title="Atendimento Médico" back={back} backLabel={backLabel} selected={Boolean(atendimentoId.trim())} />;
  }

  const record = atendimentoId ? atendimento : undefined;
  const { paciente, triagem, consulta, dataHoraAtendimento, profissionalResponsavel } = record ?? {};
  const field = (name, label, props) => <ClinicalField key={name} name={name} label={label} value={consulta?.[name]} readOnly={readOnly} {...props} />;
  const Form = record && !readOnly ? 'form' : 'div';

  return <>
    <ClinicalHeading title="Atendimento Médico"
      description={readOnly ? `Registro clínico • Atendimento: ${atendimentoId ?? '—'} • Somente leitura` : 'Prontuário eletrônico • consulta médica'}
      action={<Button variant="outline" icon="arrow-left" to={back}>{backLabel}</Button>} />
    <Card title={`Paciente: ${paciente?.nomeCompleto || '—'}`} className="clinical-patient"
      description={record ? `Atendimento ${atendimentoId}` : undefined}
      action={<span className="clinical-badge">{readOnly ? 'Somente leitura' : record?.situacao || 'Aguardando dados'}</span>}>
      <ClinicalSummary fields={[
        ['Nascimento / idade', paciente?.nascimentoIdade], ['Prontuário', paciente?.prontuario],
        ['Data e horário do atendimento', displayCalendarInput(dataHoraAtendimento) || null], ['Médica responsável', profissionalResponsavel || 'Não informado'],
      ]} />
    </Card>
    <TriageSummary triagem={triagem} />
    <SoapNavigation />
    <Form className="clinical-form clinical-form--soap" onSubmit={Form === 'form' ? event => event.preventDefault() : undefined}>
      <fieldset className="clinical-fields" disabled={!record || readOnly} aria-label="Dados do atendimento médico">
        <SoapSection section={sections[0]}>
          {field('motivoConsulta', 'Motivo da consulta', { multi: true, placeholder: 'Registrar o motivo apresentado pelo paciente' })}
          {field('historiaDoencaAtual', 'História da doença atual', { multi: true, placeholder: 'Descrever início, evolução, características e fatores associados' })}
          {field('sintomasRelatados', 'Sintomas relatados', { multi: true, placeholder: 'Registrar os sintomas descritos pelo paciente' })}
          <FormGrid columns={2}>
            {field('antecedentesPessoais', 'Antecedentes pessoais relevantes', { multi: true })}
            {field('antecedentesFamiliares', 'Antecedentes familiares relevantes', { multi: true })}
            {field('medicamentosEmUso', 'Medicamentos em uso', { multi: true, placeholder: 'Descrever os medicamentos em uso, se houver' })}
            {field('alergiasReacoesAdversas', 'Alergias e reações adversas', { multi: true, placeholder: 'Registrar substância e reação relatada' })}
          </FormGrid>
        </SoapSection>
        <SoapSection section={sections[1]}>
          <NursingMeasurements triagem={triagem} />
          <div className="clinical-inline-heading">
            <h3>{readOnly ? 'Aferições do atendimento' : 'Nova aferição'}</h3>
            {field('dataHoraAfericao', 'Data e hora', { type: 'datetime-local' })}
          </div>
          <div className="clinical-vitals">
            {vitals.map(([name, label]) => field(name, label, { inputMode: 'decimal', placeholder: 'Informar' }))}
          </div>
          <div className="clinical-inline-heading">
            <p className="clinical-muted">Origem: consulta médica • Profissional: {profissionalResponsavel || '—'}</p>
            {!readOnly && <Button variant="outline" disabled>Registrar medição</Button>}
          </div>
          {field('exameFisico', 'Exame físico', { multi: true, placeholder: 'Descrever o exame físico realizado' })}
          <FormGrid columns={2}>
            {field('achadosClinicos', 'Achados clínicos observados', { multi: true })}
            {field('resultadosExames', 'Exames complementares e resultados', { multi: true })}
          </FormGrid>
        </SoapSection>
        <SoapSection section={sections[2]}>
          {field('problemasIdentificados', 'Problemas e condições identificados', { multi: true })}
          <FormGrid columns={2}>
            {field('hipotesesDiagnosticas', 'Hipóteses diagnósticas', { multi: true })}
            {field('diagnosticoEstabelecido', 'Diagnóstico estabelecido, quando houver', { multi: true })}
          </FormGrid>
          <DiagnosticClassification codigos={consulta?.codigosDiagnosticos} readOnly={readOnly} />
        </SoapSection>
        <SoapSection section={sections[3]}><MedicalPlan field={field} consulta={consulta} readOnly={readOnly} /></SoapSection>
        <SoapSection section={sections[4]} description={`Prontuário: ${paciente?.prontuario || '—'} • Histórico médico do paciente`}
          action={<span className="clinical-badge">{readOnly ? consulta?.situacao || '—' : consulta?.situacao || 'Pendente de validação'}</span>}>
          <ClinicalSummary fields={[
            ['Médica responsável', profissionalResponsavel || 'Não informado'], ['Registro profissional', consulta?.registroProfissional],
            ['Data e hora do registro', displayCalendarInput(consulta?.dataHoraRegistro) || null],
          ]} />
          <div className="clinical-inline-heading">
            <ClinicalField name="situacaoAssinatura" label="Assinatura / validação profissional"
              value={readOnly ? consulta?.situacaoAssinatura : undefined} placeholder="Validar com credencial profissional" disabled readOnly={readOnly} />
            {!readOnly && <Button variant="outline" disabled>Validar assinatura</Button>}
          </div>
          <div className="clinical-finalization">
            <p className="clinical-muted">{readOnly ? 'Consulta do registro • somente leitura' : consulta?.situacao || 'Rascunho • ainda não finalizado'}</p>
            {!readOnly && <div className="clinical-row-actions">
              <Button variant="outline" disabled>Salvar rascunho</Button>
              <Button disabled>Finalizar atendimento</Button>
            </div>}
          </div>
        </SoapSection>
      </fieldset>
    </Form>
  </>;
}
