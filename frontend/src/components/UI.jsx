import { Link } from 'react-router';
import { useEffect, useId, useRef, useState } from 'react';
import { displayCalendarInput, parseCalendarInput } from '../config/dates';
import {
  Activity, ArrowLeft, ArrowRight, ArrowLeftRight, CalendarDays,
  ChartNoAxesColumn, ChevronDown, CircleCheck, ClipboardList, Clock, FileText, House,
  LayoutDashboard, Package, Plus, Search, ShieldCheck, Truck,
  UserRound, Users, Inbox, Check, Save, Download, Filter, TriangleAlert,
} from 'lucide-react';

const iconMap = { activity: Activity, 'arrow-left': ArrowLeft, 'arrow-right': ArrowRight,
  'arrow-left-right': ArrowLeftRight, calendar: CalendarDays,
  'chart-no-axes-column': ChartNoAxesColumn, 'chevron-down': ChevronDown,
  'clipboard-list': ClipboardList, 'file-text': FileText,
  house: House, 'layout-dashboard': LayoutDashboard, package: Package,
  plus: Plus, search: Search, 'shield-check': ShieldCheck, truck: Truck,
  'user-round': UserRound, users: Users, inbox: Inbox, check: Check,
  save: Save, download: Download, filter: Filter, clock: Clock, 'circle-check': CircleCheck, 'triangle-alert': TriangleAlert };

export function Glyph({ name = 'activity', size = 18, ...props }) {
  const Icon = iconMap[name] || Activity;
  return <Icon size={size} strokeWidth={1.85} aria-hidden="true" {...props} />;
}
export function Button({ children, icon, variant = 'primary', to, type = 'button', className = '', ...props }) {
  const cls = `button button--${variant} ${className}`.trim();
  const content = <>{icon && <Glyph name={icon} size={16} />}{children}</>;
  return to ? <Link className={cls} to={to} {...props}>{content}</Link>
    : <button type={type} className={cls} {...props}>{content}</button>;
}
export function PageHead({ title, description, action, kicker }) {
  return <div className="page-head">
    <div>{kicker !== false && <div className="page-kicker">{kicker || 'Sistema Rita'}</div>}
      <h1>{title}</h1>{description && <p>{description}</p>}</div>
    {action && <div className="page-action">{action}</div>}
  </div>;
}
export function Card({ title, description, children, action, className = '' }) {
  return <section className={`card ${className}`}>
    {(title || description || action) && <div className="card-head">
      <div>{title && <h2>{title}</h2>}{description && <p>{description}</p>}</div>
      {action && <div>{action}</div>}
    </div>}
    {children}
  </section>;
}
export function Stats({ items }) {
  return <div className="stats-grid">{items.map((it) => <div className="stat" key={it.title}>
    <div className="stat-label">{it.title}</div>
    {it.icon && <span className={`stat-icon stat-icon--${it.tone ?? 'green'}`}><Glyph name={it.icon} /></span>}
    <div className="stat-value">{it.value ?? '—'}</div>
    {it.note && <div className="stat-note">{it.note}</div>}
  </div>)}</div>;
}
export function Empty({ title, description, icon = 'inbox' }) {
  return <div className="empty-state">{icon && <span className="empty-icon"><Glyph name={icon} size={27} /></span>}
    <strong>{title}</strong><p>{description}</p></div>;
}
export function DataTable({ columns, children, empty, scrollLabel }) {
  return <div className="table-scroll" role={scrollLabel ? 'region' : undefined} aria-label={scrollLabel} tabIndex={scrollLabel ? 0 : undefined}>
    <table className="data-table">
      <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
      {children && <tbody>{children}</tbody>}
    </table>
    {empty}
  </div>;
}
function CalendarInput({ type, placeholder, defaultValue, value, onChange, ...props }) {
  const ref = useRef(null);
  const [error, setError] = useState('');
  const errorId = useId();
  const withTime = type === 'datetime-local';
  const format = withTime ? 'DD/MM/AAAA HH:mm' : 'DD/MM/AAAA';
  useEffect(() => {
    const input = ref.current;
    const form = input.form;
    const clearError = () => { input.setCustomValidity(''); setError(''); };
    form?.addEventListener('reset', clearError);
    return () => form?.removeEventListener('reset', clearError);
  }, []);

  function validate(input) {
    const parsed = parseCalendarInput(input.value, withTime);
    input.setCustomValidity(parsed === null || (parsed === '' && input.required) ? `Informe uma data válida no formato ${format}.` : '');
    return parsed;
  }

  return <><input {...props} ref={ref} type="text" data-calendar={type} inputMode={withTime ? 'text' : 'numeric'}
    aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined}
    placeholder={placeholder ?? format} defaultValue={value === undefined ? displayCalendarInput(defaultValue) : undefined}
    value={value === undefined ? undefined : displayCalendarInput(value)}
    onChange={event => { validate(event.currentTarget); setError(''); onChange?.(event); }}
    onInvalid={event => {
      validate(event.currentTarget);
      setError(event.currentTarget.validationMessage);
    }}
    onBlur={event => {
      const input = event.currentTarget;
      const parsed = validate(input);
      setError(input.validationMessage);
      if (parsed === null) return;
      const formatted = displayCalendarInput(parsed);
      if (input.value === formatted) return;
      input.value = formatted;
      onChange?.(event);
    }} />
    {error && <small id={errorId} className="login-message" role="alert">{error}</small>}
  </>;
}

export function Field({
  label, name = label, hint, placeholder, type = 'text', options, required = false, multi = false,
  readOnly = false, disabled = false, defaultValue, value, onChange, onBlur, inputMode, min, step, pattern, maxLength,
}) {
  const id = useId();
  const common = { id, name, required, disabled: disabled || readOnly, defaultValue: value === undefined ? defaultValue : undefined, value, onChange };
  return <label className="field" htmlFor={id}><span className="field-label">{label}{hint && <> <small>{hint}</small></>}{required && <em> *</em>}</span>
    {multi ? <textarea {...common} rows={4} placeholder={placeholder || ''} />
    : options ? <span className="select-wrap"><select {...common} defaultValue={value === undefined ? defaultValue ?? '' : undefined}><option value="">{placeholder || 'Selecionar'}</option>{options.map(option => {
      const { value, label: optionLabel } = typeof option === 'string' ? { value: option, label: option } : option;
      return <option key={value} value={value}>{optionLabel}</option>;
    })}</select><Glyph name="chevron-down" size={15}/></span>
    : type === 'date' || type === 'datetime-local' ? <CalendarInput {...common} type={type} placeholder={placeholder} />
    : <input {...common} onBlur={onBlur} type={type} inputMode={inputMode} min={min} step={step} pattern={pattern} maxLength={maxLength} placeholder={placeholder || ''} />}
  </label>;
}
export function Filters({ fields, search, action, actionTo, searchProps }) {
  return <form className="filters" onSubmit={e=>e.preventDefault()}>
    {search && <div className="filter-search"><Glyph name="search" size={17}/><input aria-label="Buscar" placeholder={search} {...searchProps} /></div>}
    <div className="filter-grid">{fields.map((f,i)=><Field key={i} {...f} suffix={`filter-${i}`}/>)}</div>
    {action && <div className="filter-actions"><Button to={actionTo} disabled={!actionTo} icon="plus">{action}</Button></div>}
  </form>;
}
export function Shortcut({ title, text, icon, to, cta = 'Abrir', compact = false, ctaVariant = 'soft' }) {
  if (compact) return <Link className="shortcut shortcut--compact" to={to}>
    <span className="shortcut-icon"><Glyph name={icon} size={21}/></span>
    <span><strong>{title}</strong><span className="shortcut-description">{text}</span></span>
  </Link>;

  return <div className="shortcut"><span className="shortcut-icon"><Glyph name={icon} size={21}/></span>
    <strong>{title}</strong>{text && <p>{text}</p>}<Button to={to} variant={ctaVariant}>{cta} <Glyph name="arrow-right" size={14}/></Button></div>;
}
export function SectionBlock({ number, title, subtitle, children }) {
  return <Card className="form-section" title={`${number}. ${title}`} description={subtitle}>{children}</Card>;
}
export function FormGrid({ children, columns = 3 }) {
  return <div className={`form-grid form-grid-${columns}`}>{children}</div>;
}
export function FormActions({ back, backLabel='Voltar', submitLabel='Salvar rascunho', disabled = true, withIcons = true }) {
  return <div className="form-actions"><Button to={back} variant="outline" icon={withIcons ? 'arrow-left' : undefined}>{backLabel}</Button>
    <div className="form-actions-right"><Button type="submit" icon={withIcons ? 'save' : undefined} disabled={disabled}>{submitLabel}</Button></div></div>;
}
