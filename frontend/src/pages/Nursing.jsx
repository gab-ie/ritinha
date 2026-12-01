import { useParams } from 'react-router';
import { Button, Card, Empty, Field, FormGrid, Glyph, SectionBlock, Shortcut } from '../components/UI';
import {
  ClinicalField, ClinicalFilters, ClinicalHeading, ClinicalRecordLink, ClinicalRecordUnavailable,
  ClinicalSection, ClinicalStats, ClinicalSummary, ClinicalTable,
} from '../components/ClinicalUI';
import { nursingPaths, triageDestinations } from '../config/navigation';
import '../styles/clinical.css';

const overviewStats = [
  ['aguardando', 'Pacientes aguardando triagem'],
  ['emTriagem', 'Triagens em andamento'],
  ['concluidas', 'Triagens concluídas hoje'],
];
const activityStats = [
  ['entradas', 'Entradas no setor'], ['iniciadas', 'Triagens iniciadas'], ['encaminhamentos', 'Encaminhamentos'],
  ['espera', 'Média de espera'], ['atendimentosConcluidos', 'Atendimentos concluídos'], ['equipe', 'Equipe em atuação'],
];
const shiftStats = [
  ['aguardando', 'Aguardando triagem'], ['emTriagem', 'Em triagem'], overviewStats[2],
];

export function NursingOverview({ indicadores, profissional }) {
  return <>
    <ClinicalHeading title="Visão Geral" description={`Enfermeiro(a) • ${profissional || '—'}`} role="Enfermeiro(a)" professional={profissional} />
    <ClinicalSection title="Bom dia! Confira as atividades da enfermagem hoje."
      description="Acompanhe o resumo do setor, acesse as principais funcionalidades e monitore a movimentação do dia sem sair da visão geral.">
      <ClinicalStats items={overviewStats} values={indicadores} />
    </ClinicalSection>
    <ClinicalSection title="Atividades da Enfermagem" description="Resumo visual da movimentação do setor durante o dia.">
      <Card><ClinicalStats items={activityStats} values={indicadores} compact /></Card>
    </ClinicalSection>
    <ClinicalSection title="Acesso rápido" description="Atalhos para as principais funcionalidades do setor.">
      <div className="shortcut-grid">
        <Shortcut title="Acessar fila de triagem" text="Gerenciar pacientes aguardando atendimento." icon="users" to={nursingPaths.queue} ctaVariant="primary" />
        <Shortcut title="Consultar registros de triagem" text="Acompanhar histórico e evolução dos pacientes." icon="file-text" to={nursingPaths.history} cta="Consultar" ctaVariant="outline" />
        <Shortcut title="Visualizar pacientes aguardando atendimento" text="Verificar demanda pendente do setor." icon="users" to={nursingPaths.queue} ctaVariant="primary" />
      </div>
    </ClinicalSection>
    <ClinicalSection title="Últimas atividades" description="Registros recentes da equipe de enfermagem.">
      <Card><Empty icon={null} title="Nenhuma atividade registrada" description="Os registros recentes serão exibidos aqui." /></Card>
    </ClinicalSection>
  </>;
}

export function TriageQueue({ atendimentos = [], indicadores, profissional }) {
  return <>
    <ClinicalHeading title="Painel de Enfermagem" description={`Enfermeiro(a) • ${profissional || '—'}`} role="Enfermeiro(a)" professional={profissional} />
    <ClinicalStats items={shiftStats} values={indicadores} />
    <ClinicalSection title="Fila de triagem" description="Classificação de risco realizada e registrada pelo profissional de enfermagem."
      action={<span className="clinical-badge"><Glyph name="shield-check" size={16} /> Acesso restrito</span>}>
      <Card className="clinical-list">
        <ClinicalTable label="Fila de triagem" columns={['Nome do paciente', 'Horário de chegada', 'Etapa', 'Ação']} size="large"
          rows={atendimentos.map(item => ({ id: item.id, cells: [
            item.nomePaciente, item.horaChegada, item.etapa,
            <ClinicalRecordLink path={nursingPaths.form} id={item.id}>Abrir ficha de triagem</ClinicalRecordLink>,
          ] }))}
          emptyTitle="Nenhum paciente na fila de triagem" description="Os pacientes encaminhados à enfermagem serão exibidos aqui." />
      </Card>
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

export function TriageForm({ atendimento, readOnly = false, classificacoes = [] }) {
  const { atendimentoId } = useParams();
  const back = readOnly ? nursingPaths.history : nursingPaths.queue;
  const backLabel = readOnly ? 'Voltar aos registros de triagem' : 'Retornar à fila de triagem';

  if (atendimentoId !== undefined &&
    (!atendimentoId.trim() || atendimento?.id == null || String(atendimento.id) !== atendimentoId || (readOnly && !atendimento.triagem))) {
    return <ClinicalRecordUnavailable title="Ficha de Triagem" back={back} backLabel={backLabel} selected={Boolean(atendimentoId.trim())} />;
  }

  const record = atendimentoId ? atendimento : undefined;
  const { paciente, triagem, dataChegada, horaChegada } = record ?? {};
  const professional = triagem?.profissional;
  const field = (name, label, props) => <ClinicalField key={name} name={name} label={label} value={triagem?.[name]} readOnly={readOnly} {...props} />;
  const backLink = <Button to={back} icon="arrow-left" variant={readOnly ? 'outline' : 'primary'}>{backLabel}</Button>;
  const Form = record && !readOnly ? 'form' : 'div';
  const destinationLabel = triageDestinations.find(option => option.value === triagem?.destino)?.label;

  return <>
    <ClinicalHeading title="Ficha de Triagem" role="Enfermeiro(a) responsável" professional={professional}
      description={readOnly ? `Atendimento ${atendimentoId} • Somente leitura` : `Enfermeiro(a) responsável • ${professional || '—'}`} />
    <Card className="clinical-patient" title={`Paciente: ${paciente?.nomeCompleto || '—'}`}
      description={record ? `Atendimento ${atendimentoId}` : 'Paciente não selecionado'} action={backLink} />
    <Form className="clinical-form clinical-form--triage" onSubmit={Form === 'form' ? event => event.preventDefault() : undefined}>
      <fieldset className="clinical-fields" disabled={!record || readOnly} aria-label="Dados da triagem">
        <SectionBlock number="1" title="Identificação do paciente" subtitle="Dados existentes no cadastro.">
          <ClinicalSummary fields={[
            ['Nome completo', paciente?.nomeCompleto], ['Prontuário', paciente?.prontuario],
            ['Data de nascimento / idade', paciente?.nascimentoIdade], ['Identificador', paciente?.identificador],
            ['Data de chegada', dataChegada], ['Horário de chegada', horaChegada],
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
            options: classificacoes, disabled: !classificacoes.length, placeholder: 'Selecionar classificação conforme protocolo configurado',
            ...(readOnly ? { value: triagem?.classificacaoRisco } : {}),
          })}
          {field('observacoesClassificacao', 'Observações complementares', { multi: true, placeholder: 'Justificar a decisão profissional com base nos achados clínicos e no protocolo.' })}
        </SectionBlock>
        <SectionBlock number="5" title="Direcionamento interno" subtitle="Definição do fluxo de atendimento após a triagem.">
          {field('destino', 'Destino', { options: triageDestinations, placeholder: 'Selecionar destino interno', ...(readOnly ? { value: destinationLabel } : {}) })}
          <h3 className="clinical-subhead">Comportamento previsto do fluxo</h3>
          <ul className="clinical-flow-note">
            <li><strong>Sala de espera</strong> disponibiliza o paciente na fila médica para atendimento sequencial.</li>
            <li><strong>Emergência / sala de choque</strong> sinaliza atendimento imediato, independentemente da classificação de risco.</li>
          </ul>
        </SectionBlock>
        <SectionBlock number="6" title="Responsável e finalização" subtitle="Registro profissional e estado da ficha.">
          <ClinicalSummary fields={[
            ['Profissional responsável', professional], ['Data/hora do registro', triagem?.dataHoraRegistro],
            ['Data/hora da finalização', triagem?.dataHoraFinalizacao ?? (readOnly ? undefined : 'Não finalizada')],
          ]} />
          {!readOnly && <div className="clinical-action-row">
            <Button variant="outline" disabled>Salvar rascunho</Button>
            <Button disabled>Finalizar triagem</Button>
            <p><strong>Após finalizar</strong><br />O registro ficará disponível no histórico de atendimento do paciente.</p>
          </div>}
        </SectionBlock>
      </fieldset>
    </Form>
  </>;
}

export function TriageHistory({ registros = [], total, profissionais = [], profissional, onFilter }) {
  return <>
    <ClinicalHeading title="Registros de Triagem" description="Consulte as avaliações realizadas pela equipe de enfermagem."
      role="Enfermeiro(a)" professional={profissional} />
    <Card title="Filtros de busca" description="Localize registros anteriores por paciente, período, profissional ou identificador.">
      <ClinicalFilters onFilter={onFilter} submitLabel="Filtrar" summary={`Registros encontrados: ${total ?? '—'}`}>
        <FormGrid columns={4}>
          <Field name="busca" type="search" label="Nome do paciente ou identificador" placeholder="Buscar paciente ou identificador" />
          <Field name="dataInicial" type="date" label="Data inicial" />
          <Field name="dataFinal" type="date" label="Data final" />
          <Field name="profissionalId" label="Profissional responsável" options={profissionais} placeholder="Todos os profissionais" disabled={!profissionais.length} />
        </FormGrid>
      </ClinicalFilters>
    </Card>
    <Card className="clinical-list">
      <ClinicalTable label="Registros de triagem" columns={['Paciente', 'Data da triagem', 'Horário', 'Profissional responsável', 'Direcionamento interno', 'Ação']} size="history"
        rows={registros.map(item => ({ id: item.atendimentoId, cells: [
          item.nomePaciente, item.dataTriagem, item.horaTriagem, item.profissional,
          triageDestinations.find(option => option.value === item.destino)?.label,
          <ClinicalRecordLink path={nursingPaths.record} id={item.atendimentoId}>Ver registro</ClinicalRecordLink>,
        ] }))}
        emptyTitle="Nenhum registro encontrado" description="Os registros de triagem serão exibidos aqui." />
    </Card>
    <p className="clinical-muted">{registros.length ? `${registros.length} registro(s) nesta página` : 'Nenhum registro'}</p>
  </>;
}
