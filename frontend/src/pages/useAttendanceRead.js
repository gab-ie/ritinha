import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../auth/context';

export function useAttendanceRead(path) {
  const { requestAttendances } = useAuth();
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const query = useMemo(() => ({ path, attempt }), [path, attempt]);

  useEffect(() => {
    const abort = new AbortController();
    requestAttendances(query.path, { signal: abort.signal }).then(
      data => { if (!abort.signal.aborted) setResult({ query, data }); },
      error => { if (!abort.signal.aborted) setResult({ query, error }); },
    );
    return () => abort.abort();
  }, [query, requestAttendances]);

  return {
    result: result?.query === query ? result : null,
    retry: () => setAttempt(value => value + 1),
  };
}
