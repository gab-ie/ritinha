import { generatePath } from 'react-router';
import { Button, Card, DataTable, Empty, PageHead } from './UI';

export function AdminHeading({ title, description, form = false }) {
  return <PageHead title={title} description={description} kicker={false}
    action={!form && <div className="admin-professional">
      <span aria-hidden="true" className="admin-avatar" />
      <span><strong aria-hidden="true">—</strong><small>Administrador</small></span>
    </div>} />;
}

export function AdminTable({ label, columns, rows = [], title, description, icon = null }) {
  return <div className="admin-table">
    <DataTable scrollLabel={label} columns={columns} empty={!rows.length && <Empty title={title} description={description} icon={icon} />}>
      {rows.length > 0 && rows.map(({ id, cells }) => <tr key={id}>
        {cells.map((cell, index) => <td key={columns[index]}>{cell ?? '—'}</td>)}
      </tr>)}
    </DataTable>
  </div>;
}

export function AdminRecordLink({ path, param, id, children }) {
  if (id == null || !String(id).trim()) return null;
  return <Button variant="outline" to={generatePath(path, { [param]: encodeURIComponent(String(id)) })}>{children}</Button>;
}

export function AdminUnavailable({ title, recordName, back, backLabel = 'Voltar à listagem' }) {
  return <>
    <AdminHeading title={title} form />
    <Card>
      <Empty icon={null} title={`${recordName} não encontrado`} description="Volte à listagem para selecionar um registro." />
      <Button variant="outline" to={back}>{backLabel}</Button>
    </Card>
  </>;
}

export function AdminForm({ title, description, back, submitLabel = 'Salvar cadastro', preview, children }) {
  const Wrapper = preview ? 'div' : 'form';
  return <>
    <AdminHeading title={title} description={description} form />
    <Wrapper className="admin-form" onSubmit={preview ? undefined : event => event.preventDefault()}>
      <fieldset className="admin-form-fields" disabled={preview} aria-label={title}>{children}</fieldset>
      <div className="form-actions">
        <Button to={back} variant="outline">Voltar à listagem</Button>
        <Button type={preview ? 'button' : 'submit'} disabled>{submitLabel}</Button>
      </div>
    </Wrapper>
  </>;
}

export function AdminRules({ title, items, description }) {
  return <Card title={title} description={description}>
    <div className="admin-info-grid">
      {items.map(({ label, description }) => <div key={label}>
        <h3>{label}</h3><p>{description}</p>
      </div>)}
    </div>
  </Card>;
}
