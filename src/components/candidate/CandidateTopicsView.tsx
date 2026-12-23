import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Lock,
  RefreshCw,
} from 'lucide-react';
import type { Batch, BatchTopic } from '../../types/database';
import {
  computeTopicsProgress,
  formatTicketDateTime,
  sortBatchTopics,
} from '../../utils/domain';
import { EmptyState, ErrorState } from '../ui/States';

interface CandidateTopicsViewProps {
  batch: Batch | null;
  batchCodeFallback?: string | null;
  topics: BatchTopic[];
  topicsError?: string | null;
  isLocked?: boolean;
  onGoToOnboarding?: () => void;
  onRefresh: () => Promise<void> | void;
  refreshing?: boolean;
}

export function CandidateTopicsView({
  batch,
  batchCodeFallback,
  topics,
  topicsError = null,
  isLocked = false,
  onGoToOnboarding,
  onRefresh,
  refreshing = false,
}: CandidateTopicsViewProps) {
  if (isLocked) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Topics
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Course topics covered and verification schedule for your batch.
          </p>
        </div>

        <div className="p-8 bg-white border border-amber-200 rounded-xl text-center max-w-lg mx-auto space-y-4 my-8 shadow-xs">
          <div className="w-12 h-12 rounded-full bg-amber-50 text-amber-700 flex items-center justify-center mx-auto border border-amber-200">
            <Lock className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900">
              Topics Access Locked
            </h2>
            <p className="text-sm text-slate-600">
              Complete your onboarding to continue
            </p>
          </div>
          {onGoToOnboarding && (
            <div className="pt-2">
              <button
                type="button"
                onClick={onGoToOnboarding}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors shadow-xs"
              >
                <span>Complete Onboarding</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (topicsError) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Topics
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Course topics covered and verification schedule for your batch.
          </p>
        </div>
        <ErrorState
          title="Could not load topics"
          message={topicsError}
          onRetry={() => void onRefresh()}
        />
      </div>
    );
  }

  if (!batch) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Topics
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Course topics covered and verification schedule for your batch.
          </p>
        </div>

        <EmptyState
          title="You have not been assigned to a batch yet."
          description="Once your institute assigns you to a training batch, your curriculum topics will appear here."
          actionLabel="Refresh"
          onAction={() => void onRefresh()}
        />
      </div>
    );
  }

  const orderedTopics = sortBatchTopics(topics);
  const progress = computeTopicsProgress(orderedTopics);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Topics
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Batch{' '}
            <span className="font-mono font-medium text-slate-700 tabular-nums">
              {batch.batch_code || batchCodeFallback || '—'}
            </span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => void onRefresh()}
          disabled={refreshing}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors self-start sm:self-auto disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw
            className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`}
          />
          Refresh
        </button>
      </div>

      {orderedTopics.length === 0 ? (
        <div className="p-8 bg-white border border-slate-200 rounded-xl text-center space-y-2">
          <BookOpen className="w-6 h-6 text-slate-400 mx-auto" />
          <p className="text-sm font-medium text-slate-900">
            Topics for your batch will appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="p-5 bg-white border border-[#E3E9F0] rounded-xl shadow-soft space-y-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-semibold text-[#0B1F3A] tabular-nums">
                {progress.completed} of {progress.total} topics completed
              </p>
              <span className="font-mono text-xs font-semibold text-[#0B7C7C] tabular-nums">
                {progress.percent}%
              </span>
            </div>
            <div className="w-full bg-[#E6F6F6] rounded-full h-2.5 overflow-hidden">
              <div
                className="bg-[#0FA3A3] h-2.5 rounded-full transition-all duration-300"
                style={{ width: `${progress.percent}%` }}
              />
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
            {orderedTopics.map((topic, idx) => {
              const isCompleted = topic.status === 'completed';
              return (
                <div key={topic.id} className="p-4 sm:p-5 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span className="font-mono text-xs text-slate-400 tabular-nums pt-0.5 shrink-0">
                        {idx + 1}.
                      </span>
                      <p className="text-sm font-semibold text-slate-900">
                        {topic.title}
                      </p>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium shrink-0 ${
                        isCompleted
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {isCompleted && <CheckCircle2 className="w-3.5 h-3.5" />}
                      {isCompleted ? 'Completed' : 'Pending'}
                    </span>
                  </div>

                  {isCompleted && (
                    <div className="pl-5 space-y-2">
                      <p className="text-xs font-mono text-slate-500 tabular-nums">
                        Completed {formatTicketDateTime(topic.completed_at)}
                      </p>

                      {topic.doubts_open ? (
                        <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 leading-relaxed">
                          Doubts open until{' '}
                          <span className="font-mono font-semibold tabular-nums">
                            {formatTicketDateTime(topic.doubts_until)}
                          </span>
                          . If this topic was not covered, reply to the email we sent you before then.
                        </div>
                      ) : (
                        <p className="text-xs font-medium text-emerald-700">
                          Verified
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
