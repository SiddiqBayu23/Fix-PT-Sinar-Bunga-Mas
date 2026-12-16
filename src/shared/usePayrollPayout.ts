import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PayrollPayout } from '../types/hris';
import type { PayrollPayoutLoadState } from '../utils/payrollPayout';
import { describeDbFailure } from '../utils/dbErrors';
import {
  subscribePayrollPayout,
  subscribePayrollPayouts,
} from '../utils/payrollPayoutStore';

export interface PayrollPayoutQuery {
  payout: PayrollPayout | null;
  state: PayrollPayoutLoadState;
  /** Penyebab saat `state === 'error'`; null saat loading/ready. */
  error: string | null;
  setPayout: (payout: PayrollPayout | null) => void;
  retry: () => void;
}

export interface PayrollPayoutsQuery {
  payouts: PayrollPayout[];
  state: PayrollPayoutLoadState;
  /** Penyebab saat `state === 'error'`; null saat loading/ready. */
  error: string | null;
  retry: () => void;
}

/**
 * Ikuti bukti transfer satu karyawan/periode dan bedakan loading/error dari
 * "belum ditransfer". Saat periode atau karyawan berubah, data lama langsung
 * disembunyikan sampai snapshot baru siap.
 */
export function usePayrollPayout(uid: string, periodKey: string): PayrollPayoutQuery {
  const [payout, setPayout] = useState<PayrollPayout | null>(null);
  const [status, setStatus] = useState<PayrollPayoutLoadState>('loading');
  const [error, setError] = useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const queryKey = `${uid}|${periodKey}`;

  useEffect(() => {
    if (!uid || !periodKey) {
      setPayout(null);
      setError(null);
      setStatus('ready');
      setLoadedKey(queryKey);
      return;
    }
    let active = true;
    setPayout(null);
    setError(null);
    setStatus('loading');
    setLoadedKey(queryKey);
    const unsubscribe = subscribePayrollPayout(
      uid,
      periodKey,
      (next) => {
        if (!active) return;
        setPayout(next);
        setError(null);
        setStatus('ready');
      },
      (err) => {
        if (!active) return;
        setPayout(null);
        setError(describeDbFailure(err));
        setStatus('error');
      }
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [uid, periodKey, queryKey, reloadKey]);

  const retry = useCallback(() => setReloadKey((key) => key + 1), []);
  const state = loadedKey === queryKey ? status : 'loading';
  const effectivePayout =
    state === 'ready' && payout && payout.periodKey === periodKey ? payout : null;

  return { payout: effectivePayout, state, error, setPayout, retry };
}

/**
 * Ikuti seluruh bukti transfer satu periode. Daftar lama dikosongkan saat
 * periode berganti agar badge/ekspor tidak memakai baris bulan sebelumnya.
 */
export function usePayrollPayouts(periodKey: string): PayrollPayoutsQuery {
  const [payouts, setPayouts] = useState<PayrollPayout[]>([]);
  const [status, setStatus] = useState<PayrollPayoutLoadState>('loading');
  const [error, setError] = useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!periodKey) {
      setPayouts([]);
      setError(null);
      setStatus('ready');
      setLoadedKey(periodKey);
      return;
    }
    let active = true;
    setPayouts([]);
    setError(null);
    setStatus('loading');
    setLoadedKey(periodKey);
    const unsubscribe = subscribePayrollPayouts(
      periodKey,
      (rows) => {
        if (!active) return;
        setPayouts(rows);
        setError(null);
        setStatus('ready');
      },
      (err) => {
        if (!active) return;
        setPayouts([]);
        setError(describeDbFailure(err));
        setStatus('error');
      }
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [periodKey, reloadKey]);

  const retry = useCallback(() => setReloadKey((key) => key + 1), []);
  const state = loadedKey === periodKey ? status : 'loading';
  const visiblePayouts = useMemo(
    () =>
      state === 'ready'
        ? payouts.filter((payout) => payout.periodKey === periodKey)
        : [],
    [payouts, periodKey, state]
  );

  return { payouts: visiblePayouts, state, error, retry };
}
