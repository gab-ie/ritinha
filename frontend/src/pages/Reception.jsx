import { useState } from 'react';
import { Button, Card, DataTable, Empty, Filters, PageHead, Shortcut, Stats } from '../components/UI';
import { CancelAttendanceDialog } from '../components/ReceptionDialogs';
import { receptionPaths } from '../config/navigation';
import '../styles/reception.css';

const indicators = [
  { title: 'Chegadas hoje', note: 'pacientes registrados', icon: 'users' },
  { title: 'Aguardando triagem', note: 'em fila de espera', icon: 'clock', tone: 'lilac' },
  { title: 'Atendimentos concluídos', note: 'finalizados hoje', icon: 'circle-check' },
];

export function ReceptionOverview() {
  return <>
    <PageHead kicker={false} title="Visão Geral" description="Bom dia! Confira o movimento da unidade hoje." />
    <Stats items={indicators} />
    <Card className="reception-panel" title="Movimentação do dia" description="Resumo das etapas acompanhadas.">
      <ul className="reception-stages">
        {['Triagem', 'Atendimento médico', 'Concluído'].map(stage => (
          <li key={stage}><span>{stage}</span><span>—</span></li>
        ))}
      </ul>
    </Card>
    <Card className="reception-panel" title="Acesso rápido" description="Atalhos para ações frequentes da recepção.">
      <div className="shortcut-grid">
        <Shortcut compact title="Novo cadastro" text="Registrar paciente" icon="plus" to={receptionPaths.newPatient} />
        <Shortcut compact title="Consultar pacientes" text="Consultar cadastros e histórico" icon="search" to={receptionPaths.patients} />
        <Shortcut compact title="Acompanhar atendimentos" text="Monitorar chegadas e etapas" icon="activity" to={receptionPaths.attendances} />
      </div>
    </Card>
    <Card title="Últimas atualizações" description="Atividades administrativas recentes.">
      <Empty icon={null} title="Nenhuma atualização registrada" description="As atividades administrativas recentes serão exibidas aqui." />
    </Card>
  </>;
}

export function ReceptionQueue({ atendimentos = [], onSearch, onCancelAttendance }) {
  const [selectedId, setSelectedId] = useState(null);
  const selected = selectedId === null ? undefined : atendimentos.find(item => item.id === selectedId && item.podeCancelar);

  return <>
    <PageHead kicker={false} title="Atendimentos" action={<Button to={receptionPaths.patients} icon="plus">Registrar chegada</Button>} />
    <Filters search="Buscar por nome ou CPF..." fields={[]} searchProps={{
      name: 'busca', type: 'search', 'aria-label': 'Buscar por nome ou CPF',
      onChange: event => onSearch?.(event.target.value),
    }} />
    <Card className="reception-list reception-list--attendances">
      <DataTable scrollLabel="Lista de atendimentos" columns={['PACIENTE', 'CPF', 'CHEGADA', 'CADASTRO', 'SITUAÇÃO DO ATENDIMENTO', 'AÇÃO']}
        empty={!atendimentos.length && <Empty icon={null} title="Nenhum atendimento registrado" description="Os atendimentos da recepção serão exibidos aqui." />}>
        {atendimentos.length > 0 && atendimentos.map(item => (
          <tr key={item.id}>
            <td>{item.nomePaciente}</td>
            <td>{item.cpf || '—'}</td>
            <td>{item.chegada || '—'}</td>
            <td>{item.situacaoCadastro || '—'}</td>
            <td>{item.situacao || '—'}</td>
            <td>{item.id && item.podeCancelar && (
              <Button variant="outline" onClick={() => setSelectedId(item.id)}>Cancelar atendimento</Button>
            )}</td>
          </tr>
        ))}
      </DataTable>
    </Card>
    {selected && <CancelAttendanceDialog
      key={selected.id} atendimento={selected} onDismiss={() => setSelectedId(null)} onConfirm={onCancelAttendance}
    />}
  </>;
}
