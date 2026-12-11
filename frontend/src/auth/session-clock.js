import { sectors } from '../config/navigation.js';

export function readClock() {
  return { wall: Date.now(), monotonic: performance.now() };
}

const time = (value) => typeof value === 'string' ? Date.parse(value) : NaN;

export function readSession(result, started) {
  const { user, session, csrfToken } = result ?? {};
  const server = time(session?.serverTime);
  const idle = time(session?.expiresAt);
  const absolute = time(session?.absoluteExpiresAt);
  const warning = time(session?.warningAt);
  if (![server, idle, absolute, warning].every(Number.isFinite) || warning > idle
    || typeof user?.role !== 'string' || !Object.hasOwn(sectors, user.role)
    || user.is_active !== true || typeof user.full_name !== 'string'
    || typeof user.id !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(user.id)
    || typeof csrfToken !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(csrfToken)) {
    throw new Error('A API retornou uma sessão inválida.');
  }
  const deadline = Math.min(idle, absolute);
  return {
    userId: user.id,
    user: { name: user.full_name, role: user.role },
    csrfToken,
    started,
    validFor: deadline - server,
    warnIn: Math.min(warning, deadline) - server,
    canRenew: deadline < absolute,
  };
}

export function sessionClock(session, now) {
  // Conta o trânsito da resposta e o tempo em suspensão, sem depender do fuso horário do cliente.
  const elapsed = Math.max(0, now.wall - session.started.wall, now.monotonic - session.started.monotonic);
  const remaining = session.validFor - elapsed;
  const untilWarning = session.warnIn - elapsed;
  return {
    expired: remaining <= 0,
    remaining,
    warning: untilWarning <= 0,
    seconds: Math.max(0, Math.ceil(remaining / 1000)),
    canRenew: session.canRenew,
    nextCheck: Math.min(remaining, untilWarning > 0 ? untilWarning : 1000),
  };
}
