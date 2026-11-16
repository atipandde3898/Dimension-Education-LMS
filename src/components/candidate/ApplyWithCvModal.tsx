import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Eye, FileText, RefreshCw, Upload } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import type { CandidateCv, CandidateOpportunity } from '../../types/database';
import {
  CANDIDATE_DOCS_BUCKET,
  formatUploadError,
  validateAndBuildCvUpload,
} from '../../utils/domain';
import { prepareUploadFile } from '../../utils/imageUpload';
import { Modal } from '../ui/Modal';

interface ApplyWithCvModalProps {
  open: boolean;
  opportunity: CandidateOpportunity | null;
  candidateId: string;
  cv: CandidateCv | null;
  onViewCv: (storagePath: string, title: string) => void;
  onClose: () => void;
  onApplied: (recipientId: string) => Promise<void> | void;
}

export function ApplyWithCvModal({
  open,
  opportunity,
  candidateId,
  cv,
  onViewCv,
  onClose,
  onApplied,
}: ApplyWithCvModalProps) {
  const [choice, setChoice] = useState<'current' | 'upload'>('current');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadingCv, setUploadingCv] = useState(false);
  const [uploadedCvMeta, setUploadedCvMeta] = useState<{
    storagePath: string;
    fileName: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setChoice('current');
      setSelectedFile(null);
      setUploadingCv(false);
      setUploadedCvMeta(null);
      setError(null);
      setSubmitting(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  }, [open, opportunity?.recipient_id]);

  const performCvUpload = async (rawFile: File) => {
    const client = supabase;
    if (!client) return;

    setChoice('upload');
    setSelectedFile(rawFile);
    setUploadedCvMeta(null);
    setUploadingCv(true);
    setError(null);

    try {
      const preparedFile = await prepareUploadFile(rawFile);
      const validation = validateAndBuildCvUpload(candidateId, preparedFile);
      if (!validation.ok) {
        setError(validation.error);
        return;
      }

      const oldStoragePath = uploadedCvMeta?.storagePath ?? cv?.storage_path ?? null;

      // 1. Upload new CV to candidate-docs/<candidate_id>/cv/<timestamp>-<filename>
      const { error: uploadErr } = await client.storage
        .from(CANDIDATE_DOCS_BUCKET)
        .upload(validation.storagePath, preparedFile, {
          upsert: false,
          contentType: preparedFile.type || undefined,
        });

      if (uploadErr) {
        setError(formatUploadError(uploadErr));
        return;
      }

      // 2. Update candidate_cv row (or insert if missing)
      const hadRow = Boolean(cv || uploadedCvMeta);
      if (hadRow) {
        const { error: updateErr } = await client
          .from('candidate_cv')
          .update({
            storage_path: validation.storagePath,
            file_name: validation.fileName,
          })
          .eq('candidate_id', candidateId);

        if (updateErr) {
          setError(formatUploadError(updateErr));
          return;
        }
      } else {
        const { error: insertErr } = await client.from('candidate_cv').insert({
          candidate_id: candidateId,
          storage_path: validation.storagePath,
          file_name: validation.fileName,
        });

        if (insertErr) {
          setError(formatUploadError(insertErr));
          return;
        }
      }

      // 3. Delete old CV file from storage (ignore errors if delete fails)
      if (oldStoragePath && oldStoragePath !== validation.storagePath) {
        try {
          await client.storage
            .from(CANDIDATE_DOCS_BUCKET)
            .remove([oldStoragePath]);
        } catch {
          // Ignore failed cleanup delete
        }
      }

      setUploadedCvMeta({
        storagePath: validation.storagePath,
        fileName: validation.fileName,
      });
    } catch (err) {
      setError(
        formatUploadError(
          err,
          typeof navigator !== 'undefined' && navigator.onLine === false,
        ),
      );
    } finally {
      setUploadingCv(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (!file) return;
    void performCvUpload(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const client = supabase;
    if (!client || !opportunity || uploadingCv) return;

    if (choice === 'current' && !cv && !uploadedCvMeta) {
      setError(
        'No current CV is on your profile. Choose "Upload an updated CV" to continue.',
      );
      return;
    }

    if (choice === 'upload' && !uploadedCvMeta) {
      setError(
        'Please wait for your updated CV to finish uploading before submitting.',
      );
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      // Record 'interested' response via respond_opportunity RPC
      const { error: rpcErr } = await client.rpc('respond_opportunity', {
        p_recipient: opportunity.recipient_id,
        p_response: 'interested',
      });

      if (rpcErr) {
        setError(formatUploadError(rpcErr));
        return;
      }

      await onApplied(opportunity.recipient_id);
    } catch (err) {
      setError(
        formatUploadError(
          err,
          typeof navigator !== 'undefined' && navigator.onLine === false,
        ),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const activeCvPath = uploadedCvMeta?.storagePath ?? cv?.storage_path ?? null;
  const activeCvName =
    uploadedCvMeta?.fileName ?? cv?.file_name ?? 'No CV uploaded yet';

  return (
    <Modal
      open={open && Boolean(opportunity)}
      onClose={() => !submitting && !uploadingCv && onClose()}
      title="Apply with your CV"
      description={
        opportunity
          ? `${opportunity.company} — ${opportunity.job_title}`
          : undefined
      }
      maxWidthClass="max-w-lg"
    >
      {opportunity && (
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {/* Current CV summary box */}
          <div className="p-3.5 bg-[#F5F8FB] border border-[#E3E9F0] rounded-xl flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <FileText className="w-4 h-4 text-[#0B7C7C] shrink-0" />
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-[#5B6B7F]">
                  {uploadedCvMeta ? 'Updated profile CV' : 'Current profile CV'}
                </p>
                <p className="text-xs font-semibold text-[#0B1F3A] truncate">
                  {activeCvName}
                </p>
              </div>
            </div>

            {activeCvPath && (
              <button
                type="button"
                onClick={() =>
                  onViewCv(activeCvPath, activeCvName || 'Candidate CV')
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0B1F3A] bg-white border border-[#E3E9F0] rounded-lg hover:bg-[#F5F8FB] transition-colors shrink-0"
              >
                <Eye className="w-3.5 h-3.5 text-[#0FA3A3]" />
                View
              </button>
            )}
          </div>

          {/* Two choices: Use my current CV (default) vs Upload an updated CV */}
          <fieldset className="space-y-2.5">
            <legend className="text-xs font-semibold text-[#0B1F3A] mb-1">
              Choose CV option
            </legend>

            <label
              className={`block p-3.5 rounded-xl border cursor-pointer transition-colors ${
                choice === 'current'
                  ? 'bg-[#E6F6F6] border-[#0FA3A3]'
                  : 'bg-white border-[#E3E9F0] hover:bg-[#F5F8FB]'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <input
                  type="radio"
                  name="apply-cv-choice"
                  value="current"
                  checked={choice === 'current'}
                  disabled={submitting || uploadingCv}
                  onChange={() => {
                    setChoice('current');
                    setError(null);
                  }}
                  className="mt-0.5 h-4 w-4 text-[#0FA3A3] focus:ring-[#0FA3A3]"
                />
                <div className="min-w-0">
                  <span className="text-sm font-semibold text-[#0B1F3A]">
                    Use my current CV
                  </span>
                  <p className="text-xs text-[#5B6B7F] mt-0.5">
                    Share the CV already saved on your Dimension Education profile.
                  </p>
                </div>
              </div>
            </label>

            <div
              className={`p-3.5 rounded-xl border transition-colors ${
                choice === 'upload'
                  ? 'bg-[#E6F6F6] border-[#0FA3A3]'
                  : 'bg-white border-[#E3E9F0] hover:bg-[#F5F8FB]'
              }`}
            >
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="radio"
                  name="apply-cv-choice"
                  value="upload"
                  checked={choice === 'upload'}
                  disabled={submitting || uploadingCv}
                  onChange={() => {
                    setChoice('upload');
                    setError(null);
                  }}
                  className="mt-0.5 h-4 w-4 text-[#0FA3A3] focus:ring-[#0FA3A3]"
                />
                <div className="min-w-0">
                  <span className="text-sm font-semibold text-[#0B1F3A]">
                    Upload an updated CV
                  </span>
                  <p className="text-xs text-[#5B6B7F] mt-0.5">
                    PDF, DOC, or DOCX · Max 5 MB. Starts uploading right away.
                  </p>
                </div>
              </label>

              {choice === 'upload' && (
                <div className="mt-3 pl-6 space-y-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <input
                      ref={fileInputRef}
                      id="apply-updated-cv-input"
                      type="file"
                      accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                      disabled={submitting || uploadingCv}
                      onChange={handleFileChange}
                      className="sr-only"
                    />
                    <label
                      htmlFor="apply-updated-cv-input"
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                        uploadingCv
                          ? 'bg-blue-50 text-blue-700 border-blue-200 cursor-wait'
                          : 'text-[#0B1F3A] bg-white border-[#E3E9F0] hover:bg-[#F5F8FB] cursor-pointer'
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5 text-[#0FA3A3]" />
                      <span>
                        {uploadingCv
                          ? 'Uploading…'
                          : uploadedCvMeta
                            ? 'Replace uploaded CV'
                            : 'Choose CV file'}
                      </span>
                    </label>
                    {uploadedCvMeta && !uploadingCv && (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#1F9D6B] truncate max-w-[220px]">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{uploadedCvMeta.fileName}</span>
                      </span>
                    )}
                    {!uploadedCvMeta && selectedFile && !uploadingCv && (
                      <span className="text-xs font-medium text-[#0B1F3A] truncate max-w-[220px]">
                        {selectedFile.name}
                      </span>
                    )}
                  </div>

                  {uploadingCv && (
                    <div
                      role="status"
                      className="p-2.5 bg-white border border-[#0FA3A3]/40 rounded-lg space-y-1.5"
                    >
                      <div className="flex items-center gap-2 text-xs font-medium text-[#0B1F3A]">
                        <span className="w-3.5 h-3.5 border-2 border-[#0FA3A3]/30 border-t-[#0FA3A3] rounded-full animate-spin shrink-0" />
                        <span>Uploading updated CV…</span>
                      </div>
                      <div className="h-1.5 w-full bg-[#E6F6F6] rounded-full overflow-hidden">
                        <div className="h-full w-2/3 bg-[#0FA3A3] rounded-full animate-pulse" />
                      </div>
                    </div>
                  )}

                  <p className="text-[11px] font-medium text-[#0B7C7C]">
                    Your profile CV will be updated. Only one CV is kept.
                  </p>
                </div>
              )}
            </div>
          </fieldset>

          {error && (
            <div
              role="alert"
              className="p-3 bg-[#FBEAE9] border border-[#F4C5C2] rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#C2413B]"
            >
              <span>{error}</span>
              {choice === 'upload' && selectedFile && !uploadedCvMeta && (
                <button
                  type="button"
                  disabled={uploadingCv}
                  onClick={() => void performCvUpload(selectedFile)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-white border border-[#F4C5C2] rounded-md hover:bg-[#FBEAE9] shrink-0 self-start sm:self-center"
                >
                  <RefreshCw className="w-3 h-3" />
                  Retry
                </button>
              )}
            </div>
          )}

          <p className="text-xs font-medium text-[#5B6B7F] bg-[#F5F8FB] border border-[#E3E9F0] rounded-lg px-3 py-2">
            This cannot be changed after you submit.
          </p>

          <div className="pt-1 flex items-center justify-end gap-3">
            <button
              type="button"
              disabled={submitting || uploadingCv}
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-[#0B1F3A] bg-white border border-[#E3E9F0] rounded-lg hover:bg-[#F5F8FB]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                submitting ||
                uploadingCv ||
                (choice === 'upload' && !uploadedCvMeta)
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#081629] rounded-lg disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4 text-[#0FA3A3]" />
              {submitting ? 'Submitting…' : "Confirm I'm interested"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
