import { useEffect, useState } from 'react';

// Returns true when an active request takes longer than delayMs (e.g. cold start).
export function useSlowLoading(isActive, delayMs = 4000) {
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    if (!isActive) {
      setSlow(false);
      return undefined;
    }
    const timer = setTimeout(() => setSlow(true), delayMs);
    return () => clearTimeout(timer);
  }, [isActive, delayMs]);

  return slow;
}
