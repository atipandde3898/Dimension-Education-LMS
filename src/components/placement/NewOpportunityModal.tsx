import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  FileText,
  RefreshCw,
  Search,
  Send,
  Upload,
  X,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import type { CandidateProfileFull } from '../../types/database';
import {
  EMAIL_QUEUED_CONFIRMATION,
  OPPORTUNITY_FILES_BUCKET,
  OPPORTUNITY_VISIBILITY_HOURS,
  type OpportunityVisibilityHours,
  buildSendOpportunityFeedback,
  buildSendOpportunityRpcParams,
  formatCandidateStatusLabel,
  formatDbError,
  formatUploadError,
  validateAndBuildJdUpload,
  validateAndBuildOpportunityInsert,
} from '../../utils/domain';
import {
  clearSessionDraft,
  readSessionDraft,
  writeSessionDraft,
} from '../../utils/formDraft';
import { Modal } from '../ui/Modal';

interface NewOpportunityModalProps {
  open: boolean;
  allCandidates: CandidateProfileFull[];
  initialSelectedIds: string[];
  onClose: () => void;
  onSent: (createdOpportunityId: string) => Promise<void>;
}

const NEW_OPP_DRAFT_KEY = 'de_draft_new_opportunity';

interface NewOppDraft {
  draftOpportunityId: string;
  company: string;
  jobTitle: string;
  description: string;
  uploadedJdPath: string | null;
  jdFileName: string | null;
  packageMin: string;
  packageMax: string;
  hours: OpportunityVisibilityHours;
  emailCandidates: boolean;
  selectedIds: string[];
  pickerSearch: string;
}

export function NewOpportunityModal({
  open,
  allCandidates,
  initialSelectedIds,
  onClose,
  onSent,
}: NewOpportunityModalProps) {
  const initialDraft = useMemo(
    () => (open ? readSessionDraft<NewOppDraft>(NEW_OPP_DRAFT_KEY) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [draftOpportunityId, setDraftOpportunityId] = useState<string>(
    () => initialDraft?.draftOpportunityId || crypto.randomUUID(),
  );
  const [company, setCompany] = useState(() => initialDraft?.company ?? '');
  const [jobTitle, setJobTitle] = useState(() => initialDraft?.jobTitle ?? '');
  const [description, setDescription] = useState(
    () => initialDraft?.description ?? '',
  );
  const [jdFile, setJdFile] = useState<File | null>(null);
  const [uploadingJd, setUploadingJd] = useState(false);
  const [uploadedJdPath, setUploadedJdPath] = useState<string | null>(
    () => initialDraft?.uploadedJdPath ?? null,
  );
  const [jdFileName, setJdFileName] = useState<string | null>(
    () => initialDraft?.jdFileName ?? null,
  );
  const [jdUploadError, setJdUploadError] = useState<string | null>(null);
  const [packageMin, setPackageMin] = useState(
    () => initialDraft?.packageMin ?? '',
  );
  const [packageMax, setPackageMax] = useState(
    () => initialDraft?.packageMax ?? '',
  );
  const [hours, setHours] = useState<OpportunityVisibilityHours>(
    () => initialDraft?.hours ?? 24,
  );
  const [emailCandidates, setEmailCandidates] = useState(
    () => initialDraft?.emailCandidates ?? true,
  );
  const [selectedIds, setSelectedIds] = useState<string[]>(
    () => initialDraft?.selectedIds ?? initialSelectedIds,
  );
  const [pickerSearch, setPickerSearch] = useState(
    () => initialDraft?.pickerSearch ?? '',
  );
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentResult, setSentResult] = useState<{
    opportunityId: string;
    primary: string;
    skipped: string | null;
    emailQueued: boolean;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const wasOpenRef = useRef<boolean>(open);
  const initialSelectedIdsRef = useRef<string[]>(initialSelectedIds);
  initialSelectedIdsRef.current = initialSelectedIds;

  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = open;
    if (open && !wasOpen) {
      const savedDraft = readSessionDraft<NewOppDraft>(NEW_OPP_DRAFT_KEY);
      if (savedDraft) {
        setDraftOpportunityId(savedDraft.draftOpportunityId);
        setCompany(savedDraft.company);
        setJobTitle(savedDraft.jobTitle);
        setDescription(savedDraft.description);
        setUploadedJdPath(savedDraft.uploadedJdPath);
        setJdFileName(savedDraft.jdFileName);
        setPackageMin(savedDraft.packageMin);
        setPackageMax(savedDraft.packageMax);
        setHours(savedDraft.hours);
        setEmailCandidates(savedDraft.emailCandidates);
        setSelectedIds(savedDraft.selectedIds);
        setPickerSearch(savedDraft.pickerSearch);
      } else {
        setDraftOpportunityId(crypto.randomUUID());
        setCompany('');
        setJobTitle('');
        setDescription('');
        setUploadedJdPath(null);
        setJdFileName(null);
        setPackageMin('');
        setPackageMax('');
        setHours(24);
        setEmailCandidates(true);
        setSelectedIds(initialSelectedIdsRef.current);
        setPickerSearch('');
      }
      setJdFile(null);
      setUploadingJd(false);
      setJdUploadError(null);
      setSending(false);
      setError(null);
      setSentResult(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  }, [open]);

  useEffect(() => {
    if (!open || sentResult) return;
    writeSessionDraft<NewOppDraft>(NEW_OPP_DRAFT_KEY, {
      draftOpportunityId,
      company,
      jobTitle,
      description,
      uploadedJdPath,
      jdFileName: jdFile?.name ?? jdFileName,
      packageMin,
      packageMax,
      hours,
      emailCandidates,
      selectedIds,
      pickerSearch,
    });
  }, [
    open,
    sentResult,
    draftOpportunityId,
    company,
    jobTitle,
    description,
    uploadedJdPath,
    jdFile,
    jdFileName,
    packageMin,
    packageMax,
    hours,
    emailCandidates,
    selectedIds,
    pickerSearch,
  ]);

  const candidateMap = useMemo(() => {
    const m = new Map<string, CandidateProfileFull>();
    for (const c of allCandidates) {
      m.set(c.candidate_id, c);
    }
    return m;
  }, [allCandidates]);

  const selectedCandidates = useMemo(
    () =>
      selectedIds
        .map((id) => candidateMap.get(id))
        .filter((c): c is CandidateProfileFull => Boolean(c)),
    [selectedIds, candidateMap],
  );

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const availableToAdd = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    return allCandidates.filter((c) => {
      if (selectedSet.has(c.candidate_id)) return false;
      if (!q) return true;
      return (
        c.full_name.toLowerCase().includes(q) ||
        c.candidate_code.toLowerCase().includes(q) ||
        (c.module ?? '').toLowerCase().includes(q)
      );
    });
  }, [allCandidates, selectedSet, pickerSearch]);

  const performJdUpload = async (file: File) => {
    const client = supabase;
    if (!client) return;

    setJdFile(file);
    setUploadingJd(true);
    setUploadedJdPath(null);
    setJdUploadError(null);
    if (error) setError(null);

    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setJdUploadError(
          'No internet connection. Please check your network and try again.',
        );
        return;
      }

      const check = validateAndBuildJdUpload(draftOpportunityId, file);
      if (!check.ok) {
        setJdUploadError(check.error);
        return;
      }

      const { error: uploadErr } = await client.storage
        .from(OPPORTUNITY_FILES_BUCKET)
        .upload(check.storagePath, file, {
          upsert: false,
          contentType: file.type || undefined,
        });

      if (uploadErr) {
        setJdUploadError(formatUploadError(uploadErr));
        return;
      }

      setJdFileName(file.name);
      setUploadedJdPath(check.storagePath);
    } catch (err) {
      setJdUploadError(
        formatUploadError(
          err,
          typeof navigator !== 'undefined' && navigator.onLine === false,
        ),
      );
    } finally {
      setUploadingJd(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (!file) return;
    void performJdUpload(file);
  };

  const handleRemoveCandidate = (candidateId: string) => {
    setSelectedIds((prev) => prev.filter((id) => id !== candidateId));
  };

  const handleAddCandidate = (candidateId: string) => {
    setSelectedIds((prev) =>
      prev.includes(candidateId) ? prev : [...prev, candidateId],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const client = supabase;
    if (!client || uploadingJd) return;

    if (selectedIds.length === 0) {
      setError('Select at least one candidate to send this opportunity to.');
      return;
    }

    if (jdFile && !uploadedJdPath) {
      setError(
        jdUploadError ||
          'Please wait for the JD file upload to finish or remove the failed file.',
      );
      return;
    }

    const oppCheck = validateAndBuildOpportunityInsert({
      id: draftOpportunityId,
      company,
      jobTitle,
      description,
      jdPath: uploadedJdPath,
      packageMin,
      packageMax,
    });

    if (!oppCheck.ok) {
      setError(oppCheck.error);
      return;
    }

    setSending(true);
    setError(null);

    try {
      // 1. Insert into opportunities (never send created_by or cancelled)
      const { error: insertErr } = await client
        .from('opportunities')
        .insert(oppCheck.payload);

      if (insertErr) {
        setError(formatDbError(insertErr));
        return;
      }

      // 2. Call send_opportunity RPC
      const rpcParams = buildSendOpportunityRpcParams({
        opportunityId: draftOpportunityId,
        candidateIds: selectedIds,
        hours,
        emailCandidates,
      });
      const { data: sentCountData, error: rpcErr } = await client.rpc(
        'send_opportunity',
        rpcParams,
      );

      if (rpcErr) {
        setError(formatDbError(rpcErr));
        return;
      }

      const sentCount =
        typeof sentCountData === 'number'
          ? sentCountData
          : Number(sentCountData ?? 0);
      const feedback = buildSendOpportunityFeedback(
        Number.isFinite(sentCount) ? sentCount : 0,
        selectedIds.length,
      );

      clearSessionDraft(NEW_OPP_DRAFT_KEY);
      setSentResult({
        opportunityId: draftOpportunityId,
        primary: feedback.primary,
        skipped: feedback.skipped,
        emailQueued: rpcParams.p_email,
      });
      await onSent(draftOpportunityId);
    } catch (err) {
      setError(
        formatUploadError(
          err,
          typeof navigator !== 'undefined' && navigator.onLine === false,
        ),
      );
    } finally {
      setSending(false);
    }
  };

  const handleCancelClose = () => {
    if (sending || uploadingJd) return;
    clearSessionDraft(NEW_OPP_DRAFT_KEY);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={handleCancelClose}
      title={sentResult ? 'Opportunity Sent' : 'New Placement Opportunity'}
      description={
        sentResult
          ? 'Opportunity details saved and dispatched to eligible candidates.'
          : 'Create a job opening and send it to selected candidates.'
      }
      maxWidthClass="max-w-2xl"
    >
      {sentResult ? (
        <div className="space-y-5 py-2">
          <div className="p-4 bg-[#E7F6EF] border border-[#BCE8D3] rounded-xl flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-[#1F9D6B] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-[#0B1F3A]">
                {sentResult.primary}
              </p>
              {sentResult.emailQueued && (
                <p className="text-xs text-[#1F9D6B] font-medium">
                  {EMAIL_QUEUED_CONFIRMATION}
                </p>
              )}
              {sentResult.skipped && (
                <p className="text-xs text-[#C98A0B] font-medium">
                  {sentResult.skipped}
                </p>
              )}
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleCancelClose}
              className="px-4 py-2 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#081629] rounded-lg transition-colors"
            >
              Done
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5" noValidate>
          {error && (
            <div
              role="alert"
              className="p-3 bg-[#FBEAE9] border border-[#F4C5C2] rounded-lg text-xs text-[#C2413B]"
            >
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="opp-company"
                className="block text-xs font-medium text-[#0B1F3A] mb-1"
              >
                Company *
              </label>
              <input
                id="opp-company"
                type="text"
                required
                placeholder="e.g. Deloitte India"
                value={company}
                onChange={(e) => {
                  setCompany(e.target.value);
                  if (error) setError(null);
                }}
                className="w-full px-3.5 py-2 text-sm bg-white border border-[#E3E9F0] rounded-lg"
              />
            </div>

            <div>
              <label
                htmlFor="opp-job-title"
                className="block text-xs font-medium text-[#0B1F3A] mb-1"
              >
                Job title *
              </label>
              <input
                id="opp-job-title"
                type="text"
                required
                placeholder="e.g. SAP FICO Associate Consultant"
                value={jobTitle}
                onChange={(e) => {
                  setJobTitle(e.target.value);
                  if (error) setError(null);
                }}
                className="w-full px-3.5 py-2 text-sm bg-white border border-[#E3E9F0] rounded-lg"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="opp-description"
              className="block text-xs font-medium text-[#0B1F3A] mb-1"
            >
              Job description (text or file required)
            </label>
            <textarea
              id="opp-description"
              rows={4}
              placeholder="Role responsibilities, work location, shift details, and key skills..."
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                if (error) setError(null);
              }}
              className="w-full px-3.5 py-2 text-sm bg-white border border-[#E3E9F0] rounded-lg"
            />
          </div>

          {/* JD File Upload */}
          <div>
            <label
              htmlFor="opp-jd-file"
              className="block text-xs font-medium text-[#0B1F3A] mb-1.5"
            >
              Job description file (optional · PDF, DOC, DOCX · max 5 MB)
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={fileInputRef}
                id="opp-jd-file"
                type="file"
                accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                disabled={sending || uploadingJd}
                onChange={handleFileChange}
                className="sr-only"
              />
              <label
                htmlFor="opp-jd-file"
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors ${
                  sending || uploadingJd
                    ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                    : 'text-[#0B1F3A] bg-white border-[#E3E9F0] hover:bg-[#F5F8FB] cursor-pointer'
                }`}
              >
                <Upload className="w-3.5 h-3.5 text-[#0FA3A3]" />
                {uploadingJd
                  ? 'Uploading…'
                  : uploadedJdPath
                    ? 'Replace JD file'
                    : 'Choose JD file'}
              </label>
              {(jdFile || uploadedJdPath) && !uploadingJd && (
                <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-[#E6F6F6] border border-[#0FA3A3]/30 rounded-lg text-xs text-[#0B7C7C]">
                  {uploadedJdPath ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#1F9D6B] shrink-0" />
                  ) : (
                    <FileText className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="truncate max-w-[220px] font-medium">
                    {jdFile?.name ?? jdFileName ?? 'Uploaded JD file'}
                  </span>
                  <button
                    type="button"
                    aria-label="Remove JD file"
                    onClick={() => {
                      setJdFile(null);
                      setJdFileName(null);
                      setUploadedJdPath(null);
                      setJdUploadError(null);
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                    className="hover:text-[#0B1F3A]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            {uploadingJd && (
              <div
                role="status"
                className="mt-2.5 p-2.5 bg-[#F5F8FB] border border-[#0FA3A3]/40 rounded-lg space-y-1.5"
              >
                <div className="flex items-center gap-2 text-xs font-medium text-[#0B1F3A]">
                  <span className="w-3.5 h-3.5 border-2 border-[#0FA3A3]/30 border-t-[#0FA3A3] rounded-full animate-spin shrink-0" />
                  <span>Uploading job description file…</span>
                </div>
                <div className="h-1.5 w-full bg-[#E6F6F6] rounded-full overflow-hidden">
                  <div className="h-full w-2/3 bg-[#0FA3A3] rounded-full animate-pulse" />
                </div>
              </div>
            )}

            {jdUploadError && (
              <div
                role="alert"
                className="mt-2.5 p-3 bg-[#FBEAE9] border border-[#F4C5C2] rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#C2413B]"
              >
                <span>{jdUploadError}</span>
                {jdFile && (
                  <button
                    type="button"
                    disabled={uploadingJd}
                    onClick={() => void performJdUpload(jdFile)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-white border border-[#F4C5C2] rounded-md hover:bg-[#FBEAE9] shrink-0 self-start sm:self-center"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Retry upload
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Package Range & Visibility Window */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label
                htmlFor="opp-pkg-min"
                className="block text-xs font-medium text-[#0B1F3A] mb-1"
              >
                Package min (₹ lakhs/yr)
              </label>
              <input
                id="opp-pkg-min"
                type="number"
                min={0}
                step="0.1"
                placeholder="e.g. 5.5"
                value={packageMin}
                onChange={(e) => {
                  setPackageMin(e.target.value);
                  if (error) setError(null);
                }}
                className="w-full px-3.5 py-2 text-sm bg-white border border-[#E3E9F0] rounded-lg"
              />
            </div>

            <div>
              <label
                htmlFor="opp-pkg-max"
                className="block text-xs font-medium text-[#0B1F3A] mb-1"
              >
                Package max (₹ lakhs/yr)
              </label>
              <input
                id="opp-pkg-max"
                type="number"
                min={0}
                step="0.1"
                placeholder="e.g. 8.5"
                value={packageMax}
                onChange={(e) => {
                  setPackageMax(e.target.value);
                  if (error) setError(null);
                }}
                className="w-full px-3.5 py-2 text-sm bg-white border border-[#E3E9F0] rounded-lg"
              />
            </div>

            <div>
              <label
                htmlFor="opp-hours"
                className="block text-xs font-medium text-[#0B1F3A] mb-1"
              >
                Visible to candidates for
              </label>
              <select
                id="opp-hours"
                value={hours}
                onChange={(e) =>
                  setHours(Number(e.target.value) as OpportunityVisibilityHours)
                }
                className="w-full px-3.5 py-2 text-sm bg-white border border-[#E3E9F0] rounded-lg"
              >
                {OPPORTUNITY_VISIBILITY_HOURS.map((h) => (
                  <option key={h} value={h}>
                    {h} hours
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Selected Candidates List + Quick Add */}
          <div className="p-4 bg-[#F5F8FB] border border-[#E3E9F0] rounded-xl space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#0B1F3A]">
                Selected Candidates ({selectedCandidates.length})
              </h3>
              {selectedCandidates.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="text-xs text-[#C2413B] hover:underline"
                >
                  Clear all
                </button>
              )}
            </div>

            {selectedCandidates.length === 0 ? (
              <p className="text-xs text-[#5B6B7F]">
                No candidates selected yet. Choose recipients below.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                {selectedCandidates.map((cand) => (
                  <span
                    key={cand.candidate_id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-[#E3E9F0] rounded-md text-xs text-[#0B1F3A]"
                  >
                    <span className="font-mono text-[11px] font-semibold text-[#0B7C7C]">
                      {cand.candidate_code}
                    </span>
                    <span className="truncate max-w-[140px]">
                      {cand.full_name}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${cand.full_name}`}
                      onClick={() => handleRemoveCandidate(cand.candidate_id)}
                      className="text-[#5B6B7F] hover:text-[#C2413B]"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {/* Add More Candidates Picker */}
            <div className="pt-2 border-t border-[#E3E9F0] space-y-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#5B6B7F] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  placeholder="Add candidate by name, code, or module…"
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-[#E3E9F0] rounded-lg"
                />
              </div>

              {availableToAdd.length > 0 && (
                <div className="max-h-32 overflow-y-auto divide-y divide-[#E3E9F0] bg-white border border-[#E3E9F0] rounded-lg">
                  {availableToAdd.slice(0, 20).map((c) => (
                    <button
                      key={c.candidate_id}
                      type="button"
                      onClick={() => handleAddCandidate(c.candidate_id)}
                      className="w-full px-3 py-1.5 text-left text-xs hover:bg-[#F5F8FB] flex items-center justify-between gap-2"
                    >
                      <span className="truncate">
                        <span className="font-mono font-semibold text-[#0B7C7C]">
                          {c.candidate_code}
                        </span>{' '}
                        · {c.full_name}
                      </span>
                      <span className="text-[11px] text-[#5B6B7F] shrink-0">
                        {c.module || '—'} · {formatCandidateStatusLabel(c.stage)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <label className="flex items-start gap-2.5 p-3.5 bg-[#F5F8FB] border border-[#E3E9F0] rounded-xl cursor-pointer select-none">
            <input
              type="checkbox"
              checked={emailCandidates}
              disabled={sending}
              onChange={(e) => setEmailCandidates(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#0FA3A3] focus:ring-[#0FA3A3]"
            />
            <span className="space-y-0.5">
              <span className="block text-xs font-semibold text-[#0B1F3A]">
                Email the candidates about this opportunity
              </span>
              <span className="block text-[11px] text-[#5B6B7F]">
                They will receive the company, role and deadline. The email goes out within about 5 minutes.
              </span>
            </span>
          </label>

          <div className="pt-2 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={handleCancelClose}
              disabled={sending || uploadingJd}
              className="px-4 py-2 text-sm font-medium text-[#0B1F3A] bg-white border border-[#E3E9F0] rounded-lg hover:bg-[#F5F8FB] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={sending || uploadingJd || selectedIds.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#081629] rounded-lg transition-colors disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5 text-[#0FA3A3]" />
              {sending
                ? 'Sending…'
                : uploadingJd
                  ? 'Uploading JD…'
                  : `Send (${selectedIds.length})`}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
