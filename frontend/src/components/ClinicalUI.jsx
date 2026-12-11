import { generatePath } from 'react-router';
import { displayCalendarInput, readFilterValues } from '../config/dates';
import { Button, Card, DataTable, Empty, Field, Glyph, PageHead, Stats } from './UI';

export function ClinicalHeading({ title, description, role, professional, action }) {
  return <PageHead kicker={false} title={title} description={description} action={action ?? (role && (
    <div className="clinical-professional">
      <span className="clinical-avatar" aria-hidden="true">{role === 'Médico(a)' ? <Glyph name="activity" /> : '—'}</span>
      <span><strong>{role}</strong><small>{professional || '—'}</small></span>
    </div>
  ))} />;
}

export function ClinicalSection({ title, description, action, children }) {
  return <section className="clinical-section">
    <div className="clinical-section-head">
      <div><h2>{title}</h2>{description && <p>{description}</p>}</div>
      {action}
    </div>
    {children}
  </section>;
}

export function ClinicalStats({ items, values, compact = false }) {
  return <div className={`clinical-stats${compact ? ' clinical-stats--compact' : ''}`}>
    <Stats items={items.map(([key, title, icon, tone, note]) => ({ title, icon, tone, note, value: values?.[key] }))} />
  </div>;
}

export function ClinicalTable({ label, columns, rows = [], emptyTitle, description, icon = null, size = 'normal' }) {
  return <div className={`clinical-table clinical-table--${size}`}>
    <DataTable scrollLabel={label} columns={columns} empty={!rows.length && (
      size === 'compact' ? <p className="clinical-table-note">{emptyTitle}</p> : (
        <Empty icon={icon} title={emptyTitle} description={description} />
      )
    )}>
      {rows.length > 0 && rows.map(({ id, cells }) => (
        <tr key={id}>{cells.map((cell, index) => <td key={columns[index]}>{cell ?? '—'}</td>)}</tr>
      ))}
    </DataTable>
  </div>;
}

export function ClinicalFilters({ children, onFilter, submitLabel, summary, resetFirst = false }) {
  const submit = <Button type="submit" disabled={!onFilter}>{submitLabel}</Button>;
  const reset = <Button type="reset" variant="outline">Limpar filtros</Button>;

  return <form className="clinical-filters" onSubmit={event => {
    event.preventDefault();
    const values = readFilterValues(event.currentTarget);
    if (values) onFilter?.(values);
  }} onReset={() => onFilter?.({})}>
    {children}
    {submitLabel && <div className="clinical-filter-actions">
      {resetFirst ? <>{reset}{submit}</> : <>{submit}{reset}</>}
      {summary && <span>{summary}</span>}
    </div>}
  </form>;
}

export function ClinicalSummary({ fields }) {
  return <dl className="clinical-summary">
    {fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}
  </dl>;
}

export function ClinicalField({ name, label, value, readOnly, ...props }) {
  if (readOnly) return <div className={`clinical-read-field${props.multi ? ' clinical-read-field--long' : ''}`}>
    <span>{label}</span>
    <p>{value === '' || value == null ? 'Não informado' : props.type === 'date' || props.type === 'datetime-local'
      ? displayCalendarInput(value) : value}</p>
  </div>;

  return <Field name={name} label={label} defaultValue={value} {...props} />;
}

export function ClinicalRecordLink({ path, id, children }) {
  if (id == null || !String(id).trim()) return null;
  return <Button variant="outline" to={generatePath(path, { atendimentoId: encodeURIComponent(String(id)) })}>{children}</Button>;
}

export function ClinicalRecordUnavailable({ title, back, backLabel, selected }) {
  return <>
    <ClinicalHeading title={title} action={<Button variant="outline" icon="arrow-left" to={back}>{backLabel}</Button>} />
    <Card><Empty icon={null} title={selected ? 'Atendimento não encontrado' : 'Nenhum atendimento selecionado'}
      description="Volte à listagem para selecionar um atendimento." /></Card>
  </>;
}
