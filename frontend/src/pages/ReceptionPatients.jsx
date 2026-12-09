import { useEffect, useRef, useState } from 'react';
import { generatePath, useLocation, useNavigate, useParams } from 'react-router';
import { useAuth } from '../auth/context';
import { Button, Card, DataTable, Empty, Field, FormActions, FormGrid, PageHead } from '../components/UI';
import { ConfirmArrivalDialog, ReceptionSummary } from '../components/ReceptionDialogs';
import { AttendanceList, AttendancePagination, AttendanceReadStatus } from '../components/ReceptionAttendanceList';
import { states } from '../config/administration';
import { receptionPaths } from '../config/navigation';
import { birthDateError, displayBirthDate, formatPatientField, parseBirthDate, patientPayload } from './patient-fields';
import { useAttendanceRead } from './useAttendanceRead';

const sexOptions = [
  { value: 'feminino', label: 'Feminino' },
  { value: 'masculino', label: 'Masculino' },
  { value: 'indeterminado', label: 'Indeterminado' },
];
const reasons = [
  { value: 'nao_possui', label: 'Não possui CPF' },
  { value: 'nao_apresentado', label: 'CPF não apresentado' },
  { value: 'impossibilitado_informar', label: 'Impossibilitado de informar o CPF' },
];

function formatOnBlur(event) {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  const formatted = formatPatientField(input.name, input.value);
  if (formatted !== input.value) input.value = formatted;
}

function BirthDateField({ required, date }) {
  return <Field name="birthDate" label="Data de nascimento" hint="DD/MM/AAAA" inputMode="numeric"
    required={required} defaultValue={displayBirthDate(date)} />;
}

function patientPath(id, editing = false) {
  return generatePath(editing ? receptionPaths.editPatient : receptionPaths.patient, { pacienteId: id });
}

function patientError(error, saving = false) {
  if (error.status === 401) return 'Sua sessão foi encerrada. Entre novamente.';
  if (error.status === 403) return 'Seu perfil não tem autorização para esta operação ou a sessão precisa ser validada.';
  if (error.code === 'CPF_IN_USE') return 'Este CPF já está em outro cadastro. Pesquise o paciente antes de prosseguir.';
  if (error.code === 'CNS_IN_USE') return 'Este CNS já está em outro cadastro. Pesquise o paciente antes de prosseguir.';
  if (error.status === 422 && error.code === 'INVALID_PATIENT_DATA') return error.message;
  if (error.status === 400) return 'Confira os campos informados e tente novamente.';
  if (error.code === 'PATIENT_NOT_FOUND') return 'Paciente não encontrado.';
  if (error.status === 404) return 'O endereço desta operação não está disponível.';
  return saving ? 'Não foi possível confirmar o salvamento. Confira a listagem antes de tentar novamente.'
    : 'Falha de comunicação ao consultar pacientes.';
}

function usePatientRead(path) {
  const { requestPatients } = useAuth();
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    requestPatients(path, { signal: abort.signal }).then(
      data => { if (!abort.signal.aborted) setResult({ path, attempt, data }); },
      error => { if (!abort.signal.aborted) setResult({ path, attempt, error }); },
    );
    return () => abort.abort();
  }, [attempt, path, requestPatients]);
  return { result: result?.path === path && result.attempt === attempt ? result : null,
    retry: () => setAttempt(value => value + 1) };
}

function ReadStatus({ result, retry }) {
  if (!result) return <p role="status">Carregando pacientes…</p>;
  return <>
    <p role="alert">{patientError(result.error)}</p>
    {result.error.code !== 'PATIENT_NOT_FOUND' && <Button variant="outline" data-session-control onClick={retry}>Tentar novamente</Button>}
  </>;
}

function PatientArrivalAction({ patient }) {
  const navigate = useNavigate();
  const { requestAttendances } = useAuth();
  const [confirming, setConfirming] = useState(false);

  async function registerArrival(patientId, signal) {
    const attendance = await requestAttendances('', { method: 'POST', body: { patientId }, signal });
    if (!signal.aborted) navigate(generatePath(receptionPaths.attendance, { atendimentoId: attendance.id }), {
      state: { arrivalRegistered: true },
    });
  }

  return <>
    <Button onClick={() => setConfirming(true)}>Registrar chegada</Button>
    {confirming && <ConfirmArrivalDialog patient={patient} birthDate={displayBirthDate(patient.birthDate)}
      onDismiss={() => setConfirming(false)} onConfirm={registerArrival} />}
  </>;
}

export function PatientList() {
  const [filters, setFilters] = useState({ q: '', birthDate: '', page: 1 });
  const [dateError, setDateError] = useState('');
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== ''));
  const { result, retry } = usePatientRead('?' + query);
  const data = result?.data;
  const lastPage = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;
  function search(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const input = fields.get('birthDate').trim();
    const birthDate = input ? parseBirthDate(input) : '';
    if (birthDate === null) return setDateError(birthDateError);
    setDateError('');
    setFilters({ q: fields.get('q').trim(), birthDate, page: 1 });
  }
  return <>
    <PageHead kicker={false} title="Pacientes cadastrados" action={<Button to={receptionPaths.newPatient} icon="plus">Novo cadastro</Button>} />
    <Card>
      <form className="filters" onSubmit={search} onBlur={formatOnBlur}>
        <FormGrid columns={2}>
          <Field name="q" type="search" maxLength={120} label="Nome, CPF, CNS ou prontuário" />
          <BirthDateField />
        </FormGrid>
        {dateError && <p className="login-message" role="alert">{dateError}</p>}
        <div className="filter-actions"><Button type="submit" variant="outline" icon="search">Pesquisar</Button></div>
      </form>
    </Card>
    <Card className="reception-list">
      {!data ? <ReadStatus result={result} retry={retry} /> : <>
        <DataTable scrollLabel="Lista de pacientes" columns={['PACIENTE', 'CPF / CNS', 'NASCIMENTO', 'PRONTUÁRIO', 'AÇÕES']}
          empty={!data.items.length && <Empty icon={null} title="Nenhum paciente encontrado"
            description="Confira os filtros ou abra um novo cadastro." />}>
          {data.items.length > 0 && data.items.map(patient => (
            <tr key={patient.id}>
              <td>{patient.socialName || patient.fullName}{patient.socialName && <><br />{patient.fullName}</>}</td>
              <td>{patient.cpfLastFour && <>CPF •••• {patient.cpfLastFour}</>}
                {patient.cpfLastFour && patient.cnsLastFour && <br />}
                {patient.cnsLastFour && <>CNS •••• {patient.cnsLastFour}</>}
                {!patient.cpfLastFour && !patient.cnsLastFour && '—'}</td>
              <td>{displayBirthDate(patient.birthDate)}</td>
              <td>{patient.recordNumber}</td>
              <td><div className="reception-actions">
                <Button variant="outline" to={patientPath(patient.id)}>Ver detalhes</Button>
                <PatientArrivalAction patient={patient} />
              </div></td>
            </tr>
          ))}
        </DataTable>
        {(lastPage > 1 || data.page > 1) && <nav className="form-actions" aria-label="Paginação de pacientes">
          <Button variant="outline" disabled={data.page === 1}
            onClick={() => setFilters({ ...filters, page: Math.min(lastPage, data.page - 1) })}>Anterior</Button>
          <span role="status">Página {data.page} de {lastPage}</span>
          <Button variant="outline" disabled={data.page >= lastPage}
            onClick={() => setFilters({ ...filters, page: data.page + 1 })}>Próxima</Button>
        </nav>}
      </>}
    </Card>
  </>;
}

function BackToPatients() {
  return <Button to={receptionPaths.patients} variant="outline">Voltar à listagem</Button>;
}

function PatientAttendanceHistory({ patientId }) {
  const [page, setPage] = useState(1);
  const query = new URLSearchParams({ patientId, page, limit: 10 });
  const { result, retry } = useAttendanceRead('?' + query);
  const history = result?.data;

  return <Card className="reception-history" title="Histórico de atendimentos" description="Registros administrativos deste paciente."
    action={<Button variant="outline" data-session-control onClick={retry} disabled={!result}>Atualizar histórico</Button>}>
    {!history ? <AttendanceReadStatus result={result} retry={retry} /> : <>
      <AttendanceList items={history.items} label="Histórico administrativo" emptyTitle="Nenhum atendimento para este paciente" history />
      <AttendancePagination page={history.page} limit={history.limit} total={history.total} onPage={setPage}
        label="Paginação do histórico administrativo" />
    </>}
  </Card>;
}

function PatientRecord({ editing = false }) {
  const { pacienteId } = useParams();
  const { state } = useLocation();
  const { result, retry } = usePatientRead('/' + encodeURIComponent(pacienteId));
  const patient = result?.data;
  const title = editing ? 'Editar paciente' : 'Detalhes do paciente';
  if (!patient) return <>
    <PageHead kicker={false} title={title} action={<BackToPatients />} />
    <Card><ReadStatus result={result} retry={retry} /></Card>
  </>;
  if (editing) return <PatientForm patient={patient} key={patient.id} />;

  return <>
    <PageHead kicker={false} title={title} action={<BackToPatients />} />
    {state?.saved && <p className="helper-banner" role="status">{state.saved === 'created' ? 'Paciente cadastrado.' : 'Cadastro atualizado.'}</p>}
    <Card title="Dados cadastrais">
      <ReceptionSummary fields={[
        ['Nome social', patient.socialName], ['Nome completo', patient.fullName], ['Prontuário', patient.recordNumber],
        ['Data de nascimento', displayBirthDate(patient.birthDate)],
        ['CPF', formatPatientField('cpf', patient.cpf)], ['CNS', formatPatientField('cns', patient.cns)],
        ['DNV', formatPatientField('dnv', patient.dnv)], ['Filiação', patient.parentName],
        ['Sexo', sexOptions.find(option => option.value === patient.sex)?.label],
        ['Justificativa sem CPF', reasons.find(option => option.value === patient.documentAbsenceReason)?.label],
        ['Telefone', formatPatientField('phone', patient.phone)], ['E-mail', patient.email],
        ['CEP', formatPatientField('postalCode', patient.postalCode)],
        ['Logradouro / número', [patient.street, patient.addressNumber].filter(Boolean).join(', ')],
        ['Bairro', patient.district], ['Município / UF', [patient.city, patient.state].filter(Boolean).join(' / ')],
      ]} />
      <div className="reception-actions">
        <Button variant="outline" to={patientPath(patient.id, true)}>Editar cadastro</Button>
        <PatientArrivalAction key={patient.id} patient={patient} />
      </div>
    </Card>
    <PatientAttendanceHistory patientId={patient.id} key={patient.id} />
  </>;
}

export function PatientDetails() {
  return <PatientRecord />;
}

export function PatientRegistration() {
  return <PatientForm />;
}

export function PatientEdit() {
  return <PatientRecord editing />;
}

function PatientForm({ patient }) {
  const { requestPatients } = useAuth();
  const navigate = useNavigate();
  const [withoutCpf, setWithoutCpf] = useState(Boolean(patient && !patient.cpf));
  const [feedback, setFeedback] = useState({});
  const request = useRef(null);
  const edited = useRef(new Set());
  const title = patient ? 'Editar paciente' : 'Cadastro de Paciente';
  const back = patient ? patientPath(patient.id) : receptionPaths.patients;
  useEffect(() => () => request.current?.abort(), []);

  async function submit(event) {
    event.preventDefault();
    if (request.current) return;
    let body;
    try {
      body = patientPayload(new FormData(event.currentTarget), withoutCpf, patient ? edited.current : null, patient?.birthDate);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      return setFeedback({ error: error.message });
    }
    if (!Object.keys(body).length) return setFeedback({ message: 'Nenhum campo foi alterado.' });
    const abort = new AbortController();
    request.current = abort;
    setFeedback({ pending: true });
    try {
      const saved = await requestPatients(patient ? '/' + patient.id : '', {
        method: patient ? 'PATCH' : 'POST', body, signal: abort.signal,
      });
      if (!abort.signal.aborted) navigate(patientPath(saved.id), { replace: true, state: { saved: patient ? 'updated' : 'created' } });
    } catch (error) {
      if (!abort.signal.aborted) setFeedback({ error: patientError(error, true), duplicate: error.status === 409 });
    } finally {
      request.current = null;
    }
  }

  function guardPaste(event) {
    if (event.target instanceof HTMLInputElement && /[\p{Cc}\u2028\u2029]/u.test(event.clipboardData.getData('text/plain'))) {
      event.preventDefault();
      if (!request.current) setFeedback({ error: 'Cole apenas o valor do campo, em uma única linha e sem tabulações.' });
    }
  }

  return <>
    <PageHead kicker={false} title={title} description={patient ? 'Atualize as informações cadastrais.' : 'Confira se já existe um cadastro antes de incluir o paciente.'}
      action={patient ? undefined : <Button to={receptionPaths.patients} variant="outline" icon="search">Pesquisar cadastros</Button>} />
    <form className="reception-form" onSubmit={submit} onChange={event => edited.current.add(event.target.name)}
      onBlur={formatOnBlur} onPaste={guardPaste} aria-busy={Boolean(feedback.pending)}>
      {feedback.error && <p className="login-message" role="alert">{feedback.error}</p>}
      {feedback.message && <p className="helper-banner" role="status">{feedback.message}</p>}
      {feedback.duplicate && <BackToPatients />}
      <Card className="reception-form-card">
        <section className="reception-form-section" aria-label="Dados pessoais">
          <h2>Dados pessoais</h2>
          <FormGrid>
            <Field name="fullName" label="Nome completo" required defaultValue={patient?.fullName} />
            <Field name="cpf" label="CPF" required={!withoutCpf} disabled={withoutCpf} inputMode="numeric"
              placeholder="000.000.000-00" defaultValue={patient?.cpf} />
            <BirthDateField required date={patient?.birthDate} />
            <Field name="socialName" label="Nome social" defaultValue={patient?.socialName} />
            <Field name="sex" label="Sexo" options={sexOptions} placeholder="Não informado" defaultValue={patient?.sex} />
            <Field name="parentName" label="Filiação (um nome)" defaultValue={patient?.parentName} />
          </FormGrid>
          <FormGrid columns={2}>
            <label className="reception-check">
              <input type="checkbox" checked={withoutCpf} onChange={event => {
                edited.current.add('cpf').add('documentAbsenceReason');
                setWithoutCpf(event.target.checked);
              }} />
              <span>Paciente sem CPF disponível</span>
            </label>
            <Field name="documentAbsenceReason" label="Justificativa da ausência de CPF"
              required={withoutCpf} disabled={!withoutCpf} options={reasons} defaultValue={patient?.documentAbsenceReason} />
            <Field name="cns" label="CNS (se disponível)" inputMode="numeric" defaultValue={patient?.cns} />
            <Field name="dnv" label="DNV (quando aplicável)" inputMode="numeric" defaultValue={patient?.dnv} />
          </FormGrid>
        </section>
        <section className="reception-form-section" aria-label="Contato e endereço">
          <h2>Contato e endereço</h2>
          <p>Preencha somente as informações disponíveis e necessárias ao contato.</p>
          <div className="reception-contact-row">
            <Field name="phone" label="Telefone com DDD" type="tel" placeholder="(00) 0000-0000 ou (00) 00000-0000" defaultValue={patient?.phone} />
            <Field name="email" label="E-mail" type="email" defaultValue={patient?.email} />
          </div>
          <div className="reception-contact-row">
            <Field name="postalCode" label="CEP" inputMode="numeric" defaultValue={patient?.postalCode} />
            <Field name="street" label="Logradouro" defaultValue={patient?.street} />
          </div>
          <div className="reception-address-row">
            <Field name="addressNumber" label="Número" defaultValue={patient?.addressNumber} />
            <Field name="district" label="Bairro" defaultValue={patient?.district} />
            <Field name="city" label="Município" defaultValue={patient?.city} />
            <Field name="state" label="UF" options={states} defaultValue={patient?.state} />
          </div>
        </section>
      </Card>
      <div className="reception-form-footer">
        <p>* Campos obrigatórios no cadastro regular.</p>
        <FormActions back={back} backLabel="Cancelar" submitLabel={feedback.pending ? 'Salvando…' : patient ? 'Salvar alterações' : 'Salvar cadastro'}
          disabled={Boolean(feedback.pending)} withIcons={false} />
      </div>
    </form>
  </>;
}
