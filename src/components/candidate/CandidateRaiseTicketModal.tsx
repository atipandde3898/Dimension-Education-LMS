import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import type { TicketCategory } from '../../types/database';
import {
  CANDIDATE_DOCS_BUCKET,
  TICKET_CATEGORIES,
  buildTicketCreatePayload,
  formatDbError,
  formatUploadError,
  validateAndBuildTicketAttachmentUpload,
} from '../../utils/domain';
import {
  clearSessionDraft,
  readSessionDraft,
  writeSessionDraft,
} from '../../utils/formDraft';
import { prepareUploadFile } from '../../utils/imageUpload';
import { Modal } from '../ui/Modal';

interface CandidateRaiseTicketModalProps {
  isOpen: boolean;
  onClose: () => void;
  candidateId: string;
  onTicketCreated: (ticketCode: string, ticketId: string) => void;
}

interface RaiseTicketDraft {
  draftTicketId: string;
  category: TicketCategory;
  subject: string;
  description: string;
  uploadedAttachmentPath: string | null;
  attachmentFileName: string | null;
}

export function CandidateRaiseTicketModal({
  isOpen,
  onClose,
  candidateId,
  onTicketCreated,
}: CandidateRaiseTicketModalProps) {
  const draftKey = `de_draft_raise_ticket_${candidateId}`;
  const initialDraft = useRef<RaiseTicketDraft | null>(
    readSessionDraft<RaiseTicketDraft>(draftKey),
  );

  const [draftTicketId, setDraftTicketId] = useState<string>(
    () => initialDraft.current?.draftTicketId || crypto.randomUUID(),
  );
  const [category, setCategory] = useState<TicketCategory>(
    () => initialDraft.current?.category ?? 'fees_payments',
  );
  const [subject, setSubject] = useState(
    () => initialDraft.current?.subject ?? '',
  );
  const [description, setDescription] = useState(
    () => initialDraft.current?.description ?? '',
  );
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [attachmentFileName, setAttachmentFileName] = useState<string | null>(
    () => initialDraft.current?.attachmentFileName ?? null,
  );
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [uploadedAttachmentPath, setUploadedAttachmentPath] = useState<
    string | null
  >(() => initialDraft.current?.uploadedAttachmentPath ?? null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdTicketInfo, setCreatedTicketInfo] = useState<{
    code: string;
    id: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen || createdTicketInfo) return;
    writeSessionDraft<RaiseTicketDraft>(draftKey, {
      draftTicketId,
      category,
      subject,
      description,
      uploadedAttachmentPath,
      attachmentFileName: attachmentFile?.name ?? attachmentFileName,
    });
  }, [
    draftKey,
    isOpen,
    createdTicketInfo,
    draftTicketId,
    category,
    subject,
    description,
    uploadedAttachmentPath,
    attachmentFile,
    attachmentFileName,
  ]);

  const handleReset = () => {
    clearSessionDraft(draftKey);
    setDraftTicketId(crypto.randomUUID());
    setCategory('fees_payments');
    setSubject('');
    setDescription('');
    setAttachmentFile(null);
    setAttachmentFileName(null);
    setUploadingAttachment(false);
    setUploadedAttachmentPath(null);
    setAttachmentError(null);
    setError(null);
    setCreatedTicketInfo(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleClose = () => {
    if (submitting || uploadingAttachment) return;
    handleReset();
    onClose();
  };

  const performAttachmentUpload = async (rawFile: File) => {
    const client = supabase;
    if (!client) return;

    setAttachmentFile(rawFile);
    setAttachmentFileName(rawFile.name);
    setUploadingAttachment(true);
    setUploadedAttachmentPath(null);
    setAttachmentError(null);
    if (error) setError(null);

    try {
      const preparedFile = await prepareUploadFile(rawFile);
      const fileCheck = validateAndBuildTicketAttachmentUpload(
        candidateId,
        draftTicketId,
        preparedFile,
      );
      if (!fileCheck.ok) {
        setAttachmentError(fileCheck.error);
        return;
      }

      const { error: uploadErr } = await client.storage
        .from(CANDIDATE_DOCS_BUCKET)
        .upload(fileCheck.storagePath, preparedFile, {
          upsert: false,
          contentType: preparedFile.type || undefined,
        });

      if (uploadErr) {
        setAttachmentError(formatUploadError(uploadErr));
        return;
      }

      setAttachmentFile(preparedFile);
      setAttachmentFileName(preparedFile.name);
      setUploadedAttachmentPath(fileCheck.storagePath);
    } catch (err) {
      setAttachmentError(
        formatUploadError(
          err,
          typeof navigator !== 'undefined' && navigator.onLine === false,
        ),
      );
    } finally {
      setUploadingAttachment(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const client = supabase;
    if (!client || uploadingAttachment) return;

    setError(null);

    if (attachmentFile && !uploadedAttachmentPath) {
      setError(
        attachmentError ||
          'Please wait for your attachment to finish uploading or remove the failed file.',
      );
      return;
    }

    const payloadResult = buildTicketCreatePayload({
      id: draftTicketId,
      candidate_id: candidateId,
      category,
      subject,
      description,
      attachment_path: uploadedAttachmentPath,
    });

    if (!payloadResult.ok) {
      setError(payloadResult.error);
      return;
    }

    setSubmitting(true);

    try {
      // Insert ticket (never send status or ticket_code)
      const { data: inserted, error: insertErr } = await client
        .from('tickets')
        .insert(payloadResult.payload)
        .select('id, ticket_code')
        .single();

      if (insertErr || !inserted) {
        setError(formatDbError(insertErr ?? 'Failed to create support ticket.'));
        return;
      }

      clearSessionDraft(draftKey);
      setCreatedTicketInfo({
        id: inserted.id,
        code: inserted.ticket_code,
      });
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

  return (
    <Modal
      open={isOpen}
      onClose={handleClose}
      title={createdTicketInfo ? 'Ticket Raised' : 'Raise a Support Ticket'}
    >
      {createdTicketInfo ? (
        <div className="space-y-5 text-center py-4">
          <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-6 h-6" />
          </div>

          <div className="space-y-1">
            <h3 className="text-base font-semibold text-slate-900">
              Ticket Submitted Successfully
            </h3>
            <p className="text-sm text-slate-600">
              Your inquiry has been assigned ticket code:
            </p>
            <p className="font-mono text-xl font-bold text-blue-700 tracking-wide mt-1">
              {createdTicketInfo.code}
            </p>
          </div>

          <p className="text-xs text-slate-500 max-w-sm mx-auto">
            The institute administration team will review your inquiry and reply
            in the ticket thread.
          </p>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-3">
            <button
              type="button"
              onClick={() => {
                const info = createdTicketInfo;
                handleClose();
                onTicketCreated(info.code, info.id);
              }}
              className="w-full sm:w-auto px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
            >
              View Ticket Conversation
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="w-full sm:w-auto px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
            >
              Done
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label
              htmlFor="ticket-category"
              className="block text-sm font-medium text-slate-700 mb-1"
            >
              Category <span className="text-red-500">*</span>
            </label>
            <select
              id="ticket-category"
              value={category}
              disabled={submitting}
              onChange={(e) => setCategory(e.target.value as TicketCategory)}
              className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
            >
              {TICKET_CATEGORIES.map((cat) => (
                <option key={cat.value} value={cat.value}>
                  {cat.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="ticket-subject"
              className="block text-sm font-medium text-slate-700 mb-1"
            >
              Subject <span className="text-red-500">*</span>
            </label>
            <input
              id="ticket-subject"
              type="text"
              required
              minLength={3}
              maxLength={150}
              disabled={submitting}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Brief summary of your query (3 to 150 characters)"
              className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600 placeholder:text-slate-400"
            />
            <div className="flex justify-between text-[11px] text-slate-400 mt-1">
              <span>Must be between 3 and 150 characters</span>
              <span>{subject.length}/150</span>
            </div>
          </div>

          <div>
            <label
              htmlFor="ticket-description"
              className="block text-sm font-medium text-slate-700 mb-1"
            >
              Description <span className="text-red-500">*</span>
            </label>
            <textarea
              id="ticket-description"
              rows={5}
              required
              minLength={3}
              maxLength={4000}
              disabled={submitting}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Provide complete details, dates, transaction references, or screenshots to help us resolve your query quickly (3 to 4000 characters)"
              className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600 placeholder:text-slate-400"
            />
            <div className="flex justify-between text-[11px] text-slate-400 mt-1">
              <span>Detailed explanation</span>
              <span>{description.length}/4000</span>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Attachment{' '}
              <span className="text-slate-400 font-normal">
                (optional · PDF or photo up to 5 MB)
              </span>
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,.pdf,application/pdf,.heic,.heif,.webp"
                disabled={submitting || uploadingAttachment}
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  e.target.value = '';
                  if (!file) return;
                  void performAttachmentUpload(file);
                }}
                className="sr-only"
                id="ticket-attachment-input"
              />
              <button
                type="button"
                disabled={submitting || uploadingAttachment}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>
                  {uploadingAttachment
                    ? 'Uploading…'
                    : uploadedAttachmentPath
                      ? 'Change file'
                      : 'Choose file'}
                </span>
              </button>

              {(attachmentFile || uploadedAttachmentPath) && !uploadingAttachment && (
                <div className="flex items-center gap-2 text-xs text-slate-700 bg-slate-100 px-2.5 py-1.5 rounded-lg min-w-0">
                  {uploadedAttachmentPath ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  ) : (
                    <FileText className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  )}
                  <span className="truncate max-w-[200px]">
                    {attachmentFile?.name ?? attachmentFileName ?? 'Attachment uploaded'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachmentFile(null);
                      setAttachmentFileName(null);
                      setUploadedAttachmentPath(null);
                      setAttachmentError(null);
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                    className="text-slate-400 hover:text-slate-600"
                    aria-label="Remove attachment"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            {uploadingAttachment && (
              <div
                role="status"
                className="mt-2.5 p-2.5 bg-blue-50/70 border border-blue-200 rounded-lg space-y-1.5"
              >
                <div className="flex items-center gap-2 text-xs font-medium text-blue-800">
                  <span className="w-3.5 h-3.5 border-2 border-blue-700/30 border-t-blue-700 rounded-full animate-spin shrink-0" />
                  <span>Uploading attachment…</span>
                </div>
                <div className="h-1.5 w-full bg-blue-100 rounded-full overflow-hidden">
                  <div className="h-full w-2/3 bg-blue-600 rounded-full animate-pulse" />
                </div>
              </div>
            )}

            {attachmentError && (
              <div
                role="alert"
                className="mt-2.5 p-3 bg-red-50/90 border border-red-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-red-800"
              >
                <span>{attachmentError}</span>
                {attachmentFile && (
                  <button
                    type="button"
                    disabled={uploadingAttachment}
                    onClick={() => void performAttachmentUpload(attachmentFile)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-900 bg-white border border-red-300 rounded-md hover:bg-red-50 shrink-0 self-start sm:self-center"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Retry upload
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
            <button
              type="button"
              disabled={submitting || uploadingAttachment}
              onClick={handleClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || uploadingAttachment}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors"
            >
              {submitting
                ? 'Submitting ticket...'
                : uploadingAttachment
                  ? 'Uploading attachment...'
                  : 'Submit ticket'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
