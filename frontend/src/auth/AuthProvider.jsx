import { useEffect, useState, useSyncExternalStore } from 'react';
import { authApi } from './api';
import { AuthContext } from './context';
import { createSessionController } from './session-controller';

const logoutFlag = 'rita.logout.pending';
const logoutIntent = {
  read() {
    try {
      return sessionStorage.getItem(logoutFlag) === '1';
    } catch {
      return false;
    }
  },
  write(pending) {
    try {
      if (pending) sessionStorage.setItem(logoutFlag, '1');
      else sessionStorage.removeItem(logoutFlag);
    } catch {
      // A saída permanece pendente em memória quando o navegador bloqueia o armazenamento.
    }
  },
};

export function AuthProvider({ children }) {
  const [controller] = useState(() => createSessionController(authApi, { logoutIntent }));
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);

  useEffect(() => {
    function visibilityChanged() {
      if (document.hidden) controller.suspend();
      else controller.resume();
    }
    function activity(event) {
      if (event.isTrusted && !event.target.closest?.('[data-session-control]')) controller.renew(false);
    }
    function restored(event) {
      if (event.persisted) visibilityChanged();
    }
    visibilityChanged();
    document.addEventListener('visibilitychange', visibilityChanged);
    window.addEventListener('pageshow', restored);
    window.addEventListener('pagehide', controller.suspend);
    window.addEventListener('focus', controller.tick);
    document.addEventListener('click', activity);
    document.addEventListener('input', activity);
    return () => {
      controller.cancel();
      document.removeEventListener('visibilitychange', visibilityChanged);
      window.removeEventListener('pageshow', restored);
      window.removeEventListener('pagehide', controller.suspend);
      window.removeEventListener('focus', controller.tick);
      document.removeEventListener('click', activity);
      document.removeEventListener('input', activity);
    };
  }, [controller]);

  useEffect(() => {
    const delay = state.timing?.nextCheck ?? (state.retryInSeconds ? 1000 : undefined);
    if (delay === undefined) return;
    const timer = window.setTimeout(controller.tick, delay);
    return () => window.clearTimeout(timer);
  }, [controller, state]);

  return <AuthContext.Provider value={{
    state, login: controller.login, logout: controller.logout, check: controller.check, renew: controller.renew,
    requestUsers: controller.requestUsers,
    requestPatients: controller.requestPatients,
    requestAttendances: controller.requestAttendances,
    requestTriages: controller.requestTriages,
    requestConsultations: controller.requestConsultations,
    requestSuppliers: controller.requestSuppliers,
    requestStockItems: controller.requestStockItems,
    requestStock: controller.requestStock,
  }}>{children}</AuthContext.Provider>;
}
