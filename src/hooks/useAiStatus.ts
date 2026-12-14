import { useEffect, useState } from 'react';

export function useAiStatus(): boolean {
  const [aiEnabled, setAiEnabled] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/ai/status')
      .then((resp) => (resp.ok ? resp.json() : { enabled: false }))
      .then((payload: { enabled?: boolean }) => {
        if (active) {
          setAiEnabled(Boolean(payload?.enabled));
        }
      })
      .catch(() => {
        if (active) {
          setAiEnabled(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  return aiEnabled;
}
