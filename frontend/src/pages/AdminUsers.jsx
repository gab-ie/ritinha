import { useEffect, useRef, useState } from 'react';
import { generatePath, useLocation, useNavigate, useParams } from 'react-router';
import { useAuth } from '../auth/context';
import { AdminForm, AdminHeading, AdminUnavailable } from '../components/AdminUI';
import { Button, Card, Field, FormGrid } from '../components/UI';
import { accountStatuses, optionLabel, profiles, states } from '../config/administration';
import { adminListPaths, adminRecordPaths } from '../config/navigation';
import { AdminList } from './Admin';

const operationalProfiles = profiles.filter(({ value }) => value !== 'admin');

function useUsersRead(path) {
  const { requestUsers } = useAuth();
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    requestUsers(path, { signal: abort.signal }).then(
      (data) => { if (!abort.signal.aborted) setResult({ path, attempt, data }); },
      (error) => { if (!abort.signal.aborted) setResult({ path, attempt, error }); },
    );
    return () => abort.abort();
  }, [attempt, path, requestUsers]);

  return {
    result: result?.path === path && result.attempt === attempt ? result : null,
    retry: () => setAttempt(value => value + 1),
  };
}

function userError(error, saving = false) {
  if (error.status === 403) return 'A operação foi recusada. Confira seu acesso e tente novamente.';
  if (error.code === 'USER_IDENTIFIER_IN_USE') return 'E-mail ou nome de usuário já cadastrado.';
  if (error.status === 409) return 'A situação da conta mudou ou não permite esta operação. Consulte a conta antes de tentar novamente.';
  if (error.status === 400 || error.status === 422) return 'Confira os dados informados e tente novamente.';
  if (error.status === 404) return 'Usuário não encontrado.';
  return saving ? 'Não foi possível confirmar o salvamento. Consulte a listagem antes de tentar novamente.'
    : 'Não foi possível consultar os usuários.';
}

function ReadStatus({ result, retry }) {
  if (!result) return <p role="status">Carregando usuários…</p>;
  return <>
    <p role="alert">{userError(result.error)}</p>
    <Button variant="outline" onClick={retry}>Tentar novamente</Button>
  </>;
}

export function UserList() {
  const [filters, setFilters] = useState({ q: '', role: '', status: '', page: 1 });
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== ''));
  const { result, retry } = useUsersRead('?' + query);
  const data = result?.data;
  const lastPage = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;

  function apply({ busca, perfil, situacao }) {
    setFilters({ q: busca.trim(), role: perfil, status: situacao, page: 1 });
  }

  return <AdminList kind="usuarios" registros={data?.items} onFilter={apply}
    notice={!data ? <ReadStatus result={result} retry={retry} /> : undefined}
    pagination={data && (lastPage > 1 || data.page > 1) && <nav className="form-actions" aria-label="Paginação de usuários">
      <Button variant="outline" disabled={data.page === 1}
        onClick={() => setFilters({ ...filters, page: Math.min(lastPage, data.page - 1) })}>Anterior</Button>
      <span role="status">Página {data.page} de {lastPage}</span>
      <Button variant="outline" disabled={data.page >= lastPage}
        onClick={() => setFilters({ ...filters, page: data.page + 1 })}>Próxima</Button>
    </nav>} />;
}

function AccessPanel({ user, pending, changeAccess }) {
  const [role, setRole] = useState(user.role);
  const [confirmation, setConfirmation] = useState(null);
  const disabled = user.status === 'disabled';

  const roleChange = {
    path: 'role', body: { role }, title: 'Alterar perfil para ' + optionLabel(profiles, role),
    warning: 'As sessões existentes desta conta serão encerradas.', success: 'Perfil atualizado.',
  };
  const statusChange = disabled ? {
    path: 'status', body: { action: 'reopen_activation' }, title: 'Reabrir ativação',
    warning: 'A senha antiga será removida e a conta aguardará uma nova ativação assistida.',
    success: 'Conta reaberta. Aguardando ativação.',
  } : {
    path: 'status', body: { action: 'disable' }, title: 'Desativar conta',
    warning: 'As sessões existentes serão encerradas e a conta perderá o acesso.', success: 'Conta desativada.',
  };

  async function confirm() {
    const saved = await changeAccess(confirmation);
    if (saved) setConfirmation(null);
  }

  return <Card title="Perfil e situação">
    <fieldset className="admin-form-fields" disabled={pending || Boolean(confirmation)}>
      <FormGrid columns={2}>
        <Field name="operationalRole" label="Novo perfil operacional" value={role} options={operationalProfiles}
          onChange={event => setRole(event.target.value)} />
        <div className="form-actions-right">
          <Button variant="outline" disabled={!role || role === user.role} onClick={() => setConfirmation(roleChange)}>
            Alterar perfil
          </Button>
          <Button variant="outline" onClick={() => setConfirmation(statusChange)}>{statusChange.title}</Button>
        </div>
      </FormGrid>
    </fieldset>
    {confirmation && <div className="helper-banner" role="group" aria-label="Confirmação da alteração de acesso">
      <p role="status"><strong>{confirmation.title}.</strong> {confirmation.warning}</p>
      <div className="form-actions-right">
        <Button variant="outline" disabled={pending} onClick={() => setConfirmation(null)}>Cancelar</Button>
        <Button disabled={pending} onClick={confirm}>Confirmar alteração</Button>
      </div>
    </div>}
  </Card>;
}

function UserEditor({ initialUser, created }) {
  const { requestUsers } = useAuth();
  const navigate = useNavigate();
  const [user, setUser] = useState(initialUser);
  const [status, setStatus] = useState(created ? { message: 'Usuário cadastrado. A conta aguarda ativação.' } : {});
  const request = useRef(null);
  const account = user?.professionalRegistration;
  const [savedAt, setSavedAt] = useState(initialUser?.updatedAt);

  useEffect(() => () => request.current?.abort(), []);

  async function save(event) {
    event.preventDefault();
    if (request.current) return;
    const data = new FormData(event.currentTarget);
    const professionalRegistration = {
      council: data.get('council').trim(), number: data.get('number').trim(), state: data.get('state'),
    };
    const registrationFields = Object.values(professionalRegistration);
    if (registrationFields.some(Boolean) && !registrationFields.every(Boolean)) {
      return setStatus({ error: 'Preencha conselho, número e UF ou deixe os três campos em branco.' });
    }
    const body = {
      fullName: data.get('fullName').trim(),
      professionalRegistration: registrationFields.some(Boolean) ? professionalRegistration : null,
    };
    if (!user) Object.assign(body, { email: data.get('email').trim(), username: data.get('username').trim() || null, role: data.get('role') });

    const abort = new AbortController();
    request.current = abort;
    setStatus({ pending: true });
    try {
      const saved = await requestUsers(user ? '/' + user.id : '', {
        method: user ? 'PATCH' : 'POST', body, signal: abort.signal,
      });
      if (abort.signal.aborted) return;
      if (!user) {
        navigate(generatePath(adminRecordPaths.editUser, { userId: saved.id }), { replace: true, state: { created: true } });
        return;
      }
      setUser(saved);
      setSavedAt(saved.updatedAt);
      setStatus({ message: 'Dados cadastrais salvos.' });
    } catch (error) {
      if (!abort.signal.aborted) setStatus({ error: userError(error, true) });
    } finally {
      request.current = null;
    }
  }

  async function changeAccess({ path, body, success }) {
    if (request.current) return false;
    const abort = new AbortController();
    request.current = abort;
    setStatus({ pending: true });
    try {
      const saved = await requestUsers('/' + user.id + '/' + path, { method: 'PATCH', body, signal: abort.signal });
      if (abort.signal.aborted) return false;
      setUser(saved);
      setStatus({ message: success });
      return true;
    } catch (error) {
      if (!abort.signal.aborted) setStatus({ error: userError(error, true) });
      return false;
    } finally {
      request.current = null;
    }
  }

  return <><AdminForm title={user ? 'Editar usuário' : 'Cadastrar usuário'} back={adminListPaths.usuarios}
    description={user ? 'Atualize o nome e o registro profissional.' : 'A nova conta permanecerá aguardando ativação.'}
    submitLabel={user ? 'Salvar alterações' : 'Salvar cadastro'} onSubmit={save} pending={status.pending}>
    {status.message && <p className="helper-banner" role="status">{status.message}</p>}
    {status.error && <p className="login-message" role="alert">{status.error}</p>}
    <Card title="Dados do usuário" key={savedAt}>
      <FormGrid columns={2}>
        <Field name="fullName" label="Nome completo" required maxLength={160} defaultValue={user?.fullName} />
        <Field name="email" label="E-mail institucional" type="email" required={!user} maxLength={254}
          readOnly={Boolean(user)} defaultValue={user?.email} />
        <Field name="username" label="Nome de usuário" maxLength={64} readOnly={Boolean(user)} defaultValue={user?.username ?? ''} />
        {user ? <>
          <Field name="role" label="Perfil de acesso" readOnly value={optionLabel(profiles, user.role)} />
          <Field name="status" label="Situação da conta" readOnly value={optionLabel(accountStatuses, user.status)} />
        </> : <Field name="role" label="Perfil de acesso" options={operationalProfiles} required />}
      </FormGrid>
    </Card>
    <Card title="Registro profissional" description="Preencha os três campos quando o registro for aplicável." key={'registration-' + savedAt}>
      <FormGrid columns={3}>
        <Field name="council" label="Conselho" maxLength={16} defaultValue={account?.council} />
        <Field name="number" label="Número do registro" maxLength={40} defaultValue={account?.number} />
        <Field name="state" label="UF do registro" options={states} defaultValue={account?.state} />
      </FormGrid>
    </Card>
  </AdminForm>
  {user && user.role !== 'admin' && <AccessPanel key={user.role + ':' + user.status}
    user={user} pending={status.pending} changeAccess={changeAccess} />}
  </>;
}

function EditUser() {
  const { userId } = useParams();
  const { state } = useLocation();
  const { result, retry } = useUsersRead('/' + encodeURIComponent(userId));
  if (result?.data) return <UserEditor key={userId} initialUser={result.data} created={state?.created} />;
  if (result?.error?.status === 404) return <AdminUnavailable title="Editar usuário" recordName="Usuário" back={adminListPaths.usuarios} />;
  return <>
    <AdminHeading title="Editar usuário" />
    <Card><ReadStatus result={result} retry={retry} /></Card>
  </>;
}

export function UserForm({ editing = false }) {
  return editing ? <EditUser /> : <UserEditor />;
}
