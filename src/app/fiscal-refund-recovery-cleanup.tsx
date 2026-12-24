'use client';

import { useEffect } from 'react';
import { readRefundRecovery } from './fiscal-refund-recovery';

export function FiscalRefundRecoveryCleanup({ scope }: { scope: string | null }) {
  useEffect(() => { readRefundRecovery(scope); }, [scope]);
  return null;
}
