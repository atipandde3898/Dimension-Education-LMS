import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  Info,
  Plus,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import type {
  CandidateFeesSummary,
  FeePlan,
  InstallmentStatus,
  Payment,
} from '../../types/database';
import {
  CANDIDATE_DOCS_BUCKET,
  buildCandidatePaymentInsertPayload,
  computeInstallmentRemainingAmount,
  filterPayableInstallments,
  formatDate,
  formatDbError,
  formatInr,
  formatUploadError,
  getIndiaTodayIso,
  hasCandidateFeePlan,
  validateAndBuildPaymentProofUpload,
} from '../../utils/domain';
import {
  clearSessionDraft,
  readSessionDraft,
  writeSessionDraft,
} from '../../utils/formDraft';
import { prepareUploadFile } from '../../utils/imageUpload';
import { DocumentPreviewModal } from '../ui/DocumentWidgets';
import { InstallmentStateBadge, PaymentStatusBadge } from '../ui/FeeWidgets';
import { Modal } from '../ui/Modal';
import { EmptyState } from '../ui/States';

interface CandidateFeesViewProps {
  candidateId: string;
  feePlan: FeePlan | null;
  feeSummary: CandidateFeesSummary | null;
  installments: InstallmentStatus[];
  payments: Payment[];
  onRefresh: () => Promise<void>;
}

interface CandidatePaymentDraft {
  open: boolean;
  selectedInstallmentId: string;
  amountInput: string;
  paidOnInput: string;
  referenceInput: string;
  uploadedProofPath: string | null;
  proofFileName: string | null;
}

export function CandidateFeesView({
  candidateId,
  feePlan,
  feeSummary,
  installments,
  payments,
  onRefresh,
}: CandidateFeesViewProps) {
  const paymentDraftKey = `de_draft_cand_payment_${candidateId}`;
  const initialDraft = useRef<CandidatePaymentDraft | null>(
    readSessionDraft<CandidatePaymentDraft>(paymentDraftKey),
  );

  const [submitModalOpen, setSubmitModalOpen] = useState(
    () => Boolean(initialDraft.current?.open),
  );
  const [selectedInstallmentId, setSelectedInstallmentId] = useState(
    () => initialDraft.current?.selectedInstallmentId ?? '',
  );
  const [amountInput, setAmountInput] = useState(
    () => initialDraft.current?.amountInput ?? '',
  );
  const [paidOnInput, setPaidOnInput] = useState(
    () => initialDraft.current?.paidOnInput || getIndiaTodayIso(),
  );
  const [referenceInput, setReferenceInput] = useState(
    () => initialDraft.current?.referenceInput ?? '',
  );
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [proofFileName, setProofFileName] = useState<string | null>(
    () => initialDraft.current?.proofFileName ?? null,
  );
  const [uploadedProofPath, setUploadedProofPath] = useState<string | null>(
    () => initialDraft.current?.uploadedProofPath ?? null,
  );
  const [uploadingProof, setUploadingProof] = useState(false);
  const [proofUploadError, setProofUploadError] = useState<string | null>(
    null,
  );

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [canRetryUpload, setCanRetryUpload] = useState(false);
  const [submitSuccessBanner, setSubmitSuccessBanner] = useState<string | null>(
    null,
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (submitModalOpen) {
      writeSessionDraft<CandidatePaymentDraft>(paymentDraftKey, {
        open: true,
        selectedInstallmentId,
        amountInput,
        paidOnInput,
        referenceInput,
        uploadedProofPath,
        proofFileName: proofFile?.name ?? proofFileName,
      });
    } else {
      clearSessionDraft(paymentDraftKey);
    }
  }, [
    paymentDraftKey,
    submitModalOpen,
    selectedInstallmentId,
    amountInput,
    paidOnInput,
    referenceInput,
    uploadedProofPath,
    proofFile,
    proofFileName,
  ]);

  // Proof preview modal
  const [previewPayment, setPreviewPayment] = useState<Payment | null>(null);

  const planExists = hasCandidateFeePlan(feePlan, feeSummary);

  const netFee = Number(
    feeSummary?.net_fee ??
      (feePlan
        ? Math.max(0, Number(feePlan.total_fee) - Number(feePlan.discount))
        : 0),
  );
  const paidAmount = Number(feeSummary?.paid ?? 0);
  const pendingAmount = Number(
    feeSummary?.pending ?? Math.max(0, netFee - paidAmount),
  );

  const sortedInstallments = useMemo(
    () => [...installments].sort((a, b) => Number(a.seq) - Number(b.seq)),
    [installments],
  );

  const payableInstallments = useMemo(
    () => filterPayableInstallments(installments),
    [installments],
  );

  // Guard stale session-draft installment selection if it is no longer payable
  useEffect(() => {
    if (!submitModalOpen || installments.length === 0) return;
    if (
      selectedInstallmentId &&
      !payableInstallments.some((inst) => inst.id === selectedInstallmentId)
    ) {
      const fallback = payableInstallments[0] ?? null;
      setSelectedInstallmentId(fallback ? fallback.id : '');
      setAmountInput(
        fallback ? String(computeInstallmentRemainingAmount(fallback)) : '',
      );
    }
  }, [
    submitModalOpen,
    installments.length,
    payableInstallments,
    selectedInstallmentId,
  ]);

  const pendingPaymentsCount = useMemo(
    () => payments.filter((p) => p.status === 'pending').length,
    [payments],
  );

  const seqByInstallmentId = useMemo(() => {
    const map = new Map<string, number>();
    for (const inst of installments) {
      map.set(inst.id, inst.seq);
    }
    return map;
  }, [installments]);

  const sortedPayments = useMemo(
    () =>
      [...payments].sort((a, b) => {
        const createdCmp = (b.created_at ?? '').localeCompare(
          a.created_at ?? '',
        );
        if (createdCmp !== 0) return createdCmp;
        return (b.paid_on ?? '').localeCompare(a.paid_on ?? '');
      }),
    [payments],
  );

  const openSubmitModal = (opts?: {
    installment?: InstallmentStatus | null;
    defaultAmount?: number | null;
  }) => {
    let targetInst =
      opts?.installment &&
      opts.installment.state !== 'paid' &&
      opts.installment.state !== 'submitted'
        ? opts.installment
        : null;
    if (!targetInst && payableInstallments.length > 0) {
      targetInst = payableInstallments[0];
    }

    setSelectedInstallmentId(targetInst ? targetInst.id : '');

    if (opts?.defaultAmount !== undefined && opts.defaultAmount !== null) {
      setAmountInput(opts.defaultAmount > 0 ? String(opts.defaultAmount) : '');
    } else if (targetInst) {
      setAmountInput(String(computeInstallmentRemainingAmount(targetInst)));
    } else {
      setAmountInput('');
    }
    setPaidOnInput(getIndiaTodayIso());
    setReferenceInput('');
    setProofFile(null);
    setProofFileName(null);
    setUploadedProofPath(null);
    setUploadingProof(false);
    setProofUploadError(null);
    setSubmitError(null);
    setCanRetryUpload(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setSubmitModalOpen(true);
  };

  const closeSubmitModal = () => {
    setSubmitModalOpen(false);
    clearSessionDraft(paymentDraftKey);
  };

  const performProofUpload = async (rawFile: File) => {
    const client = supabase;
    if (!client) return;

    setProofFile(rawFile);
    setProofFileName(rawFile.name);
    setUploadedProofPath(null);
    setUploadingProof(true);
    setProofUploadError(null);
    setSubmitError(null);
    setCanRetryUpload(false);

    try {
      const preparedFile = await prepareUploadFile(rawFile);
      const fileValidation = validateAndBuildPaymentProofUpload(
        candidateId,
        preparedFile,
      );
      if (!fileValidation.ok) {
        setProofUploadError(fileValidation.error);
        return;
      }

      const { error: uploadErr } = await client.storage
        .from(CANDIDATE_DOCS_BUCKET)
        .upload(fileValidation.storagePath, preparedFile, {
          upsert: false,
          contentType: preparedFile.type || undefined,
        });

      if (uploadErr) {
        setProofUploadError(formatUploadError(uploadErr));
        return;
      }

      setProofFile(preparedFile);
      setProofFileName(preparedFile.name);
      setUploadedProofPath(fileValidation.storagePath);
    } catch (err) {
      setProofUploadError(
        formatUploadError(
          err,
          typeof navigator !== 'undefined' && navigator.onLine === false,
        ),
      );
    } finally {
      setUploadingProof(false);
    }
  };

  const executeSubmitPayment = async () => {
    const client = supabase;
    if (!client || uploadingProof) return;

    if (!uploadedProofPath) {
      setSubmitError(
        proofUploadError ||
          'Please choose a payment proof file (PDF, JPG, or PNG).',
      );
      setCanRetryUpload(false);
      return;
    }

    // When candidate has installments, choosing an installment is required
    if (installments.length > 0 && !selectedInstallmentId) {
      setSubmitError('Please select an installment to submit payment.');
      setCanRetryUpload(false);
      return;
    }

    const builtInsert = buildCandidatePaymentInsertPayload(
      {
        candidate_id: candidateId,
        installment_id: selectedInstallmentId || null,
        amount: amountInput,
        paid_on: paidOnInput,
        reference: referenceInput,
        proof_path: uploadedProofPath,
      },
      {
        hasAnyInstallments: installments.length > 0,
        payableInstallments,
      },
    );

    if (!builtInsert.ok) {
      setSubmitError(builtInsert.error);
      setCanRetryUpload(false);
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    setCanRetryUpload(false);

    try {
      // Insert into payments with status = 'pending' only (never send confirmed_by or confirmed_at)
      const { error: insertErr } = await client
        .from('payments')
        .insert(builtInsert.payload);

      if (insertErr) {
        setSubmitError(formatDbError(insertErr));
        setCanRetryUpload(true);
        return;
      }

      closeSubmitModal();
      setSubmitSuccessBanner(
        `Payment of ${formatInr(builtInsert.payload.amount)} submitted and awaiting confirmation. Your paid and pending balances will update once the institute confirms the receipt.`,
      );
      await onRefresh();
    } catch (err) {
      setSubmitError(
        formatUploadError(
          err,
          typeof navigator !== 'undefined' && navigator.onLine === false,
        ),
      );
      setCanRetryUpload(true);
    } finally {
      setSubmitting(false);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void executeSubmitPayment();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Fees &amp; Payments
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Track your fee schedule, submit payment receipts, and check
            confirmation status.
          </p>
        </div>

        <button
          type="button"
          onClick={() => openSubmitModal()}
          className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors self-start sm:self-auto whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Submit payment
        </button>
      </div>

      {submitSuccessBanner && (
        <div
          role="status"
          className="p-4 bg-emerald-50/90 border border-emerald-200 rounded-xl text-sm text-emerald-900 flex items-start justify-between gap-3"
        >
          <span>{submitSuccessBanner}</span>
          <button
            type="button"
            onClick={() => setSubmitSuccessBanner(null)}
            aria-label="Dismiss payment notification"
            className="text-emerald-700 hover:text-emerald-950 p-0.5 rounded shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 1. Fee Summary Cards (v_candidate_fees) */}
      {!planExists ? (
        <section
          aria-label="Fee plan status"
          className="p-6 bg-white border border-slate-200 rounded-xl"
        >
          <p className="text-base font-semibold text-slate-900">
            Your fee plan has not been set yet
          </p>
          <p className="mt-1 text-sm text-slate-500">
            Your counsellor or institute administration will configure your fee
            plan and installment schedule shortly.
          </p>
        </section>
      ) : (
        <section
          aria-label="Fee summary"
          className="space-y-4"
        >
          {/* Prominent Paid Amount Card with Progress Bar */}
          <div className="p-6 bg-white border border-[#E3E9F0] rounded-xl shadow-soft space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#5B6B7F]">
                  Total Paid
                </p>
                <div className="mt-1.5 flex items-baseline gap-3">
                  <span className="font-display text-3xl sm:text-4xl font-extrabold text-[#0B1F3A] tabular-nums">
                    {formatInr(paidAmount)}
                  </span>
                  <span className="text-xs text-[#5B6B7F]">
                    of {formatInr(netFee)} total net fee ({netFee > 0 ? Math.min(100, Math.round((paidAmount / netFee) * 100)) : 0}%)
                  </span>
                </div>
              </div>

              <div className="text-right sm:text-right">
                <span className="text-xs text-[#5B6B7F]">Pending balance: </span>
                <span className={`font-mono text-base font-bold tabular-nums ${pendingAmount > 0 ? 'text-[#C98A0B]' : 'text-[#0B1F3A]'}`}>
                  {formatInr(pendingAmount)}
                </span>
              </div>
            </div>

            {/* Slim Teal Progress Bar */}
            <div className="w-full bg-[#E6F6F6] rounded-full h-2.5 overflow-hidden">
              <div
                className="bg-[#0FA3A3] h-2.5 rounded-full transition-all duration-500"
                style={{
                  width: `${netFee > 0 ? Math.min(100, Math.round((paidAmount / netFee) * 100)) : 0}%`,
                }}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              <div className="p-3 bg-[#F5F8FB] border border-[#E3E9F0] rounded-lg">
                <p className="text-[11px] font-medium text-[#5B6B7F]">Total Net Fee</p>
                <p className="mt-1 font-mono text-sm font-bold text-[#0B1F3A] tabular-nums">
                  {formatInr(netFee)}
                </p>
              </div>

              <div className="p-3 bg-[#E7F6EF] border border-[#1F9D6B]/20 rounded-lg">
                <p className="text-[11px] font-medium text-[#1F9D6B]">Confirmed Paid</p>
                <p className="mt-1 font-mono text-sm font-bold text-[#1F9D6B] tabular-nums">
                  {formatInr(paidAmount)}
                </p>
              </div>

              <div className="p-3 bg-[#FDF4E0] border border-[#C98A0B]/20 rounded-lg">
                <p className="text-[11px] font-medium text-[#C98A0B]">Pending Collection</p>
                <p className="mt-1 font-mono text-sm font-bold text-[#C98A0B] tabular-nums">
                  {formatInr(pendingAmount)}
                </p>
              </div>
            </div>
          </div>

          <div className="px-4 py-3 bg-[#F5F8FB] border border-[#E3E9F0] rounded-lg flex items-start gap-2.5 text-xs text-[#5B6B7F]">
            <Info className="w-4 h-4 text-[#0FA3A3] shrink-0 mt-0.5" />
            <span>
              Pending fees count only confirmed payments. Any payments you submit
              are reviewed by the institute administration before being credited to your balance.
            </span>
          </div>
        </section>
      )}

      {/* 2. Installments Table (v_installment_status) */}
      <section
        aria-labelledby="candidate-installments-heading"
        className="space-y-3"
      >
        <div>
          <h2
            id="candidate-installments-heading"
            className="text-base font-semibold text-slate-900"
          >
            Installments
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Scheduled payment milestones and current settlement status.
          </p>
        </div>

        {sortedInstallments.length === 0 ? (
          <EmptyState
            title="No installments scheduled yet"
            description="Once your installment schedule is configured, due dates and amounts will appear here."
          />
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead className="bg-slate-50/80 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-3 text-left">Seq</th>
                    <th className="px-4 py-3 text-left">Due Date</th>
                    <th className="px-4 py-3 text-right">Amount</th>
                    <th className="px-4 py-3 text-right">Paid</th>
                    <th className="px-4 py-3 text-left">Status</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedInstallments.map((inst) => (
                    <tr
                      key={inst.id}
                      className="hover:bg-slate-50/70 transition-colors"
                    >
                      <td className="px-4 py-3.5 font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        #{inst.seq}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        {formatDate(inst.due_date)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {formatInr(inst.amount)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-xs text-emerald-700 tabular-nums whitespace-nowrap">
                        {formatInr(inst.paid)}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <InstallmentStateBadge state={inst.state} />
                        {inst.state !== 'paid' && Number(inst.pending_amount || 0) > 0 && (
                          <p className="mt-1 text-xs font-medium text-blue-700">
                            {formatInr(inst.pending_amount)} submitted, awaiting confirmation
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        {inst.state === 'paid' ? (
                          <span className="text-xs text-slate-400">
                            Settled
                          </span>
                        ) : inst.state === 'submitted' ? (
                          <span className="text-xs font-medium text-blue-700">
                            Awaiting confirmation
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              openSubmitModal({ installment: inst })
                            }
                            aria-label={`Submit payment for installment #${inst.seq}`}
                            className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50/80 border border-blue-200 rounded-lg hover:bg-blue-100/70 transition-colors whitespace-nowrap"
                          >
                            Submit payment
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked Cards */}
            <div className="md:hidden divide-y divide-slate-200">
              {sortedInstallments.map((inst) => (
                <div key={inst.id} className="p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                      Installment #{inst.seq}
                    </span>
                    <InstallmentStateBadge state={inst.state} />
                  </div>

                  {inst.state !== 'paid' && Number(inst.pending_amount || 0) > 0 && (
                    <p className="text-xs font-medium text-blue-700">
                      {formatInr(inst.pending_amount)} submitted, awaiting confirmation
                    </p>
                  )}

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-slate-500">Due Date: </span>
                      <span className="font-mono font-medium text-slate-800 tabular-nums">
                        {formatDate(inst.due_date)}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="text-slate-500">Amount: </span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {formatInr(inst.amount)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-1">
                    <span className="text-xs text-slate-500">
                      Paid:{' '}
                      <span className="font-mono font-medium text-emerald-700 tabular-nums">
                        {formatInr(inst.paid)}
                      </span>
                    </span>

                    {inst.state === 'paid' ? (
                      <span className="text-xs text-slate-400">Settled</span>
                    ) : inst.state === 'submitted' ? (
                      <span className="text-xs font-medium text-blue-700">
                        Awaiting confirmation
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => openSubmitModal({ installment: inst })}
                        className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap"
                      >
                        Submit payment
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 3. My Payments List */}
      <section
        aria-labelledby="candidate-my-payments-heading"
        className="space-y-3"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2
              id="candidate-my-payments-heading"
              className="text-base font-semibold text-slate-900"
            >
              My Payments
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Receipts you have submitted and their verification status.
            </p>
          </div>
          {pendingPaymentsCount > 0 && (
            <div className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-md whitespace-nowrap">
              <Clock className="w-3.5 h-3.5 text-blue-700 shrink-0" />
              <span>
                {pendingPaymentsCount} payment{pendingPaymentsCount === 1 ? '' : 's'} awaiting confirmation
              </span>
            </div>
          )}
        </div>

        {sortedPayments.length === 0 ? (
          <EmptyState
            title="No payments submitted yet"
            description="Use Submit payment once you have completed a fee transfer and have your transaction reference and receipt ready."
            actionLabel="Submit payment"
            onAction={() => openSubmitModal()}
          />
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
            {sortedPayments.map((pay) => {
              const linkedSeq = pay.installment_id
                ? seqByInstallmentId.get(pay.installment_id)
                : undefined;
              const linkedInstObj = pay.installment_id
                ? sortedInstallments.find((i) => i.id === pay.installment_id) ??
                  null
                : null;

              return (
                <div key={pay.id} className="p-4 sm:p-5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-mono text-base font-semibold text-slate-900 tabular-nums">
                          {formatInr(pay.amount)}
                        </span>
                        <PaymentStatusBadge
                          status={pay.status}
                          perspective="candidate"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                        <span>
                          Paid on{' '}
                          <span className="font-mono text-slate-700 tabular-nums">
                            {formatDate(pay.paid_on)}
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-2">
                          <span aria-hidden="true">·</span>
                          <span>
                            Ref:{' '}
                            <span className="font-mono text-slate-800 tabular-nums">
                              {pay.reference || '—'}
                            </span>
                          </span>
                        </span>
                        {linkedSeq !== undefined && (
                          <span className="inline-flex items-center gap-2">
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-slate-700 tabular-nums">
                              Installment #{linkedSeq}
                            </span>
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {pay.proof_path && (
                        <button
                          type="button"
                          onClick={() => setPreviewPayment(pay)}
                          aria-label={`View proof for payment ${pay.reference || pay.id}`}
                          className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          View proof
                        </button>
                      )}

                      {pay.status === 'rejected' && (
                        <button
                          type="button"
                          onClick={() =>
                            openSubmitModal({
                              installment: linkedInstObj,
                              defaultAmount: Number(pay.amount),
                            })
                          }
                          className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap"
                        >
                          Submit again
                        </button>
                      )}
                    </div>
                  </div>

                  {pay.status === 'rejected' && (
                    <div
                      role="alert"
                      className="p-3 bg-red-50/90 border border-red-200 rounded-lg flex items-start gap-2.5 text-xs text-red-900"
                    >
                      <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                      <p className="font-medium">
                        Rejected. Please submit again with the correct proof.
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Submit Payment Modal */}
      <Modal
        open={submitModalOpen}
        onClose={() => !submitting && !uploadingProof && closeSubmitModal()}
        title="Submit payment"
        description="Upload your payment receipt (PDF or image up to 5 MB). Starts uploading immediately after you pick a file."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleFormSubmit} className="space-y-4" noValidate>
          {submitError && (
            <div
              role="alert"
              className="p-3.5 bg-red-50/90 border border-red-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <p className="text-xs text-red-800">{submitError}</p>
              {canRetryUpload && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void executeSubmitPayment()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-900 bg-white border border-red-300 rounded-lg hover:bg-red-50 transition-colors self-start sm:self-center whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Retry
                </button>
              )}
            </div>
          )}

          <div>
            <label
              htmlFor="payment-installment-select"
              className="block text-sm font-medium text-slate-700 mb-1"
            >
              Installment{' '}
              {installments.length > 0 ? (
                <span className="text-red-600 font-normal">* (required)</span>
              ) : (
                <span className="text-slate-400 font-normal">(optional)</span>
              )}
            </label>
            <select
              id="payment-installment-select"
              value={selectedInstallmentId}
              required={installments.length > 0}
              disabled={submitting}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedInstallmentId(nextId);
                if (submitError) setSubmitError(null);
                if (nextId) {
                  const matched = payableInstallments.find(
                    (inst) => inst.id === nextId,
                  );
                  if (matched) {
                    setAmountInput(
                      String(computeInstallmentRemainingAmount(matched)),
                    );
                  }
                } else {
                  setAmountInput('');
                }
              }}
              className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
            >
              {installments.length > 0 ? (
                <>
                  <option value="" disabled>
                    {payableInstallments.length > 0
                      ? 'Select an installment'
                      : 'No unpaid installments available'}
                  </option>
                  {payableInstallments.map((inst) => {
                    const remaining = computeInstallmentRemainingAmount(inst);
                    return (
                      <option key={inst.id} value={inst.id}>
                        Installment #{inst.seq} · Due {formatDate(inst.due_date)} ·{' '}
                        {formatInr(inst.amount)} (balance {formatInr(remaining)})
                      </option>
                    );
                  })}
                </>
              ) : (
                <option value="">General payment (not linked to an installment)</option>
              )}
            </select>
            {installments.length === 0 && (
              <p className="mt-1.5 text-xs text-slate-600">
                Your installments have not been set up yet.
              </p>
            )}
            {installments.length > 0 && payableInstallments.length === 0 && (
              <p className="mt-1.5 text-xs text-amber-800">
                All scheduled installments are already paid or awaiting confirmation.
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="payment-amount-input"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Amount (₹)
              </label>
              <input
                id="payment-amount-input"
                type="number"
                min="1"
                step="1"
                required
                disabled={submitting}
                value={amountInput}
                onChange={(e) => {
                  setAmountInput(e.target.value);
                  if (submitError) setSubmitError(null);
                }}
                placeholder="50000"
                className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label
                htmlFor="payment-date-input"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Paid on
              </label>
              <input
                id="payment-date-input"
                type="date"
                required
                disabled={submitting}
                value={paidOnInput}
                onChange={(e) => {
                  setPaidOnInput(e.target.value);
                  if (submitError) setSubmitError(null);
                }}
                className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="payment-reference-input"
              className="block text-sm font-medium text-slate-700 mb-1"
            >
              Transaction ID / Reference (UTR){' '}
              <span className="text-red-600 font-normal">* (required)</span>
            </label>
            <input
              id="payment-reference-input"
              type="text"
              required
              disabled={submitting}
              value={referenceInput}
              onChange={(e) => {
                setReferenceInput(e.target.value);
                if (submitError) setSubmitError(null);
              }}
              placeholder="e.g. UTR429018472910"
              className="w-full px-3.5 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
            />
          </div>

          <div>
            <label
              htmlFor="payment-proof-file"
              className="block text-sm font-medium text-slate-700 mb-1"
            >
              Payment proof (PDF or photo · Max 5 MB)
            </label>
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <input
                ref={fileInputRef}
                id="payment-proof-file"
                type="file"
                accept="image/*,.pdf,application/pdf,.heic,.heif,.webp"
                disabled={submitting || uploadingProof}
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  e.target.value = '';
                  if (!f) return;
                  void performProofUpload(f);
                }}
                className="sr-only"
              />
              <label
                htmlFor="payment-proof-file"
                className={`min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap select-none ${
                  submitting || uploadingProof
                    ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50 cursor-pointer'
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>
                  {uploadingProof
                    ? 'Uploading…'
                    : uploadedProofPath
                      ? 'Change file'
                      : 'Choose proof file'}
                </span>
              </label>
              {uploadedProofPath && !uploadingProof ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 truncate">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {proofFile?.name ?? proofFileName ?? 'Proof uploaded'}
                  </span>
                </span>
              ) : (
                <span className="text-xs text-slate-600 truncate">
                  {proofFile?.name ?? proofFileName ?? 'No file selected (required)'}
                </span>
              )}
            </div>

            {uploadingProof && (
              <div
                role="status"
                className="mt-2.5 p-2.5 bg-blue-50/70 border border-blue-200 rounded-lg space-y-1.5"
              >
                <div className="flex items-center gap-2 text-xs font-medium text-blue-800">
                  <span className="w-3.5 h-3.5 border-2 border-blue-700/30 border-t-blue-700 rounded-full animate-spin shrink-0" />
                  <span>Preparing and uploading payment proof…</span>
                </div>
                <div className="h-1.5 w-full bg-blue-100 rounded-full overflow-hidden">
                  <div className="h-full w-2/3 bg-blue-600 rounded-full animate-pulse" />
                </div>
              </div>
            )}

            {proofUploadError && (
              <div
                role="alert"
                className="mt-2.5 p-3 bg-red-50/90 border border-red-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-red-800"
              >
                <span>{proofUploadError}</span>
                {proofFile && (
                  <button
                    type="button"
                    disabled={uploadingProof}
                    onClick={() => void performProofUpload(proofFile)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-900 bg-white border border-red-300 rounded-md hover:bg-red-50 shrink-0 self-start sm:self-center"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Retry upload
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="pt-2 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={closeSubmitModal}
              disabled={submitting || uploadingProof}
              className="min-h-[40px] px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || uploadingProof || !uploadedProofPath}
              className="min-h-[40px] px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {submitting
                ? 'Submitting…'
                : uploadingProof
                  ? 'Uploading proof…'
                  : 'Submit Payment'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Proof Preview Modal */}
      <DocumentPreviewModal
        open={Boolean(previewPayment)}
        storagePath={previewPayment?.proof_path ?? null}
        title={
          previewPayment
            ? `Payment Proof · ${formatInr(previewPayment.amount)}`
            : 'Payment Proof'
        }
        subtitle={
          previewPayment?.reference
            ? `Reference: ${previewPayment.reference}`
            : undefined
        }
        onClose={() => setPreviewPayment(null)}
      />
    </div>
  );
}
