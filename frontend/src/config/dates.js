export const operationalTimeZone = 'America/Sao_Paulo';
export const operationalDateTime = new Intl.DateTimeFormat('pt-BR', {
  timeZone: operationalTimeZone, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});

export function formatDateInput(value) {
  return value.replace(/^(\d{2})(\d{2})(\d{4})$/, '$1/$2/$3');
}

export function parseCalendarDate(value) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(formatDateInput(value?.trim() ?? ''));
  if (!match) return null;
  const [, day, month, year] = match;
  const leap = Number(year) % 4 === 0 && (Number(year) % 100 !== 0 || Number(year) % 400 === 0);
  const monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year === '0000' || Number(day) < 1 || !(Number(day) <= monthDays[Number(month) - 1])) return null;
  return `${year}-${month}-${day}`;
}

export function displayCalendarDate(value) {
  return value?.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1') ?? '';
}

export function parseCalendarInput(value, withTime = false) {
  const entered = value.trim();
  if (!entered) return '';
  if (!withTime) return parseCalendarDate(entered);
  const match = /^([\d/]+)\s+([01]\d|2[0-3]):([0-5]\d)$/.exec(entered);
  const date = match && parseCalendarDate(match[1]);
  return date ? `${date}T${match[2]}:${match[3]}` : null;
}

export function displayCalendarInput(value) {
  if (typeof value !== 'string') return '';
  if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value))) {
    return operationalDateTime.format(new Date(value));
  }
  const local = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(value ?? '');
  return local ? `${displayCalendarDate(local[1])} ${local[2]}` : displayCalendarDate(value);
}

export function readFilterValues(form) {
  return calendarFilterValues(new FormData(form), form.querySelectorAll('[data-calendar]:enabled'));
}

export function calendarFilterValues(entries, inputs) {
  const values = Object.fromEntries(entries);
  for (const input of inputs) {
    const value = parseCalendarInput(input.value, input.dataset.calendar === 'datetime-local');
    if (value === null) return null;
    values[input.name] = value;
  }
  return values;
}
