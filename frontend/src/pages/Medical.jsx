import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Button, Card, Field, FormGrid, Glyph, Shortcut } from '../components/UI';
import { ClinicalFilters, ClinicalHeading, ClinicalRecordLink, ClinicalSection, ClinicalStats, ClinicalSummary, ClinicalTable } from '../components/ClinicalUI';
import { medicalPaths, triageDestinations } from '../config/navigation';
import { displayCalendarInput } from '../config/dates';

const overviewStats = [
  ['aguardando', 'Pacientes aguardando consulta', 'users', 'green', 'Fila médica'],
  ['emConsulta', 'Atendimentos em andamento', 'activity', 'lilac', 'Consultas em curso'],
  ['concluidos', 'Consultas concluídas hoje', 'file-text', 'green', 'Consultas finalizadas'],
  ['emergencia', 'Pacientes direcionados à emergência', 'triangle-alert', 'emergency', 'Fluxo separado da fila médica'],
];
const queueStats = [
  ['aguardando', 'Aguardando atendimento', 'users'],
  ['emConsulta', 'Em consulta', 'activity', 'lilac'],
  ['concluidos', 'Atendimentos concluídos', 'file-text', 'green', 'Hoje'],
];
const movementStats = [
  ['aguardando', 'Aguardando'], ['emConsulta', 'Em atendimento'], ['concluidos', 'Consulta finalizada'],
];
const statuses = [
  { value: 'aguardando', label: 'Aguardando atendimento' },
  { value: 'em_consulta', label: 'Em consulta' },
  { value: 'concluido', label: 'Atendimento concluído' },
];

export function MedicalOverview({ indicadores, atendimentosRecentes = [], profissional }) {
  return <>
    <ClinicalHeading title="Visão Geral" role="Médico(a)" professional={profissional} />
    <ClinicalSection title="Bem-vindo(a)! Confira a movimentação dos atendimentos hoje."
      description="Acompanhe suas consultas e acesse as principais atividades da unidade.">
      <ClinicalStats items={overviewStats} values={indicadores} />
    </ClinicalSection>
    <ClinicalSection title="Movimentação dos atendimentos" description="Resumo de hoje • consultas da fila médica">
      <div className="clinical-movement">
        <Card>
          <div className="clinical-movement-track" aria-hidden="true" />
          <ClinicalStats items={movementStats} values={indicadores} compact />
          <p className="clinical-muted">Encaminhamentos à emergência têm contagem própria.</p>
        </Card>
        <Card className="clinical-risk" title={<><Glyph name="file-text" /> Classificação de risco</>}>
          <p>Consulte a classificação registrada pela enfermagem na fila de atendimento, conforme o protocolo da unidade.</p>
          <p>Acesso clínico conforme suas permissões.</p>
        </Card>
      </div>
    </ClinicalSection>
    <ClinicalSection title="Acesso rápido" description="Atalhos para suas principais atividades.">
      <div className="shortcut-grid">
        <Shortcut title="Acessar fila de atendimento" icon="users" to={medicalPaths.queue} cta="Abrir fila" ctaVariant="primary" />
        <Shortcut title="Consultar histórico de atendimentos" icon="file-text" to={medicalPaths.history} cta="Consultar" ctaVariant="outline" />
        <Shortcut title="Visualizar pacientes aguardando consulta" icon="users" to={`${medicalPaths.queue}?situacao=aguardando`} cta="Ver aguardando" ctaVariant="primary" />
      </div>
    </ClinicalSection>
    <ClinicalSection title="Últimos atendimentos" description="Identificação, horário e situação • sem diagnósticos ou detalhes clínicos.">
      <Card className="clinical-list"><ClinicalTable label="Últimos atendimentos"
        columns={['Paciente', 'Horário', 'Situação do atendimento']}
        rows={atendimentosRecentes.map(item => ({ id: item.id, cells: [item.nomePaciente, item.horaAtendimento, item.situacao] }))}
        emptyTitle="Nenhum atendimento registrado" description="Os atendimentos recentes serão exibidos aqui." /></Card>
    </ClinicalSection>
  </>;
}

export function TriageSummary({ triagem, selected = true, queue = false }) {
  const destination = triageDestinations.find(option => option.value === triagem?.destino)?.label;
  const measurements = [
    ['PA', 'pressaoArterial', 'mmHg'], ['FC', 'frequenciaCardiaca', 'bpm'], ['FR', 'frequenciaRespiratoria', 'irpm'],
    ['SpO₂', 'saturacaoO2', '%'], ['T', 'temperaturaC', '°C'],
  ];
  return <Card title={queue ? 'Registro da enfermagem' : 'Resumo da triagem'} className={queue ? '' : 'clinical-triage-summary'}
    description={!selected ? 'Nenhum paciente selecionado' : !triagem ? 'Nenhuma triagem registrada' : triagem.profissional}
    action={<span className="clinical-badge">Somente leitura</span>}>
    <div className="clinical-triage-columns">
      <ClinicalSummary fields={[
        ['Queixa principal', triagem?.queixaPrincipal],
        ...(queue ? [['Avaliação de enfermagem', triagem?.observacoesProfissional]] : []),
      ]} />
      <ClinicalSummary fields={[[queue ? 'Sinais vitais aferidos' : 'Sinais vitais registrados',
        measurements.map(([label, key, unit]) => `${label} ${triagem?.[key] ?? '—'} ${unit}`).join(' • ')]]} />
      <ClinicalSummary fields={[
        ['Classificação de risco', triagem?.classificacaoRisco],
        [queue ? 'Direcionamento' : 'Direcionamento interno',
          triagem?.destino === 'emergencia' ? <span className="clinical-badge clinical-badge--emergency">{destination}</span> : destination],
      ]} />
    </div>
  </Card>;
}

export function MedicalQueue({ atendimentos = [], indicadores, profissional, classificacoes = [], total, pagina, totalPaginas, onFilter }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedId, setSelectedId] = useState(null);
  const requestedStatus = searchParams.get('situacao');
  const status = statuses.some(item => item.value === requestedStatus) ? requestedStatus : '';
  const queue = atendimentos.filter(item => item.destino !== 'emergencia' && item.triagem?.destino !== 'emergencia');
  const visible = status ? queue.filter(item => item.situacaoCodigo === status) : queue;
  const selected = selectedId === null ? undefined : visible.find(item => item.id === selectedId);

  function updateFilters(event) {
    const filters = Object.fromEntries(new FormData(event.currentTarget.form));
    if (filters.situacao !== status) {
      setSearchParams(filters.situacao ? { situacao: filters.situacao } : {}, { replace: true });
    }
    onFilter?.(filters);
  }

  return <>
    <ClinicalHeading title="Fila de Atendimento" description="Acompanhamento dos pacientes encaminhados para consulta médica."
      role="Médico(a)" professional={profissional} />
    <ClinicalStats items={queueStats} values={indicadores} />
    <Card className="clinical-list clinical-list--with-filters" title="Pacientes" action={<span className="clinical-muted">Registros: {total ?? '—'}</span>}>
      <form className="clinical-filters clinical-list-filters" onSubmit={event => event.preventDefault()}>
        <FormGrid>
          <Field name="busca" type="search" label="Buscar paciente" placeholder="Nome ou identificação do paciente" onChange={updateFilters} />
          <Field name="classificacaoRiscoId" label="Classificação de risco" placeholder="Todas as classificações" options={classificacoes} disabled={!classificacoes.length} onChange={updateFilters} />
          <Field name="situacao" label="Status do atendimento" placeholder="Todos os status" options={statuses} value={status} onChange={updateFilters} />
        </FormGrid>
      </form>
      <ClinicalTable label="Fila de atendimento" size="large"
        columns={['Paciente', 'Horário de chegada', 'Classificação de risco', 'Direcionamento', 'Status do atendimento', 'Ação']}
        rows={visible.map(item => ({ id: item.id, cells: [
          item.nomePaciente, item.horaChegada, item.classificacaoRisco ?? item.triagem?.classificacaoRisco,
          triageDestinations.find(option => option.value === (item.destino ?? item.triagem?.destino))?.label,
          item.situacao,
          item.id != null && String(item.id).trim() && <div className="clinical-row-actions">
            <Button variant="outline" aria-pressed={selected?.id === item.id} onClick={() => setSelectedId(item.id)}>Ver triagem</Button>
            <ClinicalRecordLink path={medicalPaths.form} id={item.id}>Abrir atendimento</ClinicalRecordLink>
          </div>,
        ] }))}
        emptyTitle="Nenhum paciente na fila de atendimento" description="Os pacientes encaminhados para consulta serão exibidos aqui." />
      <div className="clinical-list-footer"><span>{visible.length ? `${visible.length} paciente(s) nesta página` : 'Nenhum paciente na fila'}</span>
        <span>Página {pagina ?? '—'} de {totalPaginas ?? '—'}</span></div>
    </Card>
    <TriageSummary triagem={selected?.triagem} selected={Boolean(selected)} queue />
  </>;
}

export function MedicalHistory({ registros = [], profissionais = [], situacoes = [], pagina, totalPaginas, onFilter, onPage }) {
  return <>
    <ClinicalHeading title="Histórico de Atendimentos" description="Consulta de registros médicos anteriores." />
    <Card>
      <ClinicalFilters onFilter={onFilter} submitLabel="Aplicar filtros" resetFirst>
        <div className="clinical-history-filters">
          <Field name="busca" type="search" label="Paciente ou prontuário" placeholder="Buscar por nome ou número do prontuário" />
          <Field name="dataInicial" type="date" label="Data inicial" />
          <Field name="dataFinal" type="date" label="Data final" />
        </div>
        <FormGrid columns={2}>
          <Field name="profissionalId" label="Profissional responsável" placeholder="Selecionar profissional" options={profissionais} disabled={!profissionais.length} />
          <Field name="situacao" label="Situação do registro" placeholder="Selecionar situação" options={situacoes} disabled={!situacoes.length} />
        </FormGrid>
        <label className="check-field"><input type="checkbox" name="somenteMeusAtendimentos" value="true" /> Somente meus atendimentos</label>
      </ClinicalFilters>
    </Card>
    <Card className="clinical-list" title="Atendimentos" action={<span className="clinical-muted">Mais recentes primeiro</span>}>
      <ClinicalTable label="Histórico de atendimentos médicos" size="history" icon="file-text"
        columns={['Data e hora ↓', 'Paciente', 'Prontuário', 'Profissional responsável', 'Situação', 'Ações']}
        rows={registros.map(item => ({ id: item.atendimentoId, cells: [
          displayCalendarInput(item.dataHora) || null, item.nomePaciente, item.prontuario, item.profissional, item.situacao,
          <ClinicalRecordLink path={medicalPaths.record} id={item.atendimentoId}>Ver atendimento</ClinicalRecordLink>,
        ] }))}
        emptyTitle="Nenhum atendimento encontrado" description="Os atendimentos registrados serão exibidos aqui." />
      <div className="clinical-list-footer">
        <span>{registros.length ? `${registros.length} registro(s) nesta página` : 'Nenhum registro'}</span>
        <div className="clinical-row-actions">
          <span>Página {pagina ?? '—'} de {totalPaginas ?? '—'}</span>
          <Button variant="outline" icon="arrow-left" aria-label="Página anterior" disabled={!onPage || !(pagina > 1)} onClick={() => onPage(pagina - 1)} />
          <Button variant="outline" icon="arrow-right" aria-label="Próxima página" disabled={!onPage || !(pagina < totalPaginas)} onClick={() => onPage(pagina + 1)} />
        </div>
      </div>
    </Card>
  </>;
}
