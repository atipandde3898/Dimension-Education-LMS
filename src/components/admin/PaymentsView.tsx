import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Eye,
  Link2,
  Mail,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import type {
  InstallmentStatus,
  PaymentFinanceEmailStatus,
  PendingPaymentWithCandidate,
  SortDirection,
} from '../../types/database';
import {
  type AdminPaymentsTab,
  buildAdminPaymentDecisionPayload,
  canAdminLinkPayment,
  extractJoinedCandidate,
  filterAndSortRows,
  formatDate,
  formatDateTime,
  formatDbError,
  formatInr,
  formatTimestampDateIst,
  hasPaymentBeenEmailedToFinance,
  isFinanceEmailSendDisabled,
  sanitizeStoredAdminPaymentsTab,
  shouldWarnUnlinkedPaymentConfirm,
  sortConfirmedPaymentsNewestFirst,
} from '../../utils/domain';
import { readSessionDraft, writeSessionDraft } from '../../utils/formDraft';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { DocumentPreviewModal } from '../ui/DocumentWidgets';
import {
  PaymentFinanceEmailBadge,
  PaymentStatusBadge,
  UnlinkedBadge,
} from '../ui/FeeWidgets';
import { EmptyState, ErrorState, TableSkeleton } from '../ui/States';
import { EmailFinanceModal, type EmailFinanceTarget } from './EmailFinanceModal';
import {
  LinkInstallmentModal,
  UnlinkedConfirmWarningModal,
} from './LinkInstallmentModal';

interface PaymentsViewProps {
  adminUserId: string;
  onSelectCandidate: (candidateId: string) => void;
}

type PendingSortField =
  | 'created_at'
  | 'candidate_code'
  | 'paid_on'
  | 'amount'
  | 'reference';

type ConfirmedSortField =
  | 'confirmed_at'
  | 'candidate_code'
  | 'paid_on'
  | 'amount'
  | 'reference';

function toEmailFinanceTarget(
  pay: PendingPaymentWithCandidate,
): EmailFinanceTarget {
  const cand = extractJoinedCandidate(pay);
  return {
    paymentId: pay.id,
    candidateName: cand?.full_name ?? null,
    candidateCode: cand?.candidate_code ?? null,
    amount: Number(pay.amount),
    paidOn: pay.paid_on,
    reference: pay.reference,
    proofPath: pay.proof_path,
  };
}

export function PaymentsView({
  adminUserId,
  onSelectCandidate,
}: PaymentsViewProps) {
  const uiDraftKey = 'de_admin_payments_ui';
  const initialUi = readSessionDraft<{ tab?: string }>(uiDraftKey);

  const [activeTab, setActiveTab] = useState<AdminPaymentsTab>(
    () => sanitizeStoredAdminPaymentsTab(initialUi?.tab) ?? 'pending',
  );
  const [pendingRows, setPendingRows] = useState<PendingPaymentWithCandidate[]>(
    [],
  );
  const [confirmedRows, setConfirmedRows] = useState<
    PendingPaymentWithCandidate[]
  >([]);
  const [financeEmailByPaymentId, setFinanceEmailByPaymentId] = useState<
    Record<string, PaymentFinanceEmailStatus>
  >({});
  const [installmentsByCandidateId, setInstallmentsByCandidateId] = useState<
    Record<string, InstallmentStatus[]>
  >({});

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [financeEmailLoadError, setFinanceEmailLoadError] = useState<
    string | null
  >(null);

  const [actionFeedback, setActionFeedback] = useState<{
    type: 'error' | 'success';
    message: string;
  } | null>(null);

  const [toast, setToast] = useState<{
    message: string;
    emailTarget?: EmailFinanceTarget | null;
  } | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [pendingSortField, setPendingSortField] =
    useState<PendingSortField>('created_at');
  const [pendingSortDirection, setPendingSortDirection] =
    useState<SortDirection>('desc');

  const [confirmedSortField, setConfirmedSortField] =
    useState<ConfirmedSortField>('confirmed_at');
  const [confirmedSortDirection, setConfirmedSortDirection] =
    useState<SortDirection>('desc');

  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [linkTarget, setLinkTarget] =
    useState<PendingPaymentWithCandidate | null>(null);
  const [unlinkedConfirmTarget, setUnlinkedConfirmTarget] =
    useState<PendingPaymentWithCandidate | null>(null);
  const [previewPayment, setPreviewPayment] =
    useState<PendingPaymentWithCandidate | null>(null);
  const [rejectTarget, setRejectTarget] =
    useState<PendingPaymentWithCandidate | null>(null);
  const [rejecting, setRejecting] = useState(false);

  // Email finance team state
  const [resendConfirmTarget, setResendConfirmTarget] = useState<{
    target: EmailFinanceTarget;
    lastSentAt: string | null;
  } | null>(null);
  const [emailModalState, setEmailModalState] = useState<{
    target: EmailFinanceTarget;
    isResend: boolean;
  } | null>(null);

  useEffect(() => {
    writeSessionDraft(uiDraftKey, { tab: activeTab });
  }, [activeTab]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => {
      setToast(null);
    }, 8000);
    return () => window.clearTimeout(id);
  }, [toast]);

  const loadPayments = useCallback(async (showSkeleton = true) => {
    const client = supabase;
    if (!client) return;

    if (showSkeleton) setLoading(true);
    else setRefreshing(true);
    setError(null);
    setFinanceEmailLoadError(null);

    const [pendingRes, confirmedRes] = await Promise.all([
      client
        .from('payments')
        .select(
          'id, candidate_id, installment_id, amount, paid_on, reference, proof_path, status, confirmed_by, confirmed_at, created_at, candidates(full_name, candidate_code)',
        )
        .eq('status', 'pending')
        .order('created_at', { ascending: false }),
      client
        .from('payments')
        .select(
          'id, candidate_id, installment_id, amount, paid_on, reference, proof_path, status, confirmed_by, confirmed_at, created_at, candidates(full_name, candidate_code)',
        )
        .eq('status', 'confirmed')
        .order('confirmed_at', { ascending: false })
        .order('created_at', { ascending: false }),
    ]);

    if (pendingRes.error || confirmedRes.error) {
      setError(formatDbError(pendingRes.error || confirmedRes.error));
      setLoading(false);
      setRefreshing(false);
      return;
    }

    const loadedPending =
      (pendingRes.data as unknown as PendingPaymentWithCandidate[]) ?? [];
    const loadedConfirmed = sortConfirmedPaymentsNewestFirst(
      (confirmedRes.data as unknown as PendingPaymentWithCandidate[]) ?? [],
    );

    setPendingRows(loadedPending);
    setConfirmedRows(loadedConfirmed);

    const candidateIds = Array.from(
      new Set([
        ...loadedPending.map((r) => r.candidate_id),
        ...loadedConfirmed.map((r) => r.candidate_id),
      ]),
    );

    const confirmedIds = loadedConfirmed.map((r) => r.id);

    const [emailRes, instRes] = await Promise.all([
      confirmedIds.length > 0
        ? client
            .from('v_payment_finance_email')
            .select(
              'payment_id, last_requested_at, last_sent_at, waiting, last_error',
            )
            .in('payment_id', confirmedIds)
        : Promise.resolve({ data: [], error: null }),
      candidateIds.length > 0
        ? client
            .from('v_installment_status')
            .select(
              'id, candidate_id, seq, due_date, amount, paid, state, pending_amount',
            )
            .in('candidate_id', candidateIds)
            .order('seq', { ascending: true })
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (confirmedIds.length > 0) {
      if (emailRes.error) {
        setFinanceEmailLoadError(formatDbError(emailRes.error));
      } else {
        const nextMap: Record<string, PaymentFinanceEmailStatus> = {};
        for (const row of (emailRes.data as PaymentFinanceEmailStatus[]) ?? []) {
          nextMap[row.payment_id] = row;
        }
        setFinanceEmailByPaymentId(nextMap);
      }
    } else {
      setFinanceEmailByPaymentId({});
    }

    if (!instRes.error && instRes.data) {
      const grouped: Record<string, InstallmentStatus[]> = {};
      for (const inst of instRes.data as InstallmentStatus[]) {
        if (!grouped[inst.candidate_id]) {
          grouped[inst.candidate_id] = [];
        }
        grouped[inst.candidate_id].push(inst);
      }
      setInstallmentsByCandidateId(grouped);
    } else if (candidateIds.length === 0) {
      setInstallmentsByCandidateId({});
    }

    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    void loadPayments(true);
  }, [loadPayments]);

  const handlePendingSort = (field: PendingSortField) => {
    if (pendingSortField === field) {
      setPendingSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setPendingSortField(field);
      setPendingSortDirection(
        field === 'created_at' || field === 'paid_on' || field === 'amount'
          ? 'desc'
          : 'asc',
      );
    }
  };

  const handleConfirmedSort = (field: ConfirmedSortField) => {
    if (confirmedSortField === field) {
      setConfirmedSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setConfirmedSortField(field);
      setConfirmedSortDirection(
        field === 'confirmed_at' || field === 'paid_on' || field === 'amount'
          ? 'desc'
          : 'asc',
      );
    }
  };

  const visiblePendingRows = useMemo(
    () =>
      filterAndSortRows(
        pendingRows,
        searchQuery,
        (row) => {
          const cand = extractJoinedCandidate(row);
          return [
            cand?.full_name,
            cand?.candidate_code,
            row.reference,
            row.paid_on,
            formatInr(row.amount),
            String(row.amount),
          ];
        },
        (row) => {
          const cand = extractJoinedCandidate(row);
          switch (pendingSortField) {
            case 'candidate_code':
              return cand?.candidate_code ?? '';
            case 'paid_on':
              return row.paid_on ?? '';
            case 'amount':
              return Number(row.amount ?? 0);
            case 'reference':
              return row.reference ?? '';
            case 'created_at':
            default:
              return row.created_at ?? row.paid_on ?? '';
          }
        },
        pendingSortDirection,
      ),
    [pendingRows, searchQuery, pendingSortField, pendingSortDirection],
  );

  const visibleConfirmedRows = useMemo(() => {
    if (
      confirmedSortField === 'confirmed_at' &&
      confirmedSortDirection === 'desc' &&
      !searchQuery.trim()
    ) {
      return sortConfirmedPaymentsNewestFirst(confirmedRows);
    }

    return filterAndSortRows(
      confirmedRows,
      searchQuery,
      (row) => {
        const cand = extractJoinedCandidate(row);
        return [
          cand?.full_name,
          cand?.candidate_code,
          row.reference,
          row.paid_on,
          formatInr(row.amount),
          String(row.amount),
        ];
      },
      (row) => {
        const cand = extractJoinedCandidate(row);
        switch (confirmedSortField) {
          case 'candidate_code':
            return cand?.candidate_code ?? '';
          case 'paid_on':
            return row.paid_on ?? '';
          case 'amount':
            return Number(row.amount ?? 0);
          case 'reference':
            return row.reference ?? '';
          case 'confirmed_at':
          default:
            return row.confirmed_at ?? row.created_at ?? row.paid_on ?? '';
        }
      },
      confirmedSortDirection,
    );
  }, [
    confirmedRows,
    searchQuery,
    confirmedSortField,
    confirmedSortDirection,
  ]);

  const executeConfirm = async (payment: PendingPaymentWithCandidate) => {
    const client = supabase;
    if (!client) return;

    setConfirmingId(payment.id);
    setActionFeedback(null);

    const payload = buildAdminPaymentDecisionPayload(adminUserId, 'confirmed');
    const { error: updateErr } = await client
      .from('payments')
      .update(payload)
      .eq('id', payment.id);

    setConfirmingId(null);
    setUnlinkedConfirmTarget(null);

    if (updateErr) {
      setActionFeedback({
        type: 'error',
        message: formatDbError(updateErr),
      });
      return;
    }

    const cand = extractJoinedCandidate(payment);
    const confirmMsg = `Confirmed payment of ${formatInr(payment.amount)}${
      cand ? ` for ${cand.full_name} (${cand.candidate_code})` : ''
    }.`;

    setActionFeedback({
      type: 'success',
      message: confirmMsg,
    });
    setToast({
      message: confirmMsg,
      emailTarget: toEmailFinanceTarget(payment),
    });

    await loadPayments(false);
  };

  const handleConfirm = async (payment: PendingPaymentWithCandidate) => {
    const candInstallments =
      installmentsByCandidateId[payment.candidate_id] ?? [];
    if (shouldWarnUnlinkedPaymentConfirm(payment, candInstallments.length)) {
      setUnlinkedConfirmTarget(payment);
      return;
    }
    await executeConfirm(payment);
  };

  const handleConfirmReject = async () => {
    const client = supabase;
    if (!client || !rejectTarget) return;

    setRejecting(true);
    setActionFeedback(null);

    const payload = buildAdminPaymentDecisionPayload(adminUserId, 'rejected');
    const { error: updateErr } = await client
      .from('payments')
      .update(payload)
      .eq('id', rejectTarget.id);

    setRejecting(false);

    if (updateErr) {
      setRejectTarget(null);
      setActionFeedback({
        type: 'error',
        message: formatDbError(updateErr),
      });
      return;
    }

    const cand = extractJoinedCandidate(rejectTarget);
    const rejectedAmount = rejectTarget.amount;
    setRejectTarget(null);
    setActionFeedback({
      type: 'success',
      message: `Rejected payment of ${formatInr(rejectedAmount)}${
        cand ? ` for ${cand.full_name} (${cand.candidate_code})` : ''
      }.`,
    });
    await loadPayments(false);
  };

  const openEmailFinanceFlow = (
    pay: PendingPaymentWithCandidate,
    emailStatus: PaymentFinanceEmailStatus | undefined,
  ) => {
    const target = toEmailFinanceTarget(pay);
    if (hasPaymentBeenEmailedToFinance(emailStatus)) {
      setResendConfirmTarget({
        target,
        lastSentAt: emailStatus?.last_sent_at ?? null,
      });
    } else {
      setEmailModalState({ target, isResend: false });
    }
  };

  const renderPendingSortIcon = (field: PendingSortField) => {
    if (pendingSortField !== field) return null;
    return pendingSortDirection === 'asc' ? (
      <ArrowUp className="w-3.5 h-3.5 text-slate-700 shrink-0" />
    ) : (
      <ArrowDown className="w-3.5 h-3.5 text-slate-700 shrink-0" />
    );
  };

  const renderConfirmedSortIcon = (field: ConfirmedSortField) => {
    if (confirmedSortField !== field) return null;
    return confirmedSortDirection === 'asc' ? (
      <ArrowUp className="w-3.5 h-3.5 text-slate-700 shrink-0" />
    ) : (
      <ArrowDown className="w-3.5 h-3.5 text-slate-700 shrink-0" />
    );
  };

  const previewCandidate = previewPayment
    ? extractJoinedCandidate(previewPayment)
    : null;
  const rejectCandidate = rejectTarget
    ? extractJoinedCandidate(rejectTarget)
    : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Payments
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Review submitted candidate payment proofs and notify the finance
            team for confirmed receipts.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadPayments(false)}
          disabled={loading || refreshing}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors self-start sm:self-auto disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw
            className={`w-4 h-4 ${loading || refreshing ? 'animate-spin' : ''}`}
          />
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {/* Tabs: Pending vs Confirmed */}
      <div className="border-b border-slate-200">
        <div
          role="tablist"
          aria-label="Payment review tabs"
          className="flex items-center gap-6 -mb-px overflow-x-auto"
        >
          <button
            type="button"
            role="tab"
            id="tab-pending-payments"
            aria-selected={activeTab === 'pending'}
            aria-controls="panel-pending-payments"
            onClick={() => setActiveTab('pending')}
            className={`pb-3 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap flex items-center gap-2 ${
              activeTab === 'pending'
                ? 'border-blue-700 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-900 hover:border-slate-300'
            }`}
          >
            <span>Pending</span>
            <span
              className={`px-2 py-0.5 text-xs font-semibold rounded-full tabular-nums ${
                activeTab === 'pending'
                  ? 'bg-blue-50 text-blue-700'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {pendingRows.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            id="tab-confirmed-payments"
            aria-selected={activeTab === 'confirmed'}
            aria-controls="panel-confirmed-payments"
            onClick={() => setActiveTab('confirmed')}
            className={`pb-3 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap flex items-center gap-2 ${
              activeTab === 'confirmed'
                ? 'border-blue-700 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-900 hover:border-slate-300'
            }`}
          >
            <span>Confirmed</span>
            <span
              className={`px-2 py-0.5 text-xs font-semibold rounded-full tabular-nums ${
                activeTab === 'confirmed'
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {confirmedRows.length}
            </span>
          </button>
        </div>
      </div>

      {actionFeedback && (
        <div
          role={actionFeedback.type === 'error' ? 'alert' : 'status'}
          className={`p-4 rounded-xl text-sm flex items-start justify-between gap-3 ${
            actionFeedback.type === 'error'
              ? 'bg-red-50 border border-red-200 text-red-800'
              : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
          }`}
        >
          <span>{actionFeedback.message}</span>
          <button
            type="button"
            onClick={() => setActionFeedback(null)}
            aria-label="Dismiss message"
            className="p-0.5 opacity-75 hover:opacity-100 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {financeEmailLoadError && activeTab === 'confirmed' && (
        <div
          role="alert"
          className="p-3.5 rounded-xl text-xs bg-amber-50 border border-amber-200 text-amber-900 flex items-center justify-between gap-3"
        >
          <span>
            Could not load finance email statuses: {financeEmailLoadError}
          </span>
          <button
            type="button"
            onClick={() => setFinanceEmailLoadError(null)}
            aria-label="Dismiss status warning"
            className="p-0.5 opacity-75 hover:opacity-100 rounded"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Search Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search candidate name, code, transaction ID, or amount…"
            aria-label={
              activeTab === 'pending'
                ? 'Search pending payments'
                : 'Search confirmed payments'
            }
            className="w-full pl-9 pr-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
          />
        </div>

        <span className="text-xs font-medium text-slate-500 whitespace-nowrap tabular-nums">
          {activeTab === 'pending'
            ? `${visiblePendingRows.length} pending`
            : `${visibleConfirmedRows.length} confirmed`}
        </span>
      </div>

      {loading ? (
        <TableSkeleton rows={5} columns={6} />
      ) : error ? (
        <ErrorState
          title="Could not load payments"
          message={error}
          onRetry={() => void loadPayments(true)}
        />
      ) : activeTab === 'pending' ? (
        <div
          id="panel-pending-payments"
          role="tabpanel"
          aria-labelledby="tab-pending-payments"
        >
          {visiblePendingRows.length === 0 ? (
            <EmptyState
              title={
                pendingRows.length === 0
                  ? 'No pending payments to review'
                  : 'No pending payments match your search'
              }
              description={
                pendingRows.length === 0
                  ? 'All submitted candidate payment proofs have been processed.'
                  : 'Try clearing or adjusting your search query.'
              }
            />
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => handlePendingSort('candidate_code')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          Candidate
                          {renderPendingSortIcon('candidate_code')}
                        </button>
                      </th>
                      <th className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => handlePendingSort('paid_on')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          Paid On
                          {renderPendingSortIcon('paid_on')}
                        </button>
                      </th>
                      <th className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handlePendingSort('amount')}
                          className="inline-flex items-center gap-1 hover:text-slate-900 ml-auto"
                        >
                          Amount
                          {renderPendingSortIcon('amount')}
                        </button>
                      </th>
                      <th className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => handlePendingSort('reference')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          Transaction ID
                          {renderPendingSortIcon('reference')}
                        </button>
                      </th>
                      <th className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => handlePendingSort('created_at')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          Submitted
                          {renderPendingSortIcon('created_at')}
                        </button>
                      </th>
                      <th className="py-3 px-4">Installment</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {visiblePendingRows.map((pay) => {
                      const cand = extractJoinedCandidate(pay);
                      const isConfirming = confirmingId === pay.id;
                      const candInsts =
                        installmentsByCandidateId[pay.candidate_id] ?? [];
                      const linkedInst = pay.installment_id
                        ? candInsts.find((i) => i.id === pay.installment_id)
                        : undefined;

                      return (
                        <tr
                          key={pay.id}
                          className="hover:bg-slate-50/80 transition-colors"
                        >
                          <td className="py-3.5 px-4">
                            <div className="flex flex-col">
                              <button
                                type="button"
                                onClick={() => onSelectCandidate(pay.candidate_id)}
                                className="font-semibold text-slate-900 hover:text-blue-700 text-left w-fit"
                              >
                                {cand?.full_name || 'Unknown Candidate'}
                              </button>
                              <button
                                type="button"
                                onClick={() => onSelectCandidate(pay.candidate_id)}
                                className="font-mono text-xs text-blue-700 hover:underline tabular-nums text-left w-fit mt-0.5"
                              >
                                {cand?.candidate_code || '—'}
                              </button>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                            {formatDate(pay.paid_on)}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono text-sm font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                            {formatInr(pay.amount)}
                          </td>
                          <td className="py-3.5 px-4 font-mono text-xs text-slate-700 tabular-nums">
                            {pay.reference || '—'}
                          </td>
                          <td className="py-3.5 px-4 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                            {formatDateTime(pay.created_at)}
                          </td>
                          <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                            {linkedInst ? (
                              <span className="font-mono font-medium text-slate-800 tabular-nums">
                                Installment #{linkedInst.seq}
                              </span>
                            ) : pay.installment_id ? (
                              <span className="text-slate-600">
                                Linked installment
                              </span>
                            ) : (
                              <div className="flex flex-col items-start gap-1">
                                <UnlinkedBadge />
                                {canAdminLinkPayment(pay.status) && (
                                  <button
                                    type="button"
                                    onClick={() => setLinkTarget(pay)}
                                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-900 hover:underline"
                                  >
                                    <Link2 className="w-3 h-3" />
                                    Link to installment
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <PaymentStatusBadge status={pay.status} />
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="flex items-center justify-end gap-2">
                              {pay.proof_path && (
                                <button
                                  type="button"
                                  onClick={() => setPreviewPayment(pay)}
                                  aria-label={`View proof for ${cand?.full_name ?? 'candidate'}`}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  View proof
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void handleConfirm(pay)}
                                disabled={isConfirming}
                                aria-label={`Confirm payment for ${cand?.full_name ?? 'candidate'}`}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors disabled:opacity-50 whitespace-nowrap"
                              >
                                <Check className="w-3.5 h-3.5" />
                                {isConfirming ? 'Confirming…' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setRejectTarget(pay)}
                                disabled={isConfirming}
                                aria-label={`Reject payment for ${cand?.full_name ?? 'candidate'}`}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 transition-colors disabled:opacity-50 whitespace-nowrap"
                              >
                                <X className="w-3.5 h-3.5" />
                                Reject
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Stacked Cards */}
              <div className="md:hidden divide-y divide-slate-200">
                {visiblePendingRows.map((pay) => {
                  const cand = extractJoinedCandidate(pay);
                  const isConfirming = confirmingId === pay.id;
                  const candInsts =
                    installmentsByCandidateId[pay.candidate_id] ?? [];
                  const linkedInst = pay.installment_id
                    ? candInsts.find((i) => i.id === pay.installment_id)
                    : undefined;

                  return (
                    <div key={pay.id} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => onSelectCandidate(pay.candidate_id)}
                            className="font-semibold text-sm text-slate-900 hover:text-blue-700 text-left block truncate"
                          >
                            {cand?.full_name || 'Unknown Candidate'}
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectCandidate(pay.candidate_id)}
                            className="font-mono text-xs text-blue-700 hover:underline tabular-nums mt-0.5 block"
                          >
                            {cand?.candidate_code || '—'}
                          </button>
                        </div>
                        <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums shrink-0">
                          {formatInr(pay.amount)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                        <span>Paid {formatDate(pay.paid_on)}</span>
                        <span className="font-mono text-slate-700 tabular-nums">
                          ID: {pay.reference || '—'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {linkedInst ? (
                          <span className="font-mono font-medium text-slate-800 tabular-nums">
                            Installment #{linkedInst.seq}
                          </span>
                        ) : pay.installment_id ? (
                          <span className="text-slate-600">Linked installment</span>
                        ) : (
                          <>
                            <UnlinkedBadge />
                            {canAdminLinkPayment(pay.status) && (
                              <button
                                type="button"
                                onClick={() => setLinkTarget(pay)}
                                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-900 hover:underline"
                              >
                                <Link2 className="w-3 h-3" />
                                Link to installment
                              </button>
                            )}
                          </>
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-2 pt-1">
                        {pay.proof_path ? (
                          <button
                            type="button"
                            onClick={() => setPreviewPayment(pay)}
                            className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                          >
                            <Eye className="w-3.5 h-3.5 shrink-0" />
                            View proof
                          </button>
                        ) : (
                          <span className="inline-flex items-center justify-center px-2.5 py-2 text-xs text-slate-400 bg-slate-50 border border-slate-200 rounded-lg">
                            No file
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleConfirm(pay)}
                          disabled={isConfirming}
                          className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5 shrink-0" />
                          {isConfirming ? '…' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setRejectTarget(pay)}
                          disabled={isConfirming}
                          className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 disabled:opacity-50"
                        >
                          <X className="w-3.5 h-3.5 shrink-0" />
                          Reject
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div
          id="panel-confirmed-payments"
          role="tabpanel"
          aria-labelledby="tab-confirmed-payments"
        >
          {visibleConfirmedRows.length === 0 ? (
            <EmptyState
              title={
                confirmedRows.length === 0
                  ? 'No confirmed payments yet'
                  : 'No confirmed payments match your search'
              }
              description={
                confirmedRows.length === 0
                  ? 'Confirmed candidate payments will appear here newest first.'
                  : 'Try clearing or adjusting your search query.'
              }
            />
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => handleConfirmedSort('candidate_code')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          Candidate
                          {renderConfirmedSortIcon('candidate_code')}
                        </button>
                      </th>
                      <th className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => handleConfirmedSort('paid_on')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          Paid Date
                          {renderConfirmedSortIcon('paid_on')}
                        </button>
                      </th>
                      <th className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleConfirmedSort('amount')}
                          className="inline-flex items-center gap-1 hover:text-slate-900 ml-auto"
                        >
                          Amount
                          {renderConfirmedSortIcon('amount')}
                        </button>
                      </th>
                      <th className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => handleConfirmedSort('reference')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          Transaction ID
                          {renderConfirmedSortIcon('reference')}
                        </button>
                      </th>
                      <th className="py-3 px-4">Installment</th>
                      <th className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => handleConfirmedSort('confirmed_at')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          Finance Email Status
                          {renderConfirmedSortIcon('confirmed_at')}
                        </button>
                      </th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {visibleConfirmedRows.map((pay) => {
                      const cand = extractJoinedCandidate(pay);
                      const emailStatus = financeEmailByPaymentId[pay.id];
                      const alreadyEmailed =
                        hasPaymentBeenEmailedToFinance(emailStatus);
                      const sendDisabled =
                        isFinanceEmailSendDisabled(emailStatus);
                      const candInsts =
                        installmentsByCandidateId[pay.candidate_id] ?? [];
                      const linkedInst = pay.installment_id
                        ? candInsts.find((i) => i.id === pay.installment_id)
                        : undefined;

                      return (
                        <tr
                          key={pay.id}
                          className="hover:bg-slate-50/80 transition-colors"
                        >
                          <td className="py-3.5 px-4">
                            <div className="flex flex-col">
                              <button
                                type="button"
                                onClick={() => onSelectCandidate(pay.candidate_id)}
                                className="font-semibold text-slate-900 hover:text-blue-700 text-left w-fit"
                              >
                                {cand?.full_name || 'Unknown Candidate'}
                              </button>
                              <button
                                type="button"
                                onClick={() => onSelectCandidate(pay.candidate_id)}
                                className="font-mono text-xs text-blue-700 hover:underline tabular-nums text-left w-fit mt-0.5"
                              >
                                {cand?.candidate_code || '—'}
                              </button>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                            {formatDate(pay.paid_on)}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono text-sm font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                            {formatInr(pay.amount)}
                          </td>
                          <td className="py-3.5 px-4 font-mono text-xs text-slate-700 tabular-nums">
                            {pay.reference || '—'}
                          </td>
                          <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                            {linkedInst ? (
                              <span className="font-mono font-medium text-slate-800 tabular-nums">
                                Installment #{linkedInst.seq}
                              </span>
                            ) : pay.installment_id ? (
                              <span className="text-slate-600">
                                Linked installment
                              </span>
                            ) : (
                              <div className="flex flex-col items-start gap-1">
                                <UnlinkedBadge />
                                {canAdminLinkPayment(pay.status) && (
                                  <button
                                    type="button"
                                    onClick={() => setLinkTarget(pay)}
                                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-900 hover:underline"
                                  >
                                    <Link2 className="w-3 h-3" />
                                    Link to installment
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-4 max-w-xs">
                            <PaymentFinanceEmailBadge status={emailStatus} />
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="flex items-center justify-end gap-2">
                              {pay.proof_path && (
                                <button
                                  type="button"
                                  onClick={() => setPreviewPayment(pay)}
                                  aria-label={`View proof for ${cand?.full_name ?? 'candidate'}`}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  View proof
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={sendDisabled}
                                onClick={() =>
                                  openEmailFinanceFlow(pay, emailStatus)
                                }
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors disabled:opacity-45 whitespace-nowrap"
                              >
                                <Mail className="w-3.5 h-3.5" />
                                {alreadyEmailed
                                  ? 'Send again'
                                  : 'Email finance team'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Stacked Cards */}
              <div className="md:hidden divide-y divide-slate-200">
                {visibleConfirmedRows.map((pay) => {
                  const cand = extractJoinedCandidate(pay);
                  const emailStatus = financeEmailByPaymentId[pay.id];
                  const alreadyEmailed =
                    hasPaymentBeenEmailedToFinance(emailStatus);
                  const sendDisabled = isFinanceEmailSendDisabled(emailStatus);
                  const candInsts =
                    installmentsByCandidateId[pay.candidate_id] ?? [];
                  const linkedInst = pay.installment_id
                    ? candInsts.find((i) => i.id === pay.installment_id)
                    : undefined;

                  return (
                    <div key={pay.id} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => onSelectCandidate(pay.candidate_id)}
                            className="font-semibold text-sm text-slate-900 hover:text-blue-700 text-left block truncate"
                          >
                            {cand?.full_name || 'Unknown Candidate'}
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectCandidate(pay.candidate_id)}
                            className="font-mono text-xs text-blue-700 hover:underline tabular-nums mt-0.5 block"
                          >
                            {cand?.candidate_code || '—'}
                          </button>
                        </div>
                        <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums shrink-0">
                          {formatInr(pay.amount)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                        <span>Paid {formatDate(pay.paid_on)}</span>
                        <span className="font-mono text-slate-700 tabular-nums">
                          ID: {pay.reference || '—'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {linkedInst ? (
                          <span className="font-mono font-medium text-slate-800 tabular-nums">
                            Installment #{linkedInst.seq}
                          </span>
                        ) : pay.installment_id ? (
                          <span className="text-slate-600">Linked installment</span>
                        ) : (
                          <>
                            <UnlinkedBadge />
                            {canAdminLinkPayment(pay.status) && (
                              <button
                                type="button"
                                onClick={() => setLinkTarget(pay)}
                                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-900 hover:underline"
                              >
                                <Link2 className="w-3 h-3" />
                                Link to installment
                              </button>
                            )}
                          </>
                        )}
                      </div>

                      {emailStatus && (
                        <div>
                          <PaymentFinanceEmailBadge status={emailStatus} />
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {pay.proof_path && (
                          <button
                            type="button"
                            onClick={() => setPreviewPayment(pay)}
                            className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                          >
                            <Eye className="w-3.5 h-3.5 shrink-0" />
                            View proof
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={sendDisabled}
                          onClick={() => openEmailFinanceFlow(pay, emailStatus)}
                          className="min-h-[38px] flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-45 whitespace-nowrap"
                        >
                          <Mail className="w-3.5 h-3.5 shrink-0" />
                          {alreadyEmailed ? 'Send again' : 'Email finance team'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 60-Second Signed URL Proof Preview */}
      <DocumentPreviewModal
        open={Boolean(previewPayment)}
        storagePath={previewPayment?.proof_path ?? null}
        title={
          previewPayment
            ? `Payment Proof · ${formatInr(previewPayment.amount)}`
            : 'Payment Proof'
        }
        subtitle={
          previewCandidate
            ? `${previewCandidate.full_name} (${previewCandidate.candidate_code})${
                previewPayment?.reference
                  ? ` · Ref: ${previewPayment.reference}`
                  : ''
              }`
            : undefined
        }
        onClose={() => setPreviewPayment(null)}
      />

      {/* Reject Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(rejectTarget)}
        onClose={() => !rejecting && setRejectTarget(null)}
        onConfirm={() => void handleConfirmReject()}
        loading={rejecting}
        title="Reject pending payment?"
        message={
          rejectTarget
            ? `Reject the payment of ${formatInr(rejectTarget.amount)}${
                rejectCandidate
                  ? ` from ${rejectCandidate.full_name} (${rejectCandidate.candidate_code})`
                  : ''
              } (Ref: ${rejectTarget.reference || '—'})?`
            : ''
        }
        confirmLabel="Reject Payment"
        tone="danger"
      />

      {/* Resend Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(resendConfirmTarget)}
        onClose={() => setResendConfirmTarget(null)}
        onConfirm={() => {
          if (!resendConfirmTarget) return;
          const nextTarget = resendConfirmTarget.target;
          setResendConfirmTarget(null);
          setEmailModalState({ target: nextTarget, isResend: true });
        }}
        title="Send finance email again?"
        message={
          resendConfirmTarget
            ? `This payment (${formatInr(resendConfirmTarget.target.amount)}) was already emailed to the finance team${
                resendConfirmTarget.lastSentAt
                  ? ` on ${formatTimestampDateIst(resendConfirmTarget.lastSentAt)}`
                  : ''
              }. Do you want to send it again?`
            : ''
        }
        confirmLabel="Continue"
      />

      {/* Email Finance Team Modal */}
      <EmailFinanceModal
        target={emailModalState?.target ?? null}
        isResend={emailModalState?.isResend ?? false}
        onClose={() => setEmailModalState(null)}
        onQueued={async (message) => {
          setActionFeedback({ type: 'success', message });
          setToast({ message, emailTarget: null });
          await loadPayments(false);
        }}
      />

      {/* Link Unlinked Payment to Installment Modal */}
      <LinkInstallmentModal
        open={Boolean(linkTarget)}
        payment={linkTarget}
        candidateLabel={(() => {
          if (!linkTarget) return undefined;
          const cand = extractJoinedCandidate(linkTarget);
          return cand ? `${cand.full_name} (${cand.candidate_code})` : undefined;
        })()}
        installments={
          linkTarget
            ? installmentsByCandidateId[linkTarget.candidate_id] ?? []
            : []
        }
        onClose={() => setLinkTarget(null)}
        onLinked={async (seq) => {
          const targetAmt = linkTarget?.amount ?? 0;
          const cand = linkTarget ? extractJoinedCandidate(linkTarget) : null;
          setLinkTarget(null);
          setActionFeedback({
            type: 'success',
            message: `Linked payment of ${formatInr(targetAmt)}${
              cand ? ` for ${cand.full_name} (${cand.candidate_code})` : ''
            } to Installment #${seq}.`,
          });
          await loadPayments(false);
        }}
      />

      {/* Warning when confirming an unlinked payment if candidate has installments */}
      <UnlinkedConfirmWarningModal
        open={Boolean(unlinkedConfirmTarget)}
        payment={unlinkedConfirmTarget}
        candidateLabel={(() => {
          if (!unlinkedConfirmTarget) return undefined;
          const cand = extractJoinedCandidate(unlinkedConfirmTarget);
          return cand ? `${cand.full_name} (${cand.candidate_code})` : undefined;
        })()}
        confirming={
          Boolean(unlinkedConfirmTarget) &&
          confirmingId === unlinkedConfirmTarget?.id
        }
        onClose={() => setUnlinkedConfirmTarget(null)}
        onLinkNow={() => {
          if (!unlinkedConfirmTarget) return;
          const target = unlinkedConfirmTarget;
          setUnlinkedConfirmTarget(null);
          setLinkTarget(target);
        }}
        onConfirmAnyway={() => {
          if (!unlinkedConfirmTarget) return;
          void executeConfirm(unlinkedConfirmTarget);
        }}
      />

      {/* Bottom-right Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 max-w-md p-4 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl shadow-lg flex flex-wrap items-center gap-3"
        >
          <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
          <p className="text-xs font-semibold leading-snug flex-1 min-w-[180px]">
            {toast.message}
          </p>
          {toast.emailTarget && (
            <button
              type="button"
              onClick={() => {
                const target = toast.emailTarget!;
                setToast(null);
                setEmailModalState({ target, isResend: false });
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Mail className="w-3.5 h-3.5" />
              Email finance team
            </button>
          )}
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Close notification"
            className="p-1 opacity-75 hover:opacity-100 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
