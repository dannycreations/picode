import { useEffect, useState } from 'react';

export const useNow = (isActive: boolean, stopAt?: number): number => {
  const [now, setNow] = useState(() => Date.now());

  // Ticks Date.now() every 200ms while active so callers can derive a live
  // elapsed or remaining duration. When stopAt is set, ticking ends once now
  // reaches it, which keeps a finished countdown from re-rendering its row.
  useEffect(() => {
    if (!isActive) return;
    setNow(Date.now());
    if (stopAt !== undefined && Date.now() >= stopAt) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (stopAt !== undefined && current >= stopAt) clearInterval(timer);
    }, 200);
    return () => clearInterval(timer);
  }, [isActive, stopAt]);

  return now;
};
