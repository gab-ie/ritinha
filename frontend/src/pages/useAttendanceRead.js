import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../auth/context';

export function useAttendanceRead(path, options) {
  const { requestAttendances } = useAuth();
  return useApiRead(requestAttendances, path, options);
}

export function useApiRead(request, path, { refreshOnResume = false, retainData = false, refreshKey } = {}) {
  const { state } = useAuth();
  const readRevision = refreshOnResume ? state.readRevision : undefined;
  const [result, setResult] = useState(null);
  const [lastSuccess, setLastSuccess] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const query = useMemo(() => ({ path, attempt, readRevision, refreshKey }), [path, attempt, readRevision, refreshKey]);

  useEffect(() => {
    if (query.path === null) return;
    const abort = new AbortController();
    request(query.path, { signal: abort.signal }).then(
      data => {
        if (abort.signal.aborted) return;
        setResult({ query, data });
        if (retainData) setLastSuccess({ request, path: query.path, data });
      },
      error => { if (!abort.signal.aborted) setResult({ query, error }); },
    );
    return () => abort.abort();
  }, [query, request, retainData]);

  return {
    result: result?.query === query ? result : null,
    retainedData: retainData && lastSuccess?.request === request && lastSuccess.path === path ? lastSuccess.data : undefined,
    retry: () => setAttempt(value => value + 1),
  };
}
