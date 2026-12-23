import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Info,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import type { Module, ModuleTopic } from '../../types/database';
import {
  formatDbError,
  getNextModuleTopicPosition,
  reorderModuleTopicsWithPositions,
  sortModuleTopics,
  validateModuleTopicTitle,
} from '../../utils/domain';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { EmptyState, ErrorState, TableSkeleton } from '../ui/States';

interface ModuleTopicsDrawerProps {
  module: Module | null;
  onClose: () => void;
  onTopicsChanged?: () => void;
}

export function ModuleTopicsDrawer({
  module,
  onClose,
  onTopicsChanged,
}: ModuleTopicsDrawerProps) {
  const [topics, setTopics] = useState<ModuleTopic[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [showSyncHint, setShowSyncHint] = useState(false);

  // Add topic state
  const [newTitle, setNewTitle] = useState('');
  const [adding, setAdding] = useState(false);

  // Edit topic title state
  const [editingTopicId, setEditingTopicId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Row mutations & batch sync
  const [busyTopicId, setBusyTopicId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<ModuleTopic | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadTopics = useCallback(
    async (showSkeleton = true) => {
      if (!supabase || !module) return;
      if (showSkeleton) setLoading(true);
      setError(null);

      const { data, error: loadErr } = await supabase
        .from('module_topics')
        .select('id, module_id, title, position, active, created_at')
        .eq('module_id', module.id)
        .order('position', { ascending: true });

      if (loadErr) {
        setError(formatDbError(loadErr));
        setLoading(false);
        return;
      }

      setTopics(sortModuleTopics((data as ModuleTopic[]) ?? []));
      setLoading(false);
    },
    [module],
  );

  useEffect(() => {
    if (!module) return;
    setNewTitle('');
    setEditingTopicId(null);
    setEditingTitle('');
    setActionError(null);
    setFeedback(null);
    setShowSyncHint(false);
    setDeleteTarget(null);
    void loadTopics(true);
  }, [module, loadTopics]);

  useEffect(() => {
    if (!module) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deleteTarget && !deleting && !syncing) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [module, deleteTarget, deleting, syncing, onClose]);

  const orderedTopics = useMemo(() => sortModuleTopics(topics), [topics]);

  if (!module) return null;

  const handleAddTopic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;

    const check = validateModuleTopicTitle(newTitle, orderedTopics);
    if (!check.ok) {
      setActionError(check.error);
      return;
    }

    setAdding(true);
    setActionError(null);
    setFeedback(null);

    const nextPosition = getNextModuleTopicPosition(orderedTopics);
    const { error: insertErr } = await supabase.from('module_topics').insert({
      module_id: module.id,
      title: check.title,
      position: nextPosition,
      active: true,
    });

    setAdding(false);
    if (insertErr) {
      setActionError(formatDbError(insertErr));
      return;
    }

    setNewTitle('');
    setShowSyncHint(true);
    setFeedback(`Added "${check.title}".`);
    await loadTopics(false);
    onTopicsChanged?.();
  };

  const startEditingTitle = (topic: ModuleTopic) => {
    setActionError(null);
    setEditingTopicId(topic.id);
    setEditingTitle(topic.title);
  };

  const handleSaveTitle = async (e: React.FormEvent, topic: ModuleTopic) => {
    e.preventDefault();
    if (!supabase) return;

    const check = validateModuleTopicTitle(
      editingTitle,
      orderedTopics,
      topic.id,
    );
    if (!check.ok) {
      setActionError(check.error);
      return;
    }

    if (check.title === topic.title) {
      setEditingTopicId(null);
      setEditingTitle('');
      return;
    }

    setSavingEdit(true);
    setActionError(null);
    setFeedback(null);

    const { error: updateErr } = await supabase
      .from('module_topics')
      .update({ title: check.title })
      .eq('id', topic.id);

    setSavingEdit(false);
    if (updateErr) {
      setActionError(formatDbError(updateErr));
      return;
    }

    setEditingTopicId(null);
    setEditingTitle('');
    await loadTopics(false);
    onTopicsChanged?.();
  };

  const handleMove = async (topicId: string, direction: 'up' | 'down') => {
    if (!supabase || reordering) return;
    const result = reorderModuleTopicsWithPositions(
      orderedTopics,
      topicId,
      direction,
    );
    if (!result.changed) return;

    const prevTopics = orderedTopics;
    setTopics(result.ordered);
    setReordering(true);
    setActionError(null);

    const responses = await Promise.all(
      result.updates.map((u) =>
        supabase!
          .from('module_topics')
          .update({ position: u.position })
          .eq('id', u.id),
      ),
    );

    const failed = responses.find((r) => r.error);
    setReordering(false);

    if (failed?.error) {
      setTopics(prevTopics);
      setActionError(formatDbError(failed.error));
      return;
    }

    await loadTopics(false);
  };

  const handleToggleActive = async (topic: ModuleTopic) => {
    if (!supabase) return;
    const nextActive = !topic.active;
    setBusyTopicId(topic.id);
    setActionError(null);
    setFeedback(null);

    const { error: updateErr } = await supabase
      .from('module_topics')
      .update({ active: nextActive })
      .eq('id', topic.id);

    setBusyTopicId(null);
    if (updateErr) {
      setActionError(formatDbError(updateErr));
      return;
    }

    if (nextActive) {
      setShowSyncHint(true);
      setFeedback(`Reactivated "${topic.title}".`);
    } else {
      setFeedback(`Deactivated "${topic.title}".`);
    }
    await loadTopics(false);
    onTopicsChanged?.();
  };

  const handleConfirmDelete = async () => {
    if (!supabase || !deleteTarget) return;
    setDeleting(true);
    setActionError(null);
    setFeedback(null);

    const deletedTitle = deleteTarget.title;
    const { error: delErr } = await supabase
      .from('module_topics')
      .delete()
      .eq('id', deleteTarget.id);

    setDeleting(false);
    setDeleteTarget(null);

    if (delErr) {
      setActionError(formatDbError(delErr));
      return;
    }

    setFeedback(`Deleted "${deletedTitle}".`);
    await loadTopics(false);
    onTopicsChanged?.();
  };

  const handleSyncModuleTopics = async () => {
    if (!supabase) return;
    setSyncing(true);
    setActionError(null);
    setFeedback(null);

    const { data, error: rpcErr } = await supabase.rpc('sync_module_topics', {
      p_module: module.id,
    });

    setSyncing(false);
    if (rpcErr) {
      setActionError(formatDbError(rpcErr));
      return;
    }

    const addedCount = Math.max(0, Number(data ?? 0) || 0);
    setFeedback(`Added ${addedCount} topic(s) to existing batches.`);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/45 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget && !deleting && !syncing) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="module-topics-drawer-title"
        className="w-full max-w-2xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <p className="font-mono text-xs font-semibold text-blue-700">
              {module.code}
            </p>
            <h2
              id="module-topics-drawer-title"
              className="text-lg font-semibold text-slate-900 truncate"
            >
              Topics · {module.name}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {orderedTopics.length} topic{orderedTopics.length === 1 ? '' : 's'}{' '}
              ({orderedTopics.filter((t) => t.active).length} active)
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close topics panel"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {/* Sync existing batches bar */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-slate-600">
              Copy active topics from this module to existing batches that do
              not have them yet.
            </p>
            <button
              type="button"
              onClick={() => void handleSyncModuleTopics()}
              disabled={syncing || loading}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`}
              />
              {syncing ? 'Adding…' : 'Add new topics to existing batches'}
            </button>
          </div>

          {/* Add Topic Form */}
          <form onSubmit={handleAddTopic} className="space-y-2">
            <label
              htmlFor="new-module-topic-title"
              className="block text-xs font-medium text-slate-700"
            >
              Add topic
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="new-module-topic-title"
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                maxLength={200}
                placeholder="Enter topic title (2–200 characters)…"
                disabled={adding}
                className="flex-1 px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
              />
              <button
                type="submit"
                disabled={adding}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                {adding ? 'Adding…' : 'Add topic'}
              </button>
            </div>
          </form>

          {actionError && (
            <div
              role="alert"
              className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-start justify-between gap-2"
            >
              <span>{actionError}</span>
              <button
                type="button"
                onClick={() => setActionError(null)}
                aria-label="Dismiss topic error"
                className="p-0.5 text-red-700 hover:text-red-900"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {feedback && (
            <div
              role="status"
              className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900 flex items-start justify-between gap-2"
            >
              <span>{feedback}</span>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                aria-label="Dismiss topic feedback"
                className="p-0.5 text-emerald-700 hover:text-emerald-900"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {loading ? (
            <TableSkeleton rows={4} columns={3} />
          ) : error ? (
            <ErrorState
              title="Could not load module topics"
              message={error}
              onRetry={() => void loadTopics(true)}
            />
          ) : orderedTopics.length === 0 ? (
            <EmptyState
              title="No topics in this module yet"
              description="Add topics above to track syllabus completion across batches of this module."
            />
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
              {orderedTopics.map((topic, index) => {
                const isEditing = editingTopicId === topic.id;
                const isBusy = busyTopicId === topic.id || reordering;
                return (
                  <div
                    key={topic.id}
                    className={`p-3.5 space-y-2.5 ${
                      topic.active ? 'bg-white' : 'bg-slate-50/70'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <span className="font-mono text-xs text-slate-400 tabular-nums pt-0.5 shrink-0">
                          {index + 1}.
                        </span>

                        {isEditing ? (
                          <form
                            onSubmit={(e) => void handleSaveTitle(e, topic)}
                            className="flex-1 flex flex-wrap items-center gap-2"
                          >
                            <label
                              htmlFor={`edit-topic-${topic.id}`}
                              className="sr-only"
                            >
                              Edit topic title
                            </label>
                            <input
                              id={`edit-topic-${topic.id}`}
                              type="text"
                              value={editingTitle}
                              onChange={(e) => setEditingTitle(e.target.value)}
                              maxLength={200}
                              disabled={savingEdit}
                              className="flex-1 min-w-[180px] px-3 py-1.5 text-sm bg-white border border-blue-500 rounded-lg focus:outline-none"
                            />
                            <button
                              type="submit"
                              disabled={savingEdit}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingTopicId(null);
                                setEditingTitle('');
                              }}
                              disabled={savingEdit}
                              className="px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                            >
                              Cancel
                            </button>
                          </form>
                        ) : (
                          <div className="min-w-0 flex-1">
                            <p
                              className={`text-sm font-medium break-words ${
                                topic.active
                                  ? 'text-slate-900'
                                  : 'text-slate-500 line-through'
                              }`}
                            >
                              {topic.title}
                            </p>
                            <div className="mt-1 flex items-center gap-2">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium ${
                                  topic.active
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : 'bg-slate-100 text-slate-600 border border-slate-200'
                                }`}
                              >
                                {topic.active ? 'Active' : 'Inactive'}
                              </span>
                              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                Order {topic.position}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>

                      {!isEditing && (
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0 pl-6 sm:pl-0">
                          <button
                            type="button"
                            onClick={() => void handleMove(topic.id, 'up')}
                            disabled={index === 0 || isBusy}
                            aria-label={`Move ${topic.title} up`}
                            title="Move up"
                            className="p-1.5 text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-40"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleMove(topic.id, 'down')}
                            disabled={
                              index === orderedTopics.length - 1 || isBusy
                            }
                            aria-label={`Move ${topic.title} down`}
                            title="Move down"
                            className="p-1.5 text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-40"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => startEditingTitle(topic)}
                            disabled={isBusy}
                            aria-label={`Edit topic ${topic.title}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-white border border-slate-200 rounded-lg hover:bg-blue-50 disabled:opacity-50"
                          >
                            <Pencil className="w-3 h-3" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleActive(topic)}
                            disabled={isBusy}
                            aria-label={
                              topic.active
                                ? `Deactivate topic ${topic.title}`
                                : `Reactivate topic ${topic.title}`
                            }
                            className={`px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg disabled:opacity-50 ${
                              topic.active
                                ? 'text-amber-700 hover:bg-amber-50'
                                : 'text-emerald-700 hover:bg-emerald-50'
                            }`}
                          >
                            {topic.active ? 'Deactivate' : 'Reactivate'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(topic)}
                            disabled={isBusy}
                            aria-label={`Delete topic ${topic.title}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 disabled:opacity-50"
                          >
                            <Trash2 className="w-3 h-3" />
                            Delete
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {showSyncHint && (
            <div
              role="note"
              className="p-3.5 bg-blue-50 border border-blue-200 rounded-xl flex items-start gap-2.5 text-xs text-blue-950"
            >
              <Info className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
              <p>
                New batches get these topics automatically. Use the button above
                for batches that already exist.
              </p>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => !deleting && setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
        loading={deleting}
        title={deleteTarget ? `Delete "${deleteTarget.title}"?` : 'Delete topic?'}
        message="Batches that already have this topic keep their copy."
        confirmLabel="Delete"
        tone="danger"
      />
    </div>
  );
}
