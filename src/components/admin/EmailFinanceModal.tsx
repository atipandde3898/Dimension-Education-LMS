import React, { useEffect, useState } from 'react';
import { AlertTriangle, Mail, Paperclip } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import {
  MAX_FINANCE_EMAIL_NOTE_LENGTH,
  buildFinanceEmailPreviewModel,
  buildRequestFinanceEmailRpcParams,
  formatDbError,
} from '../../utils/domain';
import { Modal } from '../ui/Modal';

export interface EmailFinanceTarget {
  paymentId: string;
  candidateName?: string | null;
  candidateCode?: string | null;
  amount: number;
  paidOn: string;
  reference?: string | null;
  proofPath?: string | null;
}

interface EmailFinanceModalProps {
  target: EmailFinanceTarget | null;
  isResend?: boolean;
  onClose: () => void;
  onQueued: (message: string) => Promise<void> | void;
}

export function EmailFinanceModal({
  target,
  isResend = false,
  onClose,
  onQueued,
}: EmailFinanceModalProps) {
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (target) {
      setNote('');
      setError(null);
      setSending(false);
    }
  }, [target]);

  if (!target) {
    return null;
  }

  const preview = buildFinanceEmailPreviewModel({
    candidateName: target.candidateName,
    candidateCode: target.candidateCode,
    amount: target.amount,
    paidOn: target.paidOn,
    reference: target.reference,
    proofPath: target.proofPath,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const client = supabase;
    if (!client || sending) return;

    const built = buildRequestFinanceEmailRpcParams(target.paymentId, note);
    if (!built.ok) {
      setError(built.error);
      return;
    }

    setSending(true);
    setError(null);

    const { error: rpcErr } = await client.rpc(
      'request_finance_email',
      built.params,
    );

    if (rpcErr) {
      setSending(false);
      setError(formatDbError(rpcErr));
      return;
    }

    setSending(false);
    await onQueued('Queued. The email will be sent within about 5 minutes.');
    onClose();
  };

  return (
    <Modal
      open={Boolean(target)}
      onClose={() => !sending && onClose()}
      title={isResend ? 'Send Finance Email Again' : 'Email Finance Team'}
      description="Review the confirmed payment details before queuing the finance notification email."
      maxWidthClass="max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {error && (
          <div
            role="alert"
            className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800"
          >
            {error}
          </div>
        )}

        {/* Payment Preview Box */}
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5 text-xs">
          <div className="flex items-start justify-between gap-3">
            <span className="text-slate-500">Candidate</span>
            <span className="font-semibold text-slate-900 text-right">
              {preview.candidateDisplay}
            </span>
          </div>
          <div className="flex items-start justify-between gap-3">
            <span className="text-slate-500">Amount</span>
            <span className="font-mono font-semibold text-slate-900 tabular-nums text-right">
              {preview.amountFormatted}
            </span>
          </div>
          <div className="flex items-start justify-between gap-3">
            <span className="text-slate-500">Paid Date</span>
            <span className="font-mono text-slate-800 tabular-nums text-right">
              {preview.paidDateFormatted}
            </span>
          </div>
          <div className="flex items-start justify-between gap-3">
            <span className="text-slate-500">Transaction ID</span>
            <span
              className={`font-mono tabular-nums text-right ${
                preview.hasTransactionId
                  ? 'text-slate-900 font-medium'
                  : 'text-amber-700 italic'
              }`}
            >
              {preview.transactionIdDisplay}
            </span>
          </div>
          <div className="flex items-start justify-between gap-3 pt-1 border-t border-slate-200">
            <span className="text-slate-500">Receipt Attachment</span>
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 text-right">
              <Paperclip className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              {preview.proofStatusText}
            </span>
          </div>
        </div>

        {/* Warning when transaction ID is missing */}
        {!preview.hasTransactionId && (
          <div
            role="alert"
            className="p-3.5 bg-amber-50/90 border border-amber-200 rounded-lg flex items-start gap-2.5 text-xs text-amber-950"
          >
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              No transaction ID was recorded. The email will say &apos;Not
              provided&apos;.
            </span>
          </div>
        )}

        {/* Optional Note */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label
              htmlFor="finance-email-note"
              className="block text-sm font-medium text-slate-700"
            >
              Note{' '}
              <span className="text-slate-400 font-normal">(optional)</span>
            </label>
            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
              {note.length} / {MAX_FINANCE_EMAIL_NOTE_LENGTH}
            </span>
          </div>
          <textarea
            id="finance-email-note"
            rows={3}
            maxLength={MAX_FINANCE_EMAIL_NOTE_LENGTH}
            disabled={sending}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              if (error) setError(null);
            }}
            placeholder="Add any extra context for the finance team…"
            className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
          />
          <p className="mt-1 text-xs text-slate-500">
            The note is included in the email
          </p>
        </div>

        <div className="pt-2 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={sending}
            className="min-h-[40px] px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={sending}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <Mail className="w-4 h-4" />
            {sending ? 'Queuing…' : 'Send email'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
