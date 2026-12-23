import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Info,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import type {
  Batch,
  BatchTopic,
  ClassSession,
  Module,
  SmeBatchCandidate,
  SortDirection,
  TimetableSlot,
} from '../../types/database';
import {
  buildSessionPayload,
  buildTimetableSlotPayload,
  computeTopicsProgress,
  DAYS_OF_WEEK,
  filterAndSortRows,
  filterPendingBatchTopics,
  formatCandidateStatusLabel,
  formatDate,
  formatDbError,
  formatDurationMinutes,
  formatTicketDateTime,
  formatTimeRange12h,
  getAutoFilledSessionTopicText,
  getDayOfWeekLabel,
  normalizeTimeInput,
  normalizeTimetableStatus,
  sanitizeStoredSmeBatchTab,
  sortBatchTopics,
  sortSessionsNewestFirst,
} from '../../utils/domain';
import {
  clearSessionDraft,
  readSessionDraft,
  writeSessionDraft,
} from '../../utils/formDraft';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Modal } from '../ui/Modal';
import {
  EmptyState,
  ErrorState,
  SortableHeader,
  TableSkeleton,
} from '../ui/States';
import {
  TimetableStatusBadge,
  WeeklyTimetableList,
} from '../ui/TimetableWidgets';

type SmeBatchTab = 'candidates' | 'timetable' | 'sessions' | 'topics';
type CandidateSortField = 'candidate_code' | 'full_name' | 'status';

interface SmeBatchDetailViewProps {
  batchId: string;
  userId: string;
  onBack: () => void;
  onBatchCodeLoaded?: (batchCode: string) => void;
}

const CANDIDATE_STATUS_STYLES: Record<SmeBatchCandidate['status'], string> = {
  enrolled: 'text-amber-700',
  in_training: 'text-emerald-700',
  certified: 'text-blue-700',
  dropped: 'text-red-700',
};

function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

interface SmeSlotDraft {
  open: boolean;
  editingSlotId: string | null;
  day: number;
  start: string;
  end: string;
  link: string;
}

interface SmeLogSessionDraft {
  date: string;
  duration: string;
  topic: string;
  batchTopicId?: string;
}

interface SmeEditSessionDraft {
  editingSessionId: string;
  date: string;
  duration: string;
  topic: string;
  batchTopicId?: string;
}

export function SmeBatchDetailView({
  batchId,
  userId,
  onBack,
  onBatchCodeLoaded,
}: SmeBatchDetailViewProps) {
  const tabStorageKey = `de_sme_batch_tab_${batchId}`;
  const slotDraftKey = `de_draft_sme_slot_${batchId}`;
  const logSessionDraftKey = `de_draft_sme_log_session_${batchId}`;
  const editSessionDraftKey = `de_draft_sme_edit_session_${batchId}`;

  const [activeTab, setActiveTab] = useState<SmeBatchTab>(
    () => sanitizeStoredSmeBatchTab(readSessionDraft<string>(tabStorageKey)) ?? 'timetable',
  );

  const [batch, setBatch] = useState<Batch | null>(null);
  const [moduleInfo, setModuleInfo] = useState<Module | null>(null);
  const [candidates, setCandidates] = useState<SmeBatchCandidate[]>([]);
  const [slots, setSlots] = useState<TimetableSlot[]>([]);
  const [sessions, setSessions] = useState<ClassSession[]>([]);
  const [batchTopics, setBatchTopics] = useState<BatchTopic[]>([]);
  const [topicsError, setTopicsError] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Candidates search & sort
  const [candSearch, setCandSearch] = useState('');
  const [candSort, setCandSort] = useState<{
    field: CandidateSortField;
    dir: SortDirection;
  }>({ field: 'candidate_code', dir: 'asc' });

  // Timetable feedback & modals
  const [timetableFeedback, setTimetableFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const initialSlotDraft = useRef<SmeSlotDraft | null>(
    readSessionDraft<SmeSlotDraft>(slotDraftKey),
  );
  const [slotModalOpen, setSlotModalOpen] = useState(
    () => Boolean(initialSlotDraft.current?.open),
  );
  const [editingSlotId, setEditingSlotId] = useState<string | null>(
    () => initialSlotDraft.current?.editingSlotId ?? null,
  );
  const [slotDayInput, setSlotDayInput] = useState<number>(
    () => initialSlotDraft.current?.day ?? 1,
  );
  const [slotStartInput, setSlotStartInput] = useState(
    () => initialSlotDraft.current?.start ?? '18:30',
  );
  const [slotEndInput, setSlotEndInput] = useState(
    () => initialSlotDraft.current?.end ?? '20:00',
  );
  const [slotLinkInput, setSlotLinkInput] = useState(
    () => initialSlotDraft.current?.link ?? '',
  );
  const [slotModalError, setSlotModalError] = useState<string | null>(null);
  const [slotSaving, setSlotSaving] = useState(false);

  const [slotToDelete, setSlotToDelete] = useState<TimetableSlot | null>(null);
  const [slotDeleting, setSlotDeleting] = useState(false);

  // Finalise & Opt-out RPC confirmation dialogs
  const [confirmFinaliseOpen, setConfirmFinaliseOpen] = useState(false);
  const [finalising, setFinalising] = useState(false);

  const [confirmOptOutOpen, setConfirmOptOutOpen] = useState(false);
  const [optingOut, setOptingOut] = useState(false);

  // Sessions form, edit modal & delete confirmation
  const initialLogDraft = useRef<SmeLogSessionDraft | null>(
    readSessionDraft<SmeLogSessionDraft>(logSessionDraftKey),
  );
  const [logDateInput, setLogDateInput] = useState(
    () => initialLogDraft.current?.date || getTodayIsoDate(),
  );
  const [logDurationInput, setLogDurationInput] = useState(
    () => initialLogDraft.current?.duration ?? '90',
  );
  const [logTopicInput, setLogTopicInput] = useState(
    () => initialLogDraft.current?.topic ?? '',
  );
  const [logBatchTopicId, setLogBatchTopicId] = useState(
    () => initialLogDraft.current?.batchTopicId ?? '',
  );
  const [loggingSession, setLoggingSession] = useState(false);
  const [sessionFeedback, setSessionFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const initialEditSessDraft = useRef<SmeEditSessionDraft | null>(
    readSessionDraft<SmeEditSessionDraft>(editSessionDraftKey),
  );
  const [editingSessionId, setEditingSessionId] = useState<string | null>(
    () => initialEditSessDraft.current?.editingSessionId ?? null,
  );
  const [editSessDateInput, setEditSessDateInput] = useState(
    () => initialEditSessDraft.current?.date ?? '',
  );
  const [editSessDurationInput, setEditSessDurationInput] = useState(
    () => initialEditSessDraft.current?.duration ?? '',
  );
  const [editSessTopicInput, setEditSessTopicInput] = useState(
    () => initialEditSessDraft.current?.topic ?? '',
  );
  const [editSessBatchTopicId, setEditSessBatchTopicId] = useState(
    () => initialEditSessDraft.current?.batchTopicId ?? '',
  );
  const [editSessError, setEditSessError] = useState<string | null>(null);
  const [editSessSaving, setEditSessSaving] = useState(false);

  const [sessionToDelete, setSessionToDelete] = useState<ClassSession | null>(
    null,
  );
  const [sessionDeleting, setSessionDeleting] = useState(false);

  // Topics tab actions
  const [topicToComplete, setTopicToComplete] = useState<BatchTopic | null>(
    null,
  );
  const [topicActionBusyId, setTopicActionBusyId] = useState<string | null>(
    null,
  );
  const [topicFeedback, setTopicFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const onBatchCodeLoadedRef = useRef(onBatchCodeLoaded);
  onBatchCodeLoadedRef.current = onBatchCodeLoaded;

  const editingSlot = useMemo(
    () =>
      editingSlotId
        ? slots.find((s) => s.id === editingSlotId) ?? null
        : null,
    [slots, editingSlotId],
  );

  const editingSession = useMemo(
    () =>
      editingSessionId
        ? sessions.find((s) => s.id === editingSessionId) ?? null
        : null,
    [sessions, editingSessionId],
  );

  useEffect(() => {
    writeSessionDraft(tabStorageKey, activeTab);
  }, [tabStorageKey, activeTab]);

  useEffect(() => {
    if (slotModalOpen) {
      writeSessionDraft<SmeSlotDraft>(slotDraftKey, {
        open: true,
        editingSlotId,
        day: slotDayInput,
        start: slotStartInput,
        end: slotEndInput,
        link: slotLinkInput,
      });
    } else {
      clearSessionDraft(slotDraftKey);
    }
  }, [
    slotDraftKey,
    slotModalOpen,
    editingSlotId,
    slotDayInput,
    slotStartInput,
    slotEndInput,
    slotLinkInput,
  ]);

  useEffect(() => {
    writeSessionDraft<SmeLogSessionDraft>(logSessionDraftKey, {
      date: logDateInput,
      duration: logDurationInput,
      topic: logTopicInput,
      batchTopicId: logBatchTopicId,
    });
  }, [
    logSessionDraftKey,
    logDateInput,
    logDurationInput,
    logTopicInput,
    logBatchTopicId,
  ]);

  useEffect(() => {
    if (editingSessionId) {
      writeSessionDraft<SmeEditSessionDraft>(editSessionDraftKey, {
        editingSessionId,
        date: editSessDateInput,
        duration: editSessDurationInput,
        topic: editSessTopicInput,
        batchTopicId: editSessBatchTopicId,
      });
    } else {
      clearSessionDraft(editSessionDraftKey);
    }
  }, [
    editSessionDraftKey,
    editingSessionId,
    editSessDateInput,
    editSessDurationInput,
    editSessTopicInput,
    editSessBatchTopicId,
  ]);

  const loadBatchWorkspace = useCallback(
    async (showSkeleton = true) => {
      const client = supabase;
      if (!client) return;

      if (showSkeleton) setLoading(true);
      setError(null);

      const { data: batchData, error: batchErr } = await client
        .from('batches')
        .select(
          'id, batch_code, module_id, mode, start_date, end_date, location, timetable_status, timetable_finalised_at',
        )
        .eq('id', batchId)
        .maybeSingle();

      if (batchErr || !batchData) {
        setError(formatDbError(batchErr ?? 'Batch not found.'));
        setLoading(false);
        return;
      }

      const loadedBatch = batchData as Batch;
      setBatch(loadedBatch);
      onBatchCodeLoadedRef.current?.(loadedBatch.batch_code);

      // Strictly query candidates(id, candidate_code, full_name, status, batch_id) ONLY — never fees, PAN, or documents
      const [modRes, candRes, slotsRes, sessionsRes, topicsRes] =
        await Promise.all([
          client
            .from('modules')
            .select('id, code, name, active')
            .eq('id', loadedBatch.module_id)
            .maybeSingle(),
          client
            .from('candidates')
            .select('id, candidate_code, full_name, status, batch_id')
            .eq('batch_id', batchId)
            .order('candidate_code', { ascending: true }),
          client
            .from('timetable_slots')
            .select(
              'id, batch_id, sme_id, day_of_week, start_time, end_time, meeting_link',
            )
            .eq('batch_id', batchId)
            .order('day_of_week', { ascending: true })
            .order('start_time', { ascending: true }),
          client
            .from('sessions')
            .select(
              'id, batch_id, sme_id, session_date, duration_minutes, topic, batch_topic_id',
            )
            .eq('batch_id', batchId)
            .order('session_date', { ascending: false }),
          client
            .from('v_batch_topics')
            .select(
              'id, batch_id, module_topic_id, title, position, status, completed_at, completed_by_name, doubts_until, doubts_open, can_undo',
            )
            .eq('batch_id', batchId)
            .order('position', { ascending: true }),
        ]);

      const fatalErr = candRes.error || slotsRes.error || sessionsRes.error;
      if (fatalErr) {
        setError(formatDbError(fatalErr));
        setLoading(false);
        return;
      }

      setModuleInfo(
        modRes.error ? null : ((modRes.data as Module | null) ?? null),
      );
      setCandidates((candRes.data as SmeBatchCandidate[]) ?? []);
      setSlots((slotsRes.data as TimetableSlot[]) ?? []);
      setSessions(
        sortSessionsNewestFirst((sessionsRes.data as ClassSession[]) ?? []),
      );
      if (topicsRes.error) {
        setTopicsError(formatDbError(topicsRes.error));
        setBatchTopics([]);
      } else {
        setTopicsError(null);
        setBatchTopics(sortBatchTopics((topicsRes.data as BatchTopic[]) ?? []));
      }
      setLoading(false);
    },
    [batchId],
  );

  useEffect(() => {
    void loadBatchWorkspace(true);
  }, [loadBatchWorkspace]);

  const normalizedStatus = normalizeTimetableStatus(batch?.timetable_status);
  const topicsProgress = useMemo(
    () => computeTopicsProgress(batchTopics),
    [batchTopics],
  );
  const pendingTopics = useMemo(
    () => filterPendingBatchTopics(batchTopics),
    [batchTopics],
  );

  const visibleCandidates = useMemo(
    () =>
      filterAndSortRows(
        candidates,
        candSearch,
        (c) => [c.candidate_code, c.full_name, c.status],
        (c) => {
          if (candSort.field === 'candidate_code') return c.candidate_code;
          if (candSort.field === 'full_name') return c.full_name;
          return c.status;
        },
        candSort.dir,
      ),
    [candidates, candSearch, candSort],
  );

  const handleCandidateSort = (field: CandidateSortField) => {
    setCandSort((prev) => ({
      field,
      dir: prev.field === field && prev.dir === 'asc' ? 'desc' : 'asc',
    }));
  };

  // --- Timetable Slot Handlers ---
  const openAddSlotModal = (defaultDay = 1) => {
    setEditingSlotId(null);
    setSlotDayInput(defaultDay);
    setSlotStartInput('18:30');
    setSlotEndInput('20:00');
    setSlotLinkInput('');
    setSlotModalError(null);
    setSlotModalOpen(true);
  };

  const openEditSlotModal = (slot: TimetableSlot) => {
    setEditingSlotId(slot.id);
    setSlotDayInput(Number(slot.day_of_week) || 1);
    setSlotStartInput(normalizeTimeInput(slot.start_time) || '18:30');
    setSlotEndInput(normalizeTimeInput(slot.end_time) || '20:00');
    setSlotLinkInput(slot.meeting_link ?? '');
    setSlotModalError(null);
    setSlotModalOpen(true);
  };

  const closeSlotModal = () => {
    setSlotModalOpen(false);
    setEditingSlotId(null);
    clearSessionDraft(slotDraftKey);
  };

  const handleSaveSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    const client = supabase;
    if (!client) return;

    const check = buildTimetableSlotPayload(batchId, userId, {
      day_of_week: slotDayInput,
      start_time: slotStartInput,
      end_time: slotEndInput,
      meeting_link: slotLinkInput,
    });

    if (!check.ok) {
      setSlotModalError(check.error);
      return;
    }

    setSlotSaving(true);
    setSlotModalError(null);
    setTimetableFeedback(null);

    if (editingSlotId) {
      const { error: updateErr } = await client
        .from('timetable_slots')
        .update({
          sme_id: check.payload.sme_id,
          day_of_week: check.payload.day_of_week,
          start_time: check.payload.start_time,
          end_time: check.payload.end_time,
          meeting_link: check.payload.meeting_link,
        })
        .eq('id', editingSlotId);

      if (updateErr) {
        setSlotSaving(false);
        setSlotModalError(formatDbError(updateErr));
        return;
      }

      await loadBatchWorkspace(false);
      setSlotSaving(false);
      closeSlotModal();
      setTimetableFeedback({
        type: 'success',
        message: `${getDayOfWeekLabel(check.payload.day_of_week)} slot (${formatTimeRange12h(
          check.payload.start_time,
          check.payload.end_time,
        )}) updated.`,
      });
    } else {
      const { error: insertErr } = await client
        .from('timetable_slots')
        .insert(check.payload);

      if (insertErr) {
        setSlotSaving(false);
        setSlotModalError(formatDbError(insertErr));
        return;
      }

      await loadBatchWorkspace(false);
      setSlotSaving(false);
      closeSlotModal();
      setTimetableFeedback({
        type: 'success',
        message: `Added ${getDayOfWeekLabel(check.payload.day_of_week)} slot (${formatTimeRange12h(
          check.payload.start_time,
          check.payload.end_time,
        )}).`,
      });
    }
  };

  const handleConfirmDeleteSlot = async () => {
    const client = supabase;
    if (!client || !slotToDelete) return;

    setSlotDeleting(true);
    setTimetableFeedback(null);

    const targetLabel = `${getDayOfWeekLabel(slotToDelete.day_of_week)} (${formatTimeRange12h(
      slotToDelete.start_time,
      slotToDelete.end_time,
    )})`;

    const { error: delErr } = await client
      .from('timetable_slots')
      .delete()
      .eq('id', slotToDelete.id);

    if (delErr) {
      setSlotDeleting(false);
      setSlotToDelete(null);
      setTimetableFeedback({
        type: 'error',
        message: formatDbError(delErr),
      });
      return;
    }

    await loadBatchWorkspace(false);
    setSlotDeleting(false);
    setSlotToDelete(null);
    setTimetableFeedback({
      type: 'success',
      message: `Removed ${targetLabel} slot.`,
    });
  };

  // --- RPC Handlers (Never update batches.timetable_status directly!) ---
  const handleConfirmFinalise = async () => {
    const client = supabase;
    if (!client) return;

    setFinalising(true);
    setTimetableFeedback(null);

    const { error: rpcErr } = await client.rpc('finalise_timetable', {
      p_batch: batchId,
    });

    if (rpcErr) {
      setFinalising(false);
      setConfirmFinaliseOpen(false);
      setTimetableFeedback({
        type: 'error',
        message: formatDbError(rpcErr),
      });
      return;
    }

    await loadBatchWorkspace(false);
    setFinalising(false);
    setConfirmFinaliseOpen(false);
    setTimetableFeedback({
      type: 'success',
      message:
        'Timetable finalised and published. Candidates in this batch can now view class times and join links.',
    });
  };

  const handleConfirmOptOut = async () => {
    const client = supabase;
    if (!client) return;

    setOptingOut(true);
    setTimetableFeedback(null);

    const { error: rpcErr } = await client.rpc('opt_out_timetable', {
      p_batch: batchId,
    });

    if (rpcErr) {
      setOptingOut(false);
      setConfirmOptOutOpen(false);
      setTimetableFeedback({
        type: 'error',
        message: formatDbError(rpcErr),
      });
      return;
    }

    await loadBatchWorkspace(false);
    setOptingOut(false);
    setConfirmOptOutOpen(false);
    setTimetableFeedback({
      type: 'success',
      message:
        'Marked this batch as opted out of a fixed timetable. Candidates will be informed accordingly.',
    });
  };

  // --- Sessions Handlers ---
  const handleSelectLogBatchTopic = (nextTopicId: string) => {
    setLogBatchTopicId(nextTopicId);
    if (nextTopicId) {
      setLogTopicInput((prev) =>
        getAutoFilledSessionTopicText(prev, nextTopicId, batchTopics),
      );
    }
  };

  const handleSelectEditBatchTopic = (nextTopicId: string) => {
    setEditSessBatchTopicId(nextTopicId);
    if (nextTopicId) {
      setEditSessTopicInput((prev) =>
        getAutoFilledSessionTopicText(prev, nextTopicId, batchTopics),
      );
    }
  };

  const handleLogSession = async (e: React.FormEvent) => {
    e.preventDefault();
    const client = supabase;
    if (!client) return;

    const check = buildSessionPayload(batchId, userId, {
      session_date: logDateInput,
      duration_minutes: logDurationInput,
      topic: logTopicInput,
      batch_topic_id: logBatchTopicId || undefined,
    });

    if (!check.ok) {
      setSessionFeedback({ type: 'error', message: check.error });
      return;
    }

    setLoggingSession(true);
    setSessionFeedback(null);

    const { error: insertErr } = await client
      .from('sessions')
      .insert(check.payload);

    if (insertErr) {
      setLoggingSession(false);
      setSessionFeedback({
        type: 'error',
        message: formatDbError(insertErr),
      });
      return;
    }

    await loadBatchWorkspace(false);
    setLoggingSession(false);
    setLogTopicInput('');
    setLogBatchTopicId('');
    setSessionFeedback({
      type: 'success',
      message: `Logged session "${check.payload.topic}" (${formatDurationMinutes(
        check.payload.duration_minutes,
      )}).`,
    });
  };

  const openEditSessionModal = (sess: ClassSession) => {
    setEditingSessionId(sess.id);
    setEditSessDateInput(sess.session_date);
    setEditSessDurationInput(String(sess.duration_minutes));
    setEditSessTopicInput(sess.topic);
    setEditSessBatchTopicId('');
    setEditSessError(null);
  };

  const closeEditSessionModal = () => {
    setEditingSessionId(null);
    setEditSessBatchTopicId('');
    clearSessionDraft(editSessionDraftKey);
  };

  const handleSaveEditedSession = async (e: React.FormEvent) => {
    e.preventDefault();
    const client = supabase;
    if (!client || !editingSessionId) return;

    const canAssignTopic =
      Boolean(editingSession && !editingSession.batch_topic_id) &&
      Boolean(editSessBatchTopicId);

    const check = buildSessionPayload(batchId, userId, {
      session_date: editSessDateInput,
      duration_minutes: editSessDurationInput,
      topic: editSessTopicInput,
      batch_topic_id: canAssignTopic ? editSessBatchTopicId : undefined,
    });

    if (!check.ok) {
      setEditSessError(check.error);
      return;
    }

    setEditSessSaving(true);
    setEditSessError(null);
    setSessionFeedback(null);

    const updateFields: {
      session_date: string;
      duration_minutes: number;
      topic: string;
      batch_topic_id?: string;
    } = {
      session_date: check.payload.session_date,
      duration_minutes: check.payload.duration_minutes,
      topic: check.payload.topic,
    };
    if (canAssignTopic && check.payload.batch_topic_id) {
      updateFields.batch_topic_id = check.payload.batch_topic_id;
    }

    const { error: updateErr } = await client
      .from('sessions')
      .update(updateFields)
      .eq('id', editingSessionId)
      .eq('sme_id', userId);

    if (updateErr) {
      setEditSessSaving(false);
      setEditSessError(formatDbError(updateErr));
      return;
    }

    await loadBatchWorkspace(false);
    setEditSessSaving(false);
    closeEditSessionModal();
    setSessionFeedback({
      type: 'success',
      message: `Updated session "${check.payload.topic}".`,
    });
  };

  const handleConfirmCompleteTopic = async () => {
    const client = supabase;
    if (!client || !topicToComplete) return;

    setTopicActionBusyId(topicToComplete.id);
    setTopicFeedback(null);

    const target = topicToComplete;
    const { error: rpcErr } = await client.rpc('set_topic_completed', {
      p_topic: target.id,
      p_done: true,
    });

    if (rpcErr) {
      setTopicActionBusyId(null);
      setTopicToComplete(null);
      setTopicFeedback({
        type: 'error',
        message: formatDbError(rpcErr),
      });
      return;
    }

    await loadBatchWorkspace(false);
    setTopicActionBusyId(null);
    setTopicToComplete(null);
    setTopicFeedback({
      type: 'success',
      message: `Marked "${target.title}" as completed.`,
    });
  };

  const handleUndoTopicCompletion = async (topic: BatchTopic) => {
    const client = supabase;
    if (!client) return;

    setTopicActionBusyId(topic.id);
    setTopicFeedback(null);

    const { error: rpcErr } = await client.rpc('set_topic_completed', {
      p_topic: topic.id,
      p_done: false,
    });

    if (rpcErr) {
      setTopicActionBusyId(null);
      setTopicFeedback({
        type: 'error',
        message: formatDbError(rpcErr),
      });
      return;
    }

    await loadBatchWorkspace(false);
    setTopicActionBusyId(null);
    setTopicFeedback({
      type: 'success',
      message: `Reverted "${topic.title}" to pending.`,
    });
  };

  const handleConfirmDeleteSession = async () => {
    const client = supabase;
    if (!client || !sessionToDelete) return;

    setSessionDeleting(true);
    setSessionFeedback(null);

    const targetTopic = sessionToDelete.topic;
    const { error: delErr } = await client
      .from('sessions')
      .delete()
      .eq('id', sessionToDelete.id)
      .eq('sme_id', userId);

    if (delErr) {
      setSessionDeleting(false);
      setSessionToDelete(null);
      setSessionFeedback({
        type: 'error',
        message: formatDbError(delErr),
      });
      return;
    }

    await loadBatchWorkspace(false);
    setSessionDeleting(false);
    setSessionToDelete(null);
    setSessionFeedback({
      type: 'success',
      message: `Deleted session "${targetTopic}".`,
    });
  };

  if (loading) {
    return <TableSkeleton rows={5} columns={4} />;
  }

  if (error || !batch) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to My Batches
        </button>
        <ErrorState
          title="Could not load batch workspace"
          message={error ?? 'Batch not found.'}
          onRetry={() => void loadBatchWorkspace(true)}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Back link & Batch Header */}
      <div className="space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to My Batches
        </button>

        <div className="p-6 bg-white border border-slate-200 rounded-xl">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="font-mono text-xs font-semibold text-blue-700 tabular-nums">
                {batch.batch_code}
              </p>
              <h1 className="mt-1 text-2xl font-semibold text-slate-900 tracking-tight">
                {moduleInfo
                  ? `${moduleInfo.name} (${moduleInfo.code})`
                  : batch.batch_code}
              </h1>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                <span className="capitalize">{batch.mode} delivery</span>
                {batch.mode === 'offline' && batch.location && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{batch.location}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Starts {formatDate(batch.start_date)}
                </span>
                {batch.end_date && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      Ends {formatDate(batch.end_date)}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="self-start">
              <TimetableStatusBadge status={batch.timetable_status} />
            </div>
          </div>
        </div>
      </div>

      {/* Four Tabs: Candidates, Timetable, Sessions, Topics */}
      <div className="border-b border-slate-200 overflow-x-auto">
        <div
          role="tablist"
          aria-label="Batch sections"
          className="flex items-center gap-6 min-w-max"
        >
          {(
            [
              {
                id: 'candidates',
                label: `Candidates (${candidates.length})`,
              },
              {
                id: 'timetable',
                label: `Timetable (${slots.length})`,
              },
              {
                id: 'sessions',
                label: `Sessions (${sessions.length})`,
              },
              {
                id: 'topics',
                label: `Topics (${batchTopics.length})`,
              },
            ] as const
          ).map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                id={`sme-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-controls={`sme-panel-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`py-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'border-blue-700 text-blue-700'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: CANDIDATES (Read-only from candidates table: candidate_code, full_name, status ONLY) */}
      {activeTab === 'candidates' && (
        <section
          id="sme-panel-candidates"
          role="tabpanel"
          aria-labelledby="sme-tab-candidates"
          className="space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Enrolled Candidates
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Read-only roster for {batch.batch_code}.
              </p>
            </div>

            {candidates.length > 0 && (
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  aria-label="Search batch candidates"
                  value={candSearch}
                  onChange={(e) => setCandSearch(e.target.value)}
                  placeholder="Search code, name, status…"
                  className="w-full pl-9 pr-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
                />
              </div>
            )}
          </div>

          {visibleCandidates.length === 0 ? (
            <EmptyState
              title={
                candidates.length === 0
                  ? 'No candidates assigned to this batch yet'
                  : 'No candidates match your search'
              }
              description={
                candidates.length === 0
                  ? 'Candidates enrolled into this batch by the institute will appear here.'
                  : 'Try adjusting your search query.'
              }
            />
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-sm border-collapse">
                  <thead className="bg-slate-50/80 border-b border-slate-200">
                    <tr>
                      <SortableHeader
                        label="Candidate Code"
                        field="candidate_code"
                        activeField={candSort.field}
                        direction={candSort.dir}
                        onSort={handleCandidateSort}
                      />
                      <SortableHeader
                        label="Full Name"
                        field="full_name"
                        activeField={candSort.field}
                        direction={candSort.dir}
                        onSort={handleCandidateSort}
                      />
                      <SortableHeader
                        label="Status"
                        field="status"
                        activeField={candSort.field}
                        direction={candSort.dir}
                        onSort={handleCandidateSort}
                      />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleCandidates.map((cand) => (
                      <tr
                        key={cand.id}
                        className="hover:bg-slate-50/70 transition-colors"
                      >
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          {cand.candidate_code}
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-900">
                          {cand.full_name}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span
                            className={`text-xs font-medium ${
                              CANDIDATE_STATUS_STYLES[cand.status]
                            }`}
                          >
                            {formatCandidateStatusLabel(cand.status)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Stacked Cards */}
              <div className="sm:hidden divide-y divide-slate-100">
                {visibleCandidates.map((cand) => (
                  <div
                    key={cand.id}
                    className="p-4 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-sm text-slate-900 truncate">
                        {cand.full_name}
                      </p>
                      <p className="font-mono text-xs text-slate-500 tabular-nums mt-0.5">
                        {cand.candidate_code}
                      </p>
                    </div>
                    <span
                      className={`text-xs font-medium shrink-0 ${
                        CANDIDATE_STATUS_STYLES[cand.status]
                      }`}
                    >
                      {formatCandidateStatusLabel(cand.status)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB 2: TIMETABLE */}
      {activeTab === 'timetable' && (
        <section
          id="sme-panel-timetable"
          role="tabpanel"
          aria-labelledby="sme-tab-timetable"
          className="space-y-5"
        >
          {/* Header & Actions */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-lg font-semibold text-slate-900">
                  Weekly Timetable
                </h2>
                <TimetableStatusBadge status={batch.timetable_status} />
              </div>
              <p className="text-xs text-slate-500">
                Configure weekly class timings and meeting links (Monday to
                Sunday), then finalise or opt out.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => openAddSlotModal(1)}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Add slot
              </button>

              <button
                type="button"
                disabled={normalizedStatus === 'published' || finalising}
                onClick={() => setConfirmFinaliseOpen(true)}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                Finalise timetable
              </button>

              <button
                type="button"
                disabled={normalizedStatus === 'opted_out' || optingOut}
                onClick={() => setConfirmOptOutOpen(true)}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                I won&apos;t schedule a timetable
              </button>
            </div>
          </div>

          {normalizedStatus === 'published' && (
            <div
              role="status"
              className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-xl flex items-start gap-2.5 text-xs text-blue-950"
            >
              <Info className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                This timetable is published. Any edits, additions, or removals
                you make to weekly slots are visible to candidates immediately.
              </p>
            </div>
          )}

          {timetableFeedback && (
            <div
              role={timetableFeedback.type === 'error' ? 'alert' : 'status'}
              className={`p-3.5 rounded-xl text-sm flex items-start justify-between gap-3 ${
                timetableFeedback.type === 'error'
                  ? 'bg-red-50 border border-red-200 text-red-800'
                  : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              }`}
            >
              <span>{timetableFeedback.message}</span>
              <button
                type="button"
                onClick={() => setTimetableFeedback(null)}
                aria-label="Dismiss timetable message"
                className="p-0.5 opacity-75 hover:opacity-100 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <WeeklyTimetableList
            slots={slots}
            mode="sme"
            onAddForDay={(day) => openAddSlotModal(day)}
            onEditSlot={openEditSlotModal}
            onDeleteSlot={(slot) => setSlotToDelete(slot)}
          />
        </section>
      )}

      {/* TAB 3: SESSIONS */}
      {activeTab === 'sessions' && (
        <section
          id="sme-panel-sessions"
          role="tabpanel"
          aria-labelledby="sme-tab-sessions"
          className="space-y-6"
        >
          {sessionFeedback && (
            <div
              role={sessionFeedback.type === 'error' ? 'alert' : 'status'}
              className={`p-3.5 rounded-xl text-sm flex items-start justify-between gap-3 ${
                sessionFeedback.type === 'error'
                  ? 'bg-red-50 border border-red-200 text-red-800'
                  : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              }`}
            >
              <span>{sessionFeedback.message}</span>
              <button
                type="button"
                onClick={() => setSessionFeedback(null)}
                aria-label="Dismiss session message"
                className="p-0.5 opacity-75 hover:opacity-100 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Log Completed Session Form */}
          <div className="p-6 bg-white border border-slate-200 rounded-xl">
            <h2 className="text-base font-semibold text-slate-900">
              Log completed session
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Record a class you delivered for {batch.batch_code}.
            </p>

            <form
              onSubmit={handleLogSession}
              className="mt-4 grid grid-cols-1 sm:grid-cols-12 gap-4 items-start"
              noValidate
            >
              <div className="sm:col-span-3">
                <label
                  htmlFor="log-session-date"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Session date
                </label>
                <input
                  id="log-session-date"
                  type="date"
                  required
                  value={logDateInput}
                  onChange={(e) => setLogDateInput(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600 tabular-nums"
                />
              </div>

              <div className="sm:col-span-3">
                <label
                  htmlFor="log-session-duration"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Duration (minutes)
                </label>
                <input
                  id="log-session-duration"
                  type="number"
                  min={1}
                  max={1440}
                  step={1}
                  required
                  value={logDurationInput}
                  onChange={(e) => setLogDurationInput(e.target.value)}
                  placeholder="e.g. 90"
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600 tabular-nums"
                />
              </div>

              <div className="sm:col-span-6">
                <label
                  htmlFor="log-session-topic"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Topic taught
                </label>
                <input
                  id="log-session-topic"
                  type="text"
                  required
                  value={logTopicInput}
                  onChange={(e) => setLogTopicInput(e.target.value)}
                  placeholder="e.g. Partitioning, Shuffle Tuning & Broadcast Joins"
                  className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="sm:col-span-12">
                <label
                  htmlFor="log-session-batch-topic"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Topic covered <span className="text-slate-400 font-normal">(optional)</span>
                </label>
                <select
                  id="log-session-batch-topic"
                  value={logBatchTopicId}
                  onChange={(e) => handleSelectLogBatchTopic(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                >
                  <option value="">No specific topic</option>
                  {pendingTopics.map((topic) => (
                    <option key={topic.id} value={topic.id}>
                      {topic.title}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-xs text-slate-500">
                  Saving will mark this topic as completed and candidates will be emailed to verify it.
                </p>
              </div>

              <div className="sm:col-span-12 flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={loggingSession}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  {loggingSession ? 'Logging…' : 'Log session'}
                </button>
              </div>
            </form>
          </div>

          {/* Logged Sessions List (Newest First) */}
          <div className="space-y-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Completed Sessions ({sessions.length})
              </h3>
              <p className="text-xs text-slate-500">
                Ordered newest first. You can edit or delete sessions you logged.
              </p>
            </div>

            {sessions.length === 0 ? (
              <EmptyState
                title="No sessions logged yet"
                description="Use the form above to record completed classes for this batch."
              />
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead className="bg-slate-50/80 border-b border-slate-200">
                      <tr>
                        <th className="px-4 py-3 text-xs font-semibold text-slate-600 text-left">
                          Date
                        </th>
                        <th className="px-4 py-3 text-xs font-semibold text-slate-600 text-left">
                          Topic Taught
                        </th>
                        <th className="px-4 py-3 text-xs font-semibold text-slate-600 text-left">
                          Duration
                        </th>
                        <th className="px-4 py-3 text-xs font-semibold text-slate-600 text-right">
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {sessions.map((sess) => {
                        const isOwn = sess.sme_id === userId;
                        return (
                          <tr
                            key={sess.id}
                            className="hover:bg-slate-50/70 transition-colors"
                          >
                            <td className="px-4 py-3 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                              {formatDate(sess.session_date)}
                            </td>
                            <td className="px-4 py-3 font-medium text-slate-900">
                              <div className="flex flex-wrap items-center gap-2">
                                <span>{sess.topic}</span>
                                {sess.batch_topic_id && (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">
                                    Topic completed
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-3 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                              {formatDurationMinutes(sess.duration_minutes)}
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              {isOwn ? (
                                <div className="inline-flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => openEditSessionModal(sess)}
                                    aria-label={`Edit session ${sess.topic}`}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setSessionToDelete(sess)}
                                    aria-label={`Delete session ${sess.topic}`}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 transition-colors whitespace-nowrap"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    Delete
                                  </button>
                                </div>
                              ) : (
                                <span className="text-xs text-slate-400">
                                  Co-SME entry
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Stacked Cards */}
                <div className="md:hidden divide-y divide-slate-100">
                  {sessions.map((sess) => {
                    const isOwn = sess.sme_id === userId;
                    return (
                      <div key={sess.id} className="p-4 space-y-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <p className="font-medium text-sm text-slate-900">
                              {sess.topic}
                            </p>
                            {sess.batch_topic_id && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                                Topic completed
                              </span>
                            )}
                          </div>
                          <span className="font-mono text-xs font-semibold text-slate-700 tabular-nums whitespace-nowrap shrink-0">
                            {formatDurationMinutes(sess.duration_minutes)}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                          <span className="font-mono tabular-nums">
                            {formatDate(sess.session_date)}
                          </span>
                          {!isOwn && (
                            <span className="text-slate-400">Co-SME entry</span>
                          )}
                        </div>

                        {isOwn && (
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => openEditSessionModal(sess)}
                              aria-label={`Edit session ${sess.topic}`}
                              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setSessionToDelete(sess)}
                              aria-label={`Delete session ${sess.topic}`}
                              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* TAB 4: TOPICS */}
      {activeTab === 'topics' && (
        <section
          id="sme-panel-topics"
          role="tabpanel"
          aria-labelledby="sme-tab-topics"
          className="space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-slate-900">
                Topics
              </h2>
              <p className="text-sm text-slate-500 tabular-nums">
                {topicsProgress.completed} of {topicsProgress.total} topics completed
              </p>
            </div>
          </div>

          {topicsProgress.total > 0 && (
            <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
              <div
                className="bg-emerald-600 h-2 rounded-full transition-all duration-300"
                style={{ width: `${topicsProgress.percent}%` }}
              />
            </div>
          )}

          {topicFeedback && (
            <div
              role={topicFeedback.type === 'error' ? 'alert' : 'status'}
              className={`p-3.5 rounded-xl text-sm flex items-start justify-between gap-3 ${
                topicFeedback.type === 'error'
                  ? 'bg-red-50 border border-red-200 text-red-800'
                  : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              }`}
            >
              <span>{topicFeedback.message}</span>
              <button
                type="button"
                onClick={() => setTopicFeedback(null)}
                aria-label="Dismiss topic message"
                className="p-0.5 opacity-75 hover:opacity-100 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {topicsError ? (
            <ErrorState
              title="Could not load batch topics"
              message={topicsError}
              onRetry={() => void loadBatchWorkspace(false)}
            />
          ) : batchTopics.length === 0 ? (
            <EmptyState
              title="No topics set up yet"
              description="No topics have been set up for this module yet. Ask an admin to add them."
            />
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
              {batchTopics.map((topic, idx) => {
                const isCompleted = topic.status === 'completed';
                const isBusy = topicActionBusyId === topic.id;
                return (
                  <div
                    key={topic.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/60 transition-colors"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs text-slate-400 tabular-nums">
                          {idx + 1}.
                        </span>
                        <p className="text-sm font-medium text-slate-900">
                          {topic.title}
                        </p>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
                            isCompleted
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {isCompleted ? 'Completed' : 'Pending'}
                        </span>
                      </div>

                      {isCompleted && (
                        <div className="pl-5 space-y-0.5 text-xs text-slate-500">
                          <p className="font-mono tabular-nums">
                            Completed {formatTicketDateTime(topic.completed_at)}
                          </p>
                          <p>
                            {topic.can_undo
                              ? 'You can undo within 15 minutes of completing. After that, ask an admin.'
                              : 'Ask an admin to change this'}
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0 pl-5 sm:pl-0">
                      {isCompleted ? (
                        topic.can_undo ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleUndoTopicCompletion(topic)}
                            className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-50 whitespace-nowrap"
                          >
                            {isBusy ? 'Undoing…' : 'Undo'}
                          </button>
                        ) : null
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setTopicToComplete(topic)}
                          className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors disabled:opacity-50 whitespace-nowrap"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Mark completed
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Add / Edit Timetable Slot Modal */}
      <Modal
        open={slotModalOpen}
        onClose={() => !slotSaving && closeSlotModal()}
        title={editingSlotId || editingSlot ? 'Edit timetable slot' : 'Add timetable slot'}
        description="Choose a weekday, class start/end times, and an https:// meeting URL."
      >
        <form onSubmit={handleSaveSlot} className="space-y-4" noValidate>
          {slotModalError && (
            <div
              role="alert"
              className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800"
            >
              {slotModalError}
            </div>
          )}

          <div>
            <label
              htmlFor="slot-day-select"
              className="block text-sm font-medium text-slate-700 mb-1"
            >
              Day of week
            </label>
            <select
              id="slot-day-select"
              value={slotDayInput}
              onChange={(e) => setSlotDayInput(Number(e.target.value))}
              className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
            >
              {DAYS_OF_WEEK.map((d) => (
                <option key={d.day} value={d.day}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="slot-start-time"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Start time
              </label>
              <input
                id="slot-start-time"
                type="time"
                required
                value={slotStartInput}
                onChange={(e) => setSlotStartInput(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600 tabular-nums"
              />
            </div>

            <div>
              <label
                htmlFor="slot-end-time"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                End time
              </label>
              <input
                id="slot-end-time"
                type="time"
                required
                value={slotEndInput}
                onChange={(e) => setSlotEndInput(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600 tabular-nums"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="slot-meeting-link"
              className="block text-sm font-medium text-slate-700 mb-1"
            >
              Meeting link
            </label>
            <input
              id="slot-meeting-link"
              type="url"
              required
              value={slotLinkInput}
              onChange={(e) => setSlotLinkInput(e.target.value)}
              placeholder="https://meet.google.com/abc-defg-hij"
              className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
            />
            <p className="mt-1 text-xs text-slate-500">
              Must begin with <code className="font-mono">https://</code>.
            </p>
          </div>

          <div className="pt-2 flex items-center justify-end gap-3">
            <button
              type="button"
              disabled={slotSaving}
              onClick={closeSlotModal}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={slotSaving}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50"
            >
              {slotSaving
                ? 'Saving…'
                : editingSlotId || editingSlot
                  ? 'Save Changes'
                  : 'Add Slot'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit Logged Session Modal */}
      <Modal
        open={Boolean(editingSessionId || editingSession)}
        onClose={() => !editSessSaving && closeEditSessionModal()}
        title="Edit logged session"
        description="Update the date, duration, or topic for your completed class."
      >
        <form onSubmit={handleSaveEditedSession} className="space-y-4" noValidate>
          {editSessError && (
            <div
              role="alert"
              className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800"
            >
              {editSessError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="edit-session-date"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Session date
              </label>
              <input
                id="edit-session-date"
                type="date"
                required
                value={editSessDateInput}
                onChange={(e) => setEditSessDateInput(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600 tabular-nums"
              />
            </div>

            <div>
              <label
                htmlFor="edit-session-duration"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Duration (minutes)
              </label>
              <input
                id="edit-session-duration"
                type="number"
                min={1}
                max={1440}
                step={1}
                required
                value={editSessDurationInput}
                onChange={(e) => setEditSessDurationInput(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600 tabular-nums"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="edit-session-topic"
              className="block text-sm font-medium text-slate-700 mb-1"
            >
              Topic taught
            </label>
            <input
              id="edit-session-topic"
              type="text"
              required
              value={editSessTopicInput}
              onChange={(e) => setEditSessTopicInput(e.target.value)}
              className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
            />
          </div>

          {editingSession && !editingSession.batch_topic_id && (
            <div>
              <label
                htmlFor="edit-session-batch-topic"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Topic covered{' '}
                <span className="text-slate-400 font-normal">(optional)</span>
              </label>
              <select
                id="edit-session-batch-topic"
                value={editSessBatchTopicId}
                onChange={(e) => handleSelectEditBatchTopic(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              >
                <option value="">No specific topic</option>
                {pendingTopics.map((topic) => (
                  <option key={topic.id} value={topic.id}>
                    {topic.title}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-slate-500">
                Saving will mark this topic as completed and candidates will be emailed to verify it.
              </p>
            </div>
          )}

          <div className="pt-2 flex items-center justify-end gap-3">
            <button
              type="button"
              disabled={editSessSaving}
              onClick={closeEditSessionModal}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={editSessSaving}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50"
            >
              {editSessSaving ? 'Saving…' : 'Save Session'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete Slot Confirmation */}
      <ConfirmDialog
        open={Boolean(slotToDelete)}
        onClose={() => !slotDeleting && setSlotToDelete(null)}
        onConfirm={() => void handleConfirmDeleteSlot()}
        loading={slotDeleting}
        title="Delete timetable slot?"
        message={
          slotToDelete
            ? `Remove the ${getDayOfWeekLabel(
                slotToDelete.day_of_week,
              )} slot (${formatTimeRange12h(
                slotToDelete.start_time,
                slotToDelete.end_time,
              )}) from ${batch.batch_code}?`
            : ''
        }
        confirmLabel="Delete Slot"
        tone="danger"
      />

      {/* Finalise Timetable Confirmation */}
      <ConfirmDialog
        open={confirmFinaliseOpen}
        onClose={() => !finalising && setConfirmFinaliseOpen(false)}
        onConfirm={() => void handleConfirmFinalise()}
        loading={finalising}
        title="Finalise and publish timetable?"
        message={`Publish the weekly timetable for ${batch.batch_code}? Candidates in this batch will immediately see all scheduled slots and meeting links.`}
        confirmLabel="Finalise Timetable"
        tone="primary"
      />

      {/* Opt-Out Timetable Confirmation */}
      <ConfirmDialog
        open={confirmOptOutOpen}
        onClose={() => !optingOut && setConfirmOptOutOpen(false)}
        onConfirm={() => void handleConfirmOptOut()}
        loading={optingOut}
        title="Opt out of fixed timetable?"
        message={`Mark ${batch.batch_code} as not having a fixed weekly timetable? Candidates will see that you will inform them directly of class timings.`}
        confirmLabel="Confirm Opt Out"
        tone="warning"
      />

      {/* Delete Session Confirmation */}
      <ConfirmDialog
        open={Boolean(sessionToDelete)}
        onClose={() => !sessionDeleting && setSessionToDelete(null)}
        onConfirm={() => void handleConfirmDeleteSession()}
        loading={sessionDeleting}
        title="Delete logged session?"
        message={
          sessionToDelete
            ? `Delete your logged session "${sessionToDelete.topic}" on ${formatDate(
                sessionToDelete.session_date,
              )}?`
            : ''
        }
        confirmLabel="Delete Session"
        tone="danger"
      />

      {/* Complete Topic Confirmation */}
      <ConfirmDialog
        open={Boolean(topicToComplete)}
        onClose={() => !topicActionBusyId && setTopicToComplete(null)}
        onConfirm={() => void handleConfirmCompleteTopic()}
        loading={Boolean(topicActionBusyId)}
        title="Mark topic as completed?"
        message={
          topicToComplete
            ? `Mark '${topicToComplete.title}' as completed? Candidates in this batch will be emailed in about 15 minutes to verify it.`
            : ''
        }
        confirmLabel="Mark completed"
        tone="primary"
      />
    </div>
  );
}
