'use client';

import { useEffect, useState } from 'react';

export function useReservationExpiry(expiresAt: string | null) {
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    if (expiresAt === null) return;
    const deadline = Date.parse(expiresAt);
    let timer: number;
    function checkDeadline() {
      window.clearTimeout(timer);
      const remaining = deadline - Date.now();
      if (remaining <= 0) setExpired(true);
      else timer = window.setTimeout(checkDeadline, Math.min(remaining, 2_147_483_647));
    }
    checkDeadline();
    document.addEventListener('visibilitychange', checkDeadline);
    window.addEventListener('pageshow', checkDeadline);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', checkDeadline);
      window.removeEventListener('pageshow', checkDeadline);
    };
  }, [expiresAt]);

  return expired;
}
