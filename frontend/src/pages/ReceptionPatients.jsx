import { useState } from 'react';
import { generatePath, useParams } from 'react-router';
import { Button, Card, DataTable, Empty, Field, Filters, FormActions, FormGrid, PageHead } from '../components/UI';
import { ConfirmArrivalDialog, ReceptionSummary } from '../components/ReceptionDialogs';
import { receptionPaths } from '../config/navigation';

const states = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');
const sexOptions = [
  { value: 'feminino', label: 'Feminino' },
  { value: 'masculino', label: 'Masculino' },
  { value: 'nao_informado', label: 'Não informado' },
];
const maritalStatusOptions = [
  { value: 'solteiro', label: 'Solteiro(a)' },
  { value: 'casado', label: 'Casado(a)' },
  { value: 'divorciado', label: 'Divorciado(a)' },
  { value: 'viuvo', label: 'Viúvo(a)' },
  { value: 'nao_informado', label: 'Não informado' },
];

function birthDate(date) {
  return date?.split('-').reverse().join('/');
}

export function PatientList({ pacientes = [], onSearch }) {
  return <>
    <PageHead kicker={false} title="Pacientes cadastrados" action={<Button to={receptionPaths.newPatient} icon="plus">Novo cadastro</Button>} />
    <Filters search="Buscar por nome, CPF, CNS ou prontuário..." fields={[]} searchProps={{
      name: 'busca', type: 'search', 'aria-label': 'Buscar por nome, CPF, CNS ou prontuário',
      onChange: event => onSearch?.(event.target.value),
    }} />
    <Card className="reception-list">
      <DataTable scrollLabel="Lista de pacientes" columns={['PACIENTE', 'CPF / CNS', 'NASCIMENTO', 'PRONTUÁRIO', 'ÚLTIMO ATENDIMENTO', 'AÇÕES']}
        empty={!pacientes.length && <Empty icon={null} title="Nenhum paciente encontrado" description="Os cadastros realizados serão exibidos aqui." />}>
        {pacientes.length > 0 && pacientes.map(patient => (
          <tr key={patient.id}>
            <td>{patient.nomeCompleto}</td>
            <td>{patient.cpf || patient.cns || '—'}</td>
            <td>{birthDate(patient.dataNascimento) || '—'}</td>
            <td>{patient.prontuario || '—'}</td>
            <td>{patient.ultimoAtendimento || '—'}</td>
            <td>{patient.id && <Button variant="outline" to={generatePath(receptionPaths.patient, { pacienteId: patient.id })}>Ver detalhes</Button>}</td>
          </tr>
        ))}
      </DataTable>
    </Card>
  </>;
}

function BackToPatients() {
  return <Button to={receptionPaths.patients} variant="outline">Voltar à listagem</Button>;
}

function PatientUnavailable({ title }) {
  return <>
    <PageHead kicker={false} title={title} action={<BackToPatients />} />
    <Card><Empty icon={null} title="Paciente não encontrado" description="Volte à listagem para selecionar um paciente." /></Card>
  </>;
}

export function PatientDetails({ paciente, historico = [], onConfirmArrival }) {
  const { pacienteId } = useParams();
  const [arrivalOpen, setArrivalOpen] = useState(false);

  if (!pacienteId || !paciente?.id || String(paciente.id) !== pacienteId) {
    return <PatientUnavailable title="Detalhes do paciente" />;
  }

  const nascimento = birthDate(paciente.dataNascimento);
  const canReviewArrival = paciente.nomeCompleto?.trim() && nascimento &&
    (paciente.semCpf ? paciente.justificativaSemCpf?.trim() : paciente.cpf?.trim());

  return <>
    <PageHead kicker={false} title="Detalhes do paciente" action={<BackToPatients />} />
    <Card title="Dados cadastrais">
      <ReceptionSummary fields={[
        ['Nome completo', paciente.nomeCompleto],
        ['Prontuário', paciente.prontuario],
        ['CPF', paciente.cpf],
        ['Data de nascimento', nascimento],
        ['Nome social', paciente.nomeSocial],
        ['Telefone', paciente.telefone],
        ['E-mail', paciente.email],
        ['Cidade / UF', [paciente.cidade, paciente.uf].filter(Boolean).join(' / ')],
        ['CNS', paciente.cns],
        ['DNV (se aplicável)', paciente.dnv],
        ['Situação da identificação', paciente.situacaoIdentificacao],
        ['Justificativa sem CPF', paciente.justificativaSemCpf],
      ]} />
      <p className="reception-copy">Confira a identidade com os identificadores disponíveis antes de registrar a chegada.</p>
      <div className="reception-actions">
        <Button variant="outline" to={generatePath(receptionPaths.editPatient, { pacienteId })}>Editar cadastro</Button>
        <Button onClick={() => setArrivalOpen(true)} disabled={!canReviewArrival}>Registrar chegada</Button>
      </div>
    </Card>
    <Card className="reception-history" title="Histórico de atendimentos" description="Consulte datas, horários e situações dos atendimentos anteriores.">
      <DataTable scrollLabel="Histórico administrativo de atendimentos" columns={['Atendimento', 'Data / hora de chegada', 'Situação', 'Encerramento']}
        empty={!historico.length && <Empty icon={null} title="Nenhum atendimento registrado" description="Os registros administrativos serão exibidos aqui." />}>
        {historico.length > 0 && historico.map(item => (
          <tr key={item.id}>
            <td>{item.numero || item.id}</td>
            <td>{item.chegada || '—'}</td>
            <td>{item.situacao || '—'}</td>
            <td>{item.encerramento || '—'}</td>
          </tr>
        ))}
      </DataTable>
    </Card>
    {arrivalOpen && canReviewArrival && <ConfirmArrivalDialog key={pacienteId} paciente={paciente}
      nascimento={nascimento} onDismiss={() => setArrivalOpen(false)} onConfirm={onConfirmArrival} />}
  </>;
}

export function PatientRegistration({ onSave }) {
  return <PatientForm onSave={onSave} />;
}

export function PatientEdit({ paciente, onSave }) {
  const { pacienteId } = useParams();
  if (!pacienteId || !paciente?.id || String(paciente.id) !== pacienteId) {
    return <PatientUnavailable title="Editar paciente" />;
  }

  return <PatientForm key={pacienteId} paciente={paciente} onSave={onSave && (dados => onSave({ pacienteId, dados }))} />;
}

function PatientForm({ paciente, onSave }) {
  const [withoutCpf, setWithoutCpf] = useState(Boolean(paciente?.semCpf));
  const title = paciente ? 'Editar paciente' : 'Cadastro de Paciente';
  const description = paciente
    ? 'Atualize as informações cadastrais do paciente.'
    : 'Preencha os dados para registrar um novo paciente no sistema.';
  const back = paciente
    ? generatePath(receptionPaths.patient, { pacienteId: paciente.id })
    : receptionPaths.patients;

  function submit(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    onSave?.({ ...fields, semCpf: withoutCpf });
  }

  return <>
    <PageHead kicker={false} title={title} description={description} />
    <form className="reception-form" onSubmit={submit}>
      <Card className="reception-form-card">
        <section className="reception-form-section" aria-label="Dados pessoais">
          <h2>Dados pessoais</h2>
          <p>Informações básicas do paciente para identificação e registro.</p>
          <FormGrid>
            <Field name="nomeCompleto" label="Nome completo" required defaultValue={paciente?.nomeCompleto} />
            <Field name="cpf" label="CPF" required={!withoutCpf} disabled={withoutCpf} inputMode="numeric"
              placeholder="000.000.000-00" defaultValue={paciente?.cpf} />
            <Field name="dataNascimento" label="Data de nascimento" type="date" required defaultValue={paciente?.dataNascimento} />
            <Field name="nomeSocial" label="Nome social" hint="opcional" placeholder="Informe o nome social, se aplicável" defaultValue={paciente?.nomeSocial} />
            <Field name="sexo" label="Sexo" options={sexOptions} placeholder="Selecionar sexo / não informado" defaultValue={paciente?.sexo} />
            <Field name="estadoCivil" label="Estado civil" hint="opcional" options={maritalStatusOptions}
              placeholder="Selecione o estado civil" defaultValue={paciente?.estadoCivil} />
          </FormGrid>
          <FormGrid columns={2}>
            <label className="reception-check">
              <input name="semCpf" type="checkbox" checked={withoutCpf} onChange={event => setWithoutCpf(event.target.checked)} />
              <span>Paciente sem CPF ou impossibilitado de informá-lo</span>
            </label>
            <Field name="justificativaSemCpf" label="Justificativa (obrigatória na ausência de CPF)" required={withoutCpf} disabled={!withoutCpf}
              pattern={'.*\\S.*'} placeholder={withoutCpf ? 'Descreva o motivo' : 'Disponível ao selecionar a ausência de CPF'}
              defaultValue={paciente?.justificativaSemCpf} />
            <Field name="cns" label="CNS (se disponível)" inputMode="numeric" placeholder="Informar CNS" defaultValue={paciente?.cns} />
            <Field name="dnv" label="DNV (quando aplicável)" inputMode="numeric" placeholder="Informar DNV" defaultValue={paciente?.dnv} />
          </FormGrid>
        </section>
        <section className="reception-form-section" aria-label="Informações de contato">
          <h2>Informações de contato</h2>
          <p>Dados para comunicação, localização e acompanhamento administrativo.</p>
          <div className="reception-contact-row">
            <Field name="telefone" label="Telefone" type="tel" defaultValue={paciente?.telefone} />
            <Field name="email" label="E-mail" hint="opcional" type="email" placeholder="Informe o e-mail" defaultValue={paciente?.email} />
          </div>
          <div className="reception-contact-row">
            <Field name="cep" label="CEP" inputMode="numeric" defaultValue={paciente?.cep} />
            <Field name="endereco" label="Endereço" defaultValue={paciente?.endereco} />
          </div>
          <div className="reception-address-row">
            <Field name="numero" label="Número" defaultValue={paciente?.numero} />
            <Field name="bairro" label="Bairro" defaultValue={paciente?.bairro} />
            <Field name="cidade" label="Cidade" defaultValue={paciente?.cidade} />
            <Field name="uf" label="UF" options={states} placeholder="Selecione" defaultValue={paciente?.uf} />
          </div>
        </section>
      </Card>
      <div className="reception-form-footer">
        <p>* Campos obrigatórios no cadastro regular. A ausência de CPF exige justificativa.</p>
        <FormActions back={back} backLabel="Cancelar" submitLabel={paciente ? 'Salvar alterações' : 'Salvar cadastro'}
          disabled={!onSave} withIcons={false} />
      </div>
    </form>
  </>;
}
