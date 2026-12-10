export function consultationQueuePath({ q, page, status }) {
  const query = new URLSearchParams({ page });
  if (q) query.set('q', q);
  if (status) query.set('status', status);
  return '/queue?' + query;
}

export function consultationError(error, operation) {
  if (error?.status && error.status < 500) return error.message;
  if (operation === 'start') return 'O início da consulta não pôde ser confirmado. Confira a fila antes de tentar novamente.';
  if (operation === 'save') return 'O salvamento não pôde ser confirmado. Confira a versão da ficha antes de tentar novamente.';
  if (operation === 'finalize') return 'A finalização não pôde ser confirmada. Confira a versão da ficha antes de tentar novamente.';
  return 'Não foi possível consultar a área médica.';
}

export function consultationHistoryPath({ q, from, to, page }) {
  const query = new URLSearchParams({ page });
  if (q) query.set('q', q);
  if (from) query.set('from', from);
  if (to) query.set('to', to);
  return '/history?' + query;
}
