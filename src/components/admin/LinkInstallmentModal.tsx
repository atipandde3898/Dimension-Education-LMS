import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Link2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import type { InstallmentStatus, PaymentStatusValue } from '../../types/database';
import {
  buildAdminLinkInstallmentPayload,
  formatDate,
  formatDbError,
  formatInr,
  formatInstallmentStateLabel,
} from '../../utils/domain';
import { PaymentStatusBadge } from '../ui/FeeWidgets';
import { Modal } from '../ui/Modal';

export interface LinkInstallmentPaymentTarget {
  id: string;
  candidate_id: string;
  amount: number;
  paid_on: string;
  reference: string | null;
  status: PaymentStatusValue;
}

interface LinkInstallmentModalProps {
  open: boolean;
  payment: LinkInstallmentPaymentTarget | null;
  candidateLabel?: string;
  installments: InstallmentStatus[];
  onClose: () => void;
  onLinked: (installmentSeq: number) => Promise<void> | void;
}

export function LinkInstallmentModal({
  open,
  payment,
  candidateLabel,
  installments,
  onClose,
  onLinked,
}: LinkInstallmentModalProps) {
  const [selectedInstallmentId, setSelectedInstallmentId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sortedInstallments = useMemo(
    () => [...installments].sort((a, b) => Number(a.seq) - Number(b.seq)),
    [installments],
  );

  useEffect(() => {
    if (open) {
      setSelectedInstallmentId('');
      setSaving(false);
      setError(null);
    }
  }, [open, payment?.id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const client = supabase;
    if (!client || !payment) return;

    const validIds = sortedInstallments.map((i) => i.id);
    const check = buildAdminLinkInstallmentPayload(
      selectedInstallmentId,
      validIds,
    );
    if (!check.ok) {
      setError(check.error);
      return;
    }

    setSaving(true);
    setError(null);

    // Strictly update payments.installment_id only (never touch amount, status, confirmed_by, confirmed_at)
    const { error: updateErr } = await client
      .from('payments')
      .update(check.payload)
      .eq('id', payment.id);

    if (updateErr) {
      setSaving(false);
      setError(formatDbError(updateErr));
      return;
    }

    const linkedInst = sortedInstallments.find(
      (i) => i.id === check.payload.installment_id,
    );
    setSaving(false);
    await onLinked(linkedInst?.seq ?? 0);
  };

  return (
    <Modal
      open={open && Boolean(payment)}
      onClose={() => !saving && onClose()}
      title="Link payment to installment"
      description={
        candidateLabel ? `Candidate: ${candidateLabel}` : undefined
      }
      maxWidthClass="max-w-md"
    >
      {payment && (
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                {formatInr(payment.amount)}
              </span>
              <PaymentStatusBadge status={payment.status} />
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600">
              <span>Paid on {formatDate(payment.paid_on)}</span>
              <span>
                Ref:{' '}
                <span className="font-mono text-slate-800">
                  {payment.reference || '—'}
                </span>
              </span>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800"
            >
              {error}
            </div>
          )}

          {sortedInstallments.length === 0 ? (
            <p className="text-xs text-slate-600 bg-amber-50/70 border border-amber-200 rounded-lg p-3">
              This candidate has no installments set up yet. Add installments on
              the candidate&apos;s detail page before linking.
            </p>
          ) : (
            <div>
              <label
                htmlFor="admin-link-installment-select"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Installment
              </label>
              <select
                id="admin-link-installment-select"
                value={selectedInstallmentId}
                disabled={saving}
                required
                onChange={(e) => {
                  setSelectedInstallmentId(e.target.value);
                  if (error) setError(null);
                }}
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              >
                <option value="" disabled>
                  Select an installment
                </option>
                {sortedInstallments.map((inst) => (
                  <option key={inst.id} value={inst.id}>
                    #{inst.seq} · Due {formatDate(inst.due_date)} ·{' '}
                    {formatInr(inst.amount)} ·{' '}
                    {formatInstallmentStateLabel(inst.state)}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="pt-2 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            {sortedInstallments.length > 0 && (
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50"
              >
                <Link2 className="w-4 h-4" />
                {saving ? 'Linking…' : 'Save Link'}
              </button>
            )}
          </div>
        </form>
      )}
    </Modal>
  );
}

interface UnlinkedConfirmWarningModalProps {
  open: boolean;
  payment: LinkInstallmentPaymentTarget | null;
  candidateLabel?: string;
  confirming: boolean;
  onClose: () => void;
  onLinkNow: () => void;
  onConfirmAnyway: () => void;
}

export function UnlinkedConfirmWarningModal({
  open,
  payment,
  candidateLabel,
  confirming,
  onClose,
  onLinkNow,
  onConfirmAnyway,
}: UnlinkedConfirmWarningModalProps) {
  return (
    <Modal
      open={open && Boolean(payment)}
      onClose={() => !confirming && onClose()}
      title="Payment not linked to an installment"
      description={
        candidateLabel ? `Candidate: ${candidateLabel}` : undefined
      }
      maxWidthClass="max-w-md"
    >
      {payment && (
        <div className="space-y-4">
          <div
            role="alert"
            className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg flex items-start gap-2.5 text-xs text-amber-950"
          >
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              This payment is not linked to an installment. Link it first so
              installment status stays correct.
            </p>
          </div>

          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono font-semibold text-slate-900 tabular-nums">
              {formatInr(payment.amount)}
            </span>
            <span>
              Paid {formatDate(payment.paid_on)} · Ref:{' '}
              <span className="font-mono text-slate-800">
                {payment.reference || '—'}
              </span>
            </span>
          </div>

          <div className="pt-1 flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={confirming}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onConfirmAnyway}
              disabled={confirming}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              {confirming ? 'Confirming…' : 'Confirm anyway'}
            </button>
            <button
              type="button"
              onClick={onLinkNow}
              disabled={confirming}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50"
            >
              <Link2 className="w-3.5 h-3.5" />
              Link now
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
