import type {
  Batch,
  BatchSme,
  BatchTopic,
  Candidate,
  CandidateApplication,
  CandidateCv,
  CandidateDocument,
  CandidateEducation,
  CandidateFeesSummary,
  CandidateOpportunity,
  CandidateOpportunityHistoryItem,
  CandidateOverview,
  CandidateProfileFull,
  CandidateStatusValue,
  CandidateWork,
  ClassSession,
  DashboardStats,
  DocTypeValue,
  EducationOptionCategory,
  WorkTypeValue,
  FeePlan,
  InstallmentStateValue,
  InstallmentStatus,
  Module,
  ModuleTopic,
  Opportunity,
  OpportunityPipelineStage,
  OpportunityResponse,
  OpportunityResponseState,
  Payment,
  PaymentFinanceEmailStatus,
  PaymentStatusValue,
  PendingDocumentWithCandidate,
  PendingPaymentWithCandidate,
  PlacementHandover,
  Profile,
  SortDirection,
  TimetableSlot,
  TimetableStatusValue,
  Ticket,
  TicketCategory,
  TicketMessage,
  TicketOverview,
  TicketStatus,
  TopicEmailStatus,
} from '../types/database';

export interface EnvValidationResult {
  valid: boolean;
  missingVars: string[];
  reason?: string;
}

/**
 * Decodes a JWT payload segment safely without throwing to check if a service_role key
 * was mistakenly supplied instead of the public anon key.
 */
function inspectJwtRole(token: string): string | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const json =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf-8');
    const parsed = JSON.parse(json) as { role?: unknown };
    return typeof parsed.role === 'string' ? parsed.role : null;
  } catch {
    return null;
  }
}

export function validateSupabaseEnv(
  rawUrl?: string,
  rawAnonKey?: string,
): EnvValidationResult {
  const url = (rawUrl ?? '').trim();
  const anonKey = (rawAnonKey ?? '').trim();
  const missingVars: string[] = [];

  if (!url) missingVars.push('VITE_SUPABASE_URL');
  if (!anonKey) missingVars.push('VITE_SUPABASE_ANON_KEY');

  if (missingVars.length > 0) {
    return {
      valid: false,
      missingVars,
      reason: `Missing required environment variable${missingVars.length > 1 ? 's' : ''}: ${missingVars.join(' and ')}.`,
    };
  }

  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        valid: false,
        missingVars: [],
        reason: 'VITE_SUPABASE_URL must start with https:// or http://.',
      };
    }
  } catch {
    return {
      valid: false,
      missingVars: [],
      reason: 'VITE_SUPABASE_URL is not a valid URL.',
    };
  }

  const jwtRole = inspectJwtRole(anonKey);
  if (jwtRole === 'service_role') {
    return {
      valid: false,
      missingVars: [],
      reason:
        'A service_role key was detected in VITE_SUPABASE_ANON_KEY. Use only the public anon key in the browser.',
    };
  }

  return { valid: true, missingVars: [] };
}

/**
 * Converts Supabase PostgREST, Auth, and PostgreSQL errors into readable prose.
 * Never exposes raw SQL dumps, internal constraint identifiers, or stack traces.
 */
export function formatDbError(error: unknown): string {
  if (!error) {
    return 'An unexpected error occurred. Please try again.';
  }

  if (typeof error === 'string') {
    return sanitizeErrorText(error);
  }

  if (typeof error === 'object') {
    const errObj = error as {
      code?: string;
      message?: string;
      details?: string;
      hint?: string;
      status?: number;
    };

    const code = errObj.code ?? '';
    const message = (errObj.message ?? '').toLowerCase();
    const details = (errObj.details ?? '').toLowerCase();

    // Auth errors
    if (
      message.includes('invalid login credentials') ||
      code === 'invalid_credentials'
    ) {
      return 'Incorrect email or password. Please check your credentials and try again.';
    }
    if (message.includes('email not confirmed')) {
      return 'This email address has not been confirmed yet. Please check with an administrator.';
    }
    if (message.includes('jwt expired') || code === 'PGRST301') {
      return 'Your session has expired. Please sign in again.';
    }
    if (message.includes('rate limit') || errObj.status === 429) {
      return 'Too many requests in a short period. Please wait a moment and try again.';
    }
    if (
      message.includes('failed to fetch') ||
      message.includes('networkerror') ||
      message.includes('load failed')
    ) {
      return 'Unable to reach the server. Check your internet connection and try again.';
    }
    if (message.includes('bucket not found')) {
      return 'Storage bucket "candidate-docs" was not found. Please verify Supabase Storage configuration.';
    }
    if (message.includes('object not found')) {
      return 'The document file could not be found in storage. Please upload the document again.';
    }
    if (
      message.includes('payload too large') ||
      message.includes('exceeded the maximum allowed size') ||
      errObj.status === 413
    ) {
      return 'The selected file exceeds the maximum allowed upload size (5 MB).';
    }
    if (message.includes('mime type') && message.includes('not supported')) {
      return 'This file format is not accepted by storage. Please upload a PDF, JPG, or PNG file.';
    }

    // PostgreSQL / PostgREST error codes
    if (code === '23505') {
      if (details.includes('email') || message.includes('email')) {
        return 'A record with this email address already exists.';
      }
      if (details.includes('code') || message.includes('code')) {
        return 'This code is already in use. Please enter a unique code.';
      }
      if (details.includes('name') || message.includes('name')) {
        return 'A record with this name already exists.';
      }
      if (details.includes('title') || message.includes('module_topics')) {
        return 'A topic with this title already exists in this module.';
      }
      if (details.includes('batch_smes') || details.includes('sme_id')) {
        return 'This SME is already assigned to the batch.';
      }
      if (
        details.includes('installments') ||
        details.includes('seq') ||
        message.includes('installments')
      ) {
        return 'An installment with this sequence number already exists for this candidate.';
      }
      return 'A duplicate record already exists with these details.';
    }

    if (code === '23503') {
      if (
        details.includes('payments') ||
        details.includes('installment') ||
        message.includes('payments') ||
        message.includes('installment')
      ) {
        return 'Cannot delete this installment because one or more payments are linked to it.';
      }
      return 'This action references a related record that does not exist or cannot be removed while linked records depend on it.';
    }

    if (code === '23502') {
      return 'One or more required fields are missing. Please fill in all required inputs.';
    }

    if (code === '23514') {
      if (message.includes('module') || message.includes('batch')) {
        return 'The selected batch does not match the candidate module, or locked fields cannot be modified.';
      }
      if (message.includes('time') || details.includes('time')) {
        return 'End time must be after start time.';
      }
      if (message.includes('meeting_link') || details.includes('meeting_link')) {
        return 'Meeting link must start with https://.';
      }
      if (message.includes('date')) {
        return 'Please verify the start and end dates are in a valid order.';
      }
      return 'The submitted values do not satisfy the validation rules for this record.';
    }

    if (code === '42501' || errObj.status === 403) {
      return 'You do not have permission to perform this action.';
    }

    if (code === 'PGRST116') {
      return 'The requested record could not be found or you do not have access to view it.';
    }

    if (code === '22P02') {
      return 'One of the provided fields has an invalid format.';
    }

    if (code.startsWith('P0001') && errObj.message) {
      // Custom database RAISE EXCEPTION message written for users
      return sanitizeErrorText(errObj.message);
    }

    if (errObj.message) {
      return sanitizeErrorText(errObj.message);
    }
  }

  return 'Could not complete the database operation. Please review your input and try again.';
}

function sanitizeErrorText(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return 'An unexpected database error occurred.';
  }
  // Hide raw SQL / relation / constraint syntax if surfaced without a code
  if (
    /violates (unique|foreign key|check|not-null) constraint/i.test(trimmed)
  ) {
    if (/unique/i.test(trimmed)) {
      return 'A record with these details already exists.';
    }
    if (/foreign key/i.test(trimmed)) {
      if (/payments|installment/i.test(trimmed)) {
        return 'Cannot delete this installment because one or more payments are linked to it.';
      }
      return 'This record is linked to other data and cannot be updated or removed in that state.';
    }
    if (/not-null/i.test(trimmed)) {
      return 'A required field was left blank.';
    }
    return 'The submitted data did not pass database validation rules.';
  }
  if (/row-level security policy/i.test(trimmed)) {
    return 'You do not have permission to modify or view this record.';
  }
  if (/relation ".*" does not exist/i.test(trimmed)) {
    return 'A required database table or view could not be accessed. Please verify the Supabase schema setup.';
  }
  // Capitalize first character cleanly
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/**
 * Resolves which area a user should see after authentication.
 */
export function resolvePortalArea(
  profile: Pick<Profile, 'role' | 'active'> | null,
):
  | 'admin'
  | 'candidate'
  | 'sme'
  | 'counsellor'
  | 'placement'
  | 'coming_soon'
  | 'inactive'
  | 'missing_profile' {
  if (!profile) return 'missing_profile';
  if (!profile.active) return 'inactive';
  if (profile.role === 'admin') return 'admin';
  if (profile.role === 'candidate') return 'candidate';
  if (profile.role === 'sme') return 'sme';
  if (profile.role === 'counsellor') return 'counsellor';
  if (profile.role === 'placement') return 'placement';
  return 'coming_soon';
}

/**
 * Rule: A candidate's batch and module cannot be changed once a batch is assigned.
 */
export function isCandidateBatchModuleLocked(
  candidate: Pick<Candidate, 'batch_id'> | null | undefined,
): boolean {
  return Boolean(candidate && candidate.batch_id);
}

/**
 * Rule: A candidate must be assigned to a batch of the same module.
 */
export function filterBatchesByModule(
  batches: Batch[],
  moduleId: string,
): Batch[] {
  if (!moduleId) return [];
  return batches.filter((b) => b.module_id === moduleId);
}

export interface BatchCreateInput {
  module_id: string;
  mode: 'online' | 'offline';
  start_date: string;
  end_date?: string | null;
  location?: string | null;
}

export interface BatchInsertPayload {
  module_id: string;
  mode: 'online' | 'offline';
  start_date: string;
  end_date: string | null;
  location: string | null;
}

/**
 * Builds insert payload for `batches`. Never includes `batch_code` (DB generated).
 * Clears `location` when `mode` is `'online'`.
 */
export function buildBatchCreatePayload(
  input: BatchCreateInput,
): { ok: true; payload: BatchInsertPayload } | { ok: false; error: string } {
  const moduleId = input.module_id.trim();
  const startDate = input.start_date.trim();
  const endDate = (input.end_date ?? '').trim() || null;
  const rawLocation = (input.location ?? '').trim() || null;

  if (!moduleId) {
    return { ok: false, error: 'Please select a module for this batch.' };
  }
  if (input.mode !== 'online' && input.mode !== 'offline') {
    return { ok: false, error: 'Batch mode must be online or offline.' };
  }
  if (!startDate) {
    return { ok: false, error: 'Please select a start date.' };
  }
  if (endDate && endDate < startDate) {
    return {
      ok: false,
      error: 'End date cannot be earlier than the start date.',
    };
  }

  return {
    ok: true,
    payload: {
      module_id: moduleId,
      mode: input.mode,
      start_date: startDate,
      end_date: endDate,
      location: input.mode === 'offline' ? rawLocation : null,
    },
  };
}

export interface BatchUpdateInput {
  module_id: string;
  mode: 'online' | 'offline';
  start_date: string;
  end_date?: string | null;
  location?: string | null;
}

export type BatchUpdatePayload = Partial<BatchInsertPayload>;

/**
 * Returns true if the year-month (YYYY-MM) of the draft start date differs from the saved one.
 */
export function didBatchStartMonthChange(
  savedStartDate: string | null | undefined,
  draftStartDate: string | null | undefined,
): boolean {
  const savedYm = (savedStartDate ?? '').trim().slice(0, 7);
  const draftYm = (draftStartDate ?? '').trim().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(savedYm) || !/^\d{4}-\d{2}$/.test(draftYm)) {
    return false;
  }
  return savedYm !== draftYm;
}

/**
 * Builds a minimal PATCH payload for `batches`:
 * - Never sends `batch_code`, `serial`, or `fy_label`
 * - Sends only fields that actually changed compared to `original`
 * - Locks `module_id` when `hasCandidates` is true
 */
export function buildBatchUpdatePayload(
  original: Pick<
    Batch,
    'module_id' | 'mode' | 'start_date' | 'end_date' | 'location'
  >,
  draft: BatchUpdateInput,
  hasCandidates: boolean,
):
  | { ok: true; payload: BatchUpdatePayload; hasChanges: boolean }
  | { ok: false; error: string } {
  const moduleId = draft.module_id.trim();
  const startDate = draft.start_date.trim();
  const normalizedEndDate = (draft.end_date ?? '').trim() || null;
  const normalizedLocation =
    draft.mode === 'offline' ? (draft.location ?? '').trim() || null : null;

  if (!moduleId) {
    return { ok: false, error: 'Please select a module for this batch.' };
  }
  if (hasCandidates && moduleId !== original.module_id) {
    return {
      ok: false,
      error: 'Module cannot be changed because this batch has candidates.',
    };
  }
  if (draft.mode !== 'online' && draft.mode !== 'offline') {
    return { ok: false, error: 'Batch mode must be online or offline.' };
  }
  if (!startDate) {
    return { ok: false, error: 'Start date is required.' };
  }
  if (normalizedEndDate && normalizedEndDate < startDate) {
    return {
      ok: false,
      error: 'End date cannot be earlier than start date.',
    };
  }

  const payload: BatchUpdatePayload = {};
  if (!hasCandidates && moduleId !== original.module_id) {
    payload.module_id = moduleId;
  }
  if (draft.mode !== original.mode) {
    payload.mode = draft.mode;
  }
  if (startDate !== original.start_date) {
    payload.start_date = startDate;
  }
  if (normalizedEndDate !== (original.end_date ?? null)) {
    payload.end_date = normalizedEndDate;
  }
  if (normalizedLocation !== (original.location ?? null)) {
    payload.location = normalizedLocation;
  }

  return {
    ok: true,
    payload,
    hasChanges: Object.keys(payload).length > 0,
  };
}

export const CANDIDATE_STATUS_OPTIONS: ReadonlyArray<{
  value: CandidateStatusValue;
  label: string;
}> = [
  { value: 'enrolled', label: 'Enrolled' },
  { value: 'in_training', label: 'In training' },
  { value: 'certified', label: 'Certified' },
  { value: 'dropped', label: 'Dropped' },
];

export function formatCandidateStatusLabel(
  status: CandidateStatusValue | string | null | undefined,
): string {
  switch (status) {
    case 'enrolled':
      return 'Enrolled';
    case 'in_training':
      return 'In training';
    case 'certified':
      return 'Certified';
    case 'dropped':
      return 'Dropped';
    default:
      return status ? String(status) : 'Enrolled';
  }
}

export interface CandidateCreateInput {
  full_name: string;
  email: string;
  phone: string;
  program_id: string;
  module_id: string;
  counsellor_id: string;
  batch_id?: string | null;
}

export interface CandidateInsertPayload {
  full_name: string;
  email: string;
  phone: string;
  program_id: string;
  module_id: string;
  counsellor_id: string;
  batch_id: string | null;
  status: 'enrolled';
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Builds insert payload for `candidates`. Never includes `candidate_code` (DB generated).
 * Validates that any optional `batch_id` belongs to the selected `module_id`.
 */
export function buildCandidateCreatePayload(
  input: CandidateCreateInput,
  batches: Pick<Batch, 'id' | 'module_id'>[],
): { ok: true; payload: CandidateInsertPayload } | { ok: false; error: string } {
  const fullName = input.full_name.trim();
  const email = input.email.trim().toLowerCase();
  const phone = input.phone.trim();
  const programId = input.program_id.trim();
  const moduleId = input.module_id.trim();
  const counsellorId = input.counsellor_id.trim();
  const batchId = (input.batch_id ?? '').trim() || null;

  if (!fullName) {
    return { ok: false, error: 'Full name is required.' };
  }
  if (!email || !EMAIL_PATTERN.test(email)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  if (!phone) {
    return { ok: false, error: 'Phone number is required.' };
  }
  if (!programId) {
    return { ok: false, error: 'Please select a program.' };
  }
  if (!moduleId) {
    return { ok: false, error: 'Please select a module.' };
  }
  if (!counsellorId) {
    return { ok: false, error: 'Please select an assigned counsellor.' };
  }

  if (batchId) {
    const matchedBatch = batches.find((b) => b.id === batchId);
    if (!matchedBatch) {
      return { ok: false, error: 'The selected batch could not be found.' };
    }
    if (matchedBatch.module_id !== moduleId) {
      return {
        ok: false,
        error: 'The selected batch must belong to the same module as the candidate.',
      };
    }
  }

  return {
    ok: true,
    payload: {
      full_name: fullName,
      email,
      phone,
      program_id: programId,
      module_id: moduleId,
      counsellor_id: counsellorId,
      batch_id: batchId,
      status: 'enrolled',
    },
  };
}

export interface CandidateUpdateInput {
  full_name: string;
  email: string;
  phone: string;
  program_id: string;
  module_id: string;
  batch_id?: string | null;
  counsellor_id?: string | null;
  status: CandidateStatusValue;
}

export interface CandidateUpdatePayload {
  full_name: string;
  email: string;
  phone: string | null;
  program_id: string;
  counsellor_id: string | null;
  status: CandidateStatusValue;
  module_id?: string;
  batch_id?: string | null;
}

/**
 * Builds update payload for `candidates`.
 * Enforces: once `existing.batch_id` is set, `module_id` and `batch_id` are locked
 * and omitted from mutations (and any attempt to alter them is rejected).
 */
export function buildCandidateUpdatePayload(
  existing: Pick<Candidate, 'module_id' | 'batch_id'>,
  input: CandidateUpdateInput,
  batches: Pick<Batch, 'id' | 'module_id'>[],
): { ok: true; payload: CandidateUpdatePayload } | { ok: false; error: string } {
  const fullName = input.full_name.trim();
  const email = input.email.trim().toLowerCase();
  const phone = input.phone.trim() || null;
  const programId = input.program_id.trim();
  const counsellorId = (input.counsellor_id ?? '').trim() || null;

  if (!fullName) {
    return { ok: false, error: 'Full name is required.' };
  }
  if (!email || !EMAIL_PATTERN.test(email)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  if (!programId) {
    return { ok: false, error: 'Please select a program.' };
  }

  const locked = isCandidateBatchModuleLocked(existing);
  if (locked) {
    if (
      input.module_id !== existing.module_id ||
      (input.batch_id ?? null) !== existing.batch_id
    ) {
      return {
        ok: false,
        error:
          'Batch and module cannot be changed once a batch has been assigned to the candidate.',
      };
    }

    return {
      ok: true,
      payload: {
        full_name: fullName,
        email,
        phone,
        program_id: programId,
        counsellor_id: counsellorId,
        status: input.status,
      },
    };
  }

  const moduleId = input.module_id.trim();
  const batchId = (input.batch_id ?? '').trim() || null;

  if (!moduleId) {
    return { ok: false, error: 'Please select a module.' };
  }

  if (batchId) {
    const matchedBatch = batches.find((b) => b.id === batchId);
    if (!matchedBatch) {
      return { ok: false, error: 'The selected batch could not be found.' };
    }
    if (matchedBatch.module_id !== moduleId) {
      return {
        ok: false,
        error: 'The selected batch must belong to the same module as the candidate.',
      };
    }
  }

  return {
    ok: true,
    payload: {
      full_name: fullName,
      email,
      phone,
      program_id: programId,
      counsellor_id: counsellorId,
      status: input.status,
      module_id: moduleId,
      batch_id: batchId,
    },
  };
}

/**
 * Normalizes `v_dashboard` view row safely even if database has 0 records (null aggregates).
 */
export function normalizeDashboardStats(
  row: Partial<DashboardStats> | null | undefined,
): DashboardStats {
  return {
    total_candidates: Number(row?.total_candidates ?? 0),
    enrolled: Number(row?.enrolled ?? 0),
    in_training: Number(row?.in_training ?? 0),
    certified: Number(row?.certified ?? 0),
    total_pending_fees: Number(row?.total_pending_fees ?? 0),
    overdue_installments: Number(row?.overdue_installments ?? 0),
    handed_over: Number(row?.handed_over ?? 0),
    open_tickets: Number(row?.open_tickets ?? 0),
  };
}

function groupIndianDigits(intPart: string): string {
  if (intPart.length <= 3) return intPart;
  const lastThree = intPart.slice(-3);
  const leading = intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${leading},${lastThree}`;
}

export function formatAmount(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '0';
  }
  const num = Number(value);
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(num);
  const isWhole = Math.abs(abs - Math.round(abs)) < 1e-6;
  if (isWhole) {
    return `${sign}${groupIndianDigits(String(Math.round(abs)))}`;
  }
  const [intStr, decStr] = abs.toFixed(2).split('.');
  return `${sign}${groupIndianDigits(intStr)}.${decStr}`;
}

/**
 * Formats an amount in Indian Rupees with ₹ and Indian digit grouping (e.g. ₹1,25,000).
 */
export function formatInr(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '₹0';
  }
  const num = Number(value);
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(num);
  const isWhole = Math.abs(abs - Math.round(abs)) < 1e-6;
  if (isWhole) {
    return `${sign}₹${groupIndianDigits(String(Math.round(abs)))}`;
  }
  const [intStr, decStr] = abs.toFixed(2).split('.');
  return `${sign}₹${groupIndianDigits(intStr)}.${decStr}`;
}

export function formatDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  if (!match) return dateStr;
  const [, year, month, day] = match;
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const monthIdx = Number(month) - 1;
  if (monthIdx < 0 || monthIdx > 11) return dateStr;
  return `${day}-${months[monthIdx]}-${year}`;
}

export type SortComparable = string | number | boolean | null | undefined;

export function filterAndSortRows<T>(
  rows: T[],
  searchQuery: string,
  getSearchableFields: (row: T) => Array<string | null | undefined>,
  getSortValue: (row: T) => SortComparable,
  sortDirection: SortDirection,
): T[] {
  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filtered = normalizedQuery
    ? rows.filter((row) =>
        getSearchableFields(row).some((val) =>
          (val ?? '').toLowerCase().includes(normalizedQuery),
        ),
      )
    : [...rows];

  filtered.sort((a, b) => {
    const valA = getSortValue(a);
    const valB = getSortValue(b);

    if (valA === valB) return 0;
    if (valA === null || valA === undefined || valA === '') return 1;
    if (valB === null || valB === undefined || valB === '') return -1;

    let comparison = 0;
    if (typeof valA === 'number' && typeof valB === 'number') {
      comparison = valA - valB;
    } else if (typeof valA === 'boolean' && typeof valB === 'boolean') {
      comparison = valA === valB ? 0 : valA ? -1 : 1;
    } else {
      comparison = String(valA).localeCompare(String(valB), undefined, {
        numeric: true,
        sensitivity: 'base',
      });
    }

    return sortDirection === 'asc' ? comparison : -comparison;
  });

  return filtered;
}

export function formatDateTime(isoStr: string | null | undefined): string {
  if (!isoStr) return '—';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return formatDate(isoStr);
  const formatter = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(d);
  const partMap: Record<string, string> = {};
  for (const part of parts) {
    partMap[part.type] = part.value;
  }
  return `${partMap.day}-${partMap.month}-${partMap.year}, ${partMap.hour}:${partMap.minute}`;
}

const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

export function normalizeAndValidatePan(
  rawInput: string,
): { ok: true; pan: string } | { ok: false; error: string } {
  const normalized = rawInput.trim().toUpperCase();
  if (!normalized) {
    return { ok: false, error: 'Please enter your 10-character PAN number.' };
  }
  if (!PAN_REGEX.test(normalized)) {
    return {
      ok: false,
      error:
        'Invalid PAN format. Use 5 letters, 4 digits, and 1 letter (e.g. ABCDE1234F).',
    };
  }
  return { ok: true, pan: normalized };
}

/**
 * Masks a PAN strictly as ABCDE****F. Never returns unmasked middle characters.
 */
export function maskPan(pan: string | null | undefined): string | null {
  const cleaned = (pan ?? '').trim().toUpperCase();
  if (!cleaned) return null;
  if (cleaned.length === 10) {
    return `${cleaned.slice(0, 5)}****${cleaned.slice(9)}`;
  }
  if (cleaned.length >= 6) {
    return `${cleaned.slice(0, 5)}****${cleaned.slice(-1)}`;
  }
  return '**********';
}

export const CANDIDATE_DOCS_BUCKET = 'candidate-docs';
export const SIGNED_URL_EXPIRY_SECONDS = 60;
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

export const REQUIRED_DOC_TYPES: DocTypeValue[] = [
  'profile_photo',
  'pan',
  'photo_id',
  'enrollment_form',
];

export const DOC_TYPE_LABELS: Record<DocTypeValue, string> = {
  profile_photo: 'Profile Photo',
  pan: 'PAN Card',
  photo_id: 'Photo / ID Proof',
  enrollment_form: 'Enrollment Form',
};

export function resolveDocumentExtension(
  fileName: string,
  mimeType?: string,
): 'pdf' | 'jpg' | 'png' | null {
  const lowerName = fileName.trim().toLowerCase();
  const lowerMime = (mimeType ?? '').trim().toLowerCase();
  const extMatch = /\.([a-z0-9]+)$/.exec(lowerName);
  const rawExt = extMatch ? extMatch[1] : '';

  if (rawExt === 'pdf' || (!rawExt && lowerMime === 'application/pdf')) {
    return 'pdf';
  }
  if (
    rawExt === 'jpg' ||
    rawExt === 'jpeg' ||
    (!rawExt && (lowerMime === 'image/jpeg' || lowerMime === 'image/jpg'))
  ) {
    return 'jpg';
  }
  if (rawExt === 'png' || (!rawExt && lowerMime === 'image/png')) {
    return 'png';
  }
  return null;
}

export function sanitizeDocumentFilename(
  rawName: string,
  ext: 'pdf' | 'jpg' | 'png',
  fallbackBase = 'document',
): string {
  const withoutExt = rawName.trim().replace(/\.[a-z0-9]+$/i, '');
  const cleanedBase = withoutExt
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 60);
  const base = cleanedBase || fallbackBase;
  return `${base}.${ext}`;
}

/**
 * Validates file type (pdf, jpg, png; profile_photo: jpg, png only) and size (max 5 MB) and builds unique storage path:
 * - profile_photo: `<candidate_id>/profile_photo/<timestamp>-profile.jpg`
 * - other docs: `<candidate_id>/<doc_type>/<timestamp>-<filename>`
 */
export function validateAndBuildDocUpload(
  candidateId: string,
  docType: DocTypeValue,
  file: { name: string; size: number; type?: string },
  timestampMs = Date.now(),
):
  | { ok: true; storagePath: string; ext: 'pdf' | 'jpg' | 'png' }
  | { ok: false; error: string } {
  const trimmedCandidateId = candidateId.trim();
  if (!trimmedCandidateId) {
    return { ok: false, error: 'Candidate identifier is missing.' };
  }
  if (file.size <= 0) {
    return { ok: false, error: 'The selected file is empty.' };
  }
  if (file.size > MAX_DOCUMENT_BYTES) {
    return {
      ok: false,
      error: 'File is larger than 5 MB. Please choose a file up to 5 MB.',
    };
  }
  const ext = resolveDocumentExtension(file.name, file.type);
  if (!ext) {
    return {
      ok: false,
      error:
        docType === 'profile_photo'
          ? 'Profile photo must be a JPG or PNG image.'
          : 'Unsupported file format. Choose a PDF, JPG, or PNG file.',
    };
  }
  if (docType === 'profile_photo' && ext !== 'jpg' && ext !== 'png') {
    return {
      ok: false,
      error: 'Profile photo must be a JPG or PNG image (PDF is not accepted).',
    };
  }

  if (docType === 'profile_photo') {
    return {
      ok: true,
      ext,
      storagePath: `${trimmedCandidateId}/profile_photo/${timestampMs}-profile.jpg`,
    };
  }

  const safeFilename = sanitizeDocumentFilename(file.name, ext, docType);
  return {
    ok: true,
    ext,
    storagePath: `${trimmedCandidateId}/${docType}/${timestampMs}-${safeFilename}`,
  };
}

/**
 * Builds candidate `documents` upsert payload. Always sets status = 'pending' and clears review_note.
 */
export function buildCandidateDocUpsertPayload(
  candidateId: string,
  docType: DocTypeValue,
  storagePath: string,
  nowIso = new Date().toISOString(),
) {
  return {
    candidate_id: candidateId,
    doc_type: docType,
    storage_path: storagePath,
    status: 'pending' as const,
    review_note: null,
    uploaded_at: nowIso,
  };
}

export function buildDocumentApprovePayload(
  adminUserId: string,
  nowIso = new Date().toISOString(),
) {
  return {
    status: 'approved' as const,
    review_note: null,
    reviewed_by: adminUserId,
    reviewed_at: nowIso,
  };
}

export function buildDocumentRejectPayload(
  adminUserId: string,
  reviewNote: string,
  nowIso = new Date().toISOString(),
):
  | {
      ok: true;
      payload: {
        status: 'rejected';
        review_note: string;
        reviewed_by: string;
        reviewed_at: string;
      };
    }
  | { ok: false; error: string } {
  const trimmedNote = reviewNote.trim();
  if (!trimmedNote) {
    return {
      ok: false,
      error: 'Please enter a review note explaining why this document is rejected.',
    };
  }
  return {
    ok: true,
    payload: {
      status: 'rejected',
      review_note: trimmedNote,
      reviewed_by: adminUserId,
      reviewed_at: nowIso,
    },
  };
}

export function computeOnboardingProgress(
  docs: Array<Pick<CandidateDocument, 'doc_type' | 'status'>>,
): { approvedCount: number; totalCount: 4; isComplete: boolean } {
  const approvedSet = new Set<DocTypeValue>();
  for (const doc of docs) {
    if (
      REQUIRED_DOC_TYPES.includes(doc.doc_type) &&
      doc.status === 'approved'
    ) {
      approvedSet.add(doc.doc_type);
    }
  }
  const approvedCount = approvedSet.size;
  return {
    approvedCount,
    totalCount: 4,
    isComplete: approvedCount === 4,
  };
}

export function extractJoinedCandidate(
  row: Pick<PendingDocumentWithCandidate | PendingPaymentWithCandidate, 'candidates'>,
): { full_name: string; candidate_code: string } | null {
  if (!row.candidates) return null;
  if (Array.isArray(row.candidates)) {
    return row.candidates[0] ?? null;
  }
  return row.candidates;
}

export function inferPreviewKind(
  storagePath: string,
): 'pdf' | 'image' | 'other' {
  const lower = storagePath.trim().toLowerCase();
  if (lower.endsWith('.pdf')) return 'pdf';
  if (
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.png')
  ) {
    return 'image';
  }
  return 'other';
}

export interface FeePlanInput {
  total_fee: string | number;
  discount: string | number;
  note?: string | null;
}

export interface FeePlanUpsertPayload {
  candidate_id: string;
  total_fee: number;
  discount: number;
  note: string | null;
}

export function buildFeePlanUpsertPayload(
  candidateId: string,
  input: FeePlanInput,
):
  | { ok: true; payload: FeePlanUpsertPayload; netFee: number }
  | { ok: false; error: string } {
  const trimmedCandidateId = candidateId.trim();
  if (!trimmedCandidateId) {
    return { ok: false, error: 'Candidate identifier is missing.' };
  }

  const rawTotal = String(input.total_fee ?? '').trim();
  if (rawTotal === '') {
    return { ok: false, error: 'Please enter the total fee amount.' };
  }
  const totalFee = Number(rawTotal);
  if (!Number.isFinite(totalFee) || totalFee < 0) {
    return { ok: false, error: 'Total fee must be zero or a positive amount.' };
  }

  const rawDiscount = String(input.discount ?? '').trim();
  const discount = rawDiscount === '' ? 0 : Number(rawDiscount);
  if (!Number.isFinite(discount) || discount < 0) {
    return { ok: false, error: 'Discount must be zero or a positive amount.' };
  }
  if (discount > totalFee) {
    return {
      ok: false,
      error: 'Discount cannot exceed the total fee.',
    };
  }

  const cleanTotal = Math.round(totalFee * 100) / 100;
  const cleanDiscount = Math.round(discount * 100) / 100;
  const netFee = Math.round((cleanTotal - cleanDiscount) * 100) / 100;
  const cleanNote = (input.note ?? '').trim() || null;

  return {
    ok: true,
    payload: {
      candidate_id: trimmedCandidateId,
      total_fee: cleanTotal,
      discount: cleanDiscount,
      note: cleanNote,
    },
    netFee,
  };
}

export function hasCandidateFeePlan(
  feePlan: FeePlan | null | undefined,
  feeSummary: CandidateFeesSummary | null | undefined,
): boolean {
  if (feePlan) return true;
  if (!feeSummary) return false;
  return feeSummary.total_fee !== null && feeSummary.total_fee !== undefined;
}

export interface InstallmentInput {
  seq: string | number;
  due_date: string;
  amount: string | number;
}

export function buildInstallmentPayload(
  candidateId: string,
  input: InstallmentInput,
  existingSeqs: number[] = [],
):
  | {
      ok: true;
      payload: {
        candidate_id: string;
        seq: number;
        due_date: string;
        amount: number;
      };
    }
  | { ok: false; error: string } {
  const trimmedCandidateId = candidateId.trim();
  if (!trimmedCandidateId) {
    return { ok: false, error: 'Candidate identifier is missing.' };
  }

  const seqNum = Number(String(input.seq ?? '').trim());
  if (!Number.isInteger(seqNum) || seqNum < 1) {
    return {
      ok: false,
      error: 'Installment sequence must be a whole number starting from 1.',
    };
  }
  if (existingSeqs.includes(seqNum)) {
    return {
      ok: false,
      error: `Installment #${seqNum} already exists for this candidate.`,
    };
  }

  const dueDate = (input.due_date ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    return { ok: false, error: 'Please select a valid due date.' };
  }

  const amountNum = Number(String(input.amount ?? '').trim());
  if (!Number.isFinite(amountNum) || amountNum <= 0) {
    return {
      ok: false,
      error: 'Installment amount must be greater than ₹0.',
    };
  }

  return {
    ok: true,
    payload: {
      candidate_id: trimmedCandidateId,
      seq: seqNum,
      due_date: dueDate,
      amount: Math.round(amountNum * 100) / 100,
    },
  };
}

export function computeInstallmentMismatch(
  netFee: number | null | undefined,
  installments: Array<{ amount: number }>,
): {
  hasMismatch: boolean;
  installmentsTotal: number;
  netFee: number;
  difference: number;
} {
  if (netFee === null || netFee === undefined || Number.isNaN(Number(netFee))) {
    const sumOnly =
      Math.round(
        installments.reduce((acc, item) => acc + Number(item.amount || 0), 0) *
          100,
      ) / 100;
    return {
      hasMismatch: false,
      installmentsTotal: sumOnly,
      netFee: 0,
      difference: 0,
    };
  }

  const netPaise = Math.round(Number(netFee) * 100);
  const instPaise = Math.round(
    installments.reduce((acc, item) => acc + Number(item.amount || 0), 0) * 100,
  );
  const diffPaise = instPaise - netPaise;

  return {
    hasMismatch: diffPaise !== 0,
    installmentsTotal: instPaise / 100,
    netFee: netPaise / 100,
    difference: diffPaise / 100,
  };
}

/**
 * Finds the earliest installment whose state is not 'paid' and not 'submitted' (ordered by due_date asc, then seq asc).
 */
export function findNextDueInstallment(
  installments: InstallmentStatus[],
): InstallmentStatus | null {
  const eligible = installments.filter(
    (inst) => inst.state !== 'paid' && inst.state !== 'submitted',
  );
  if (eligible.length === 0) return null;

  const sorted = [...eligible].sort((a, b) => {
    const dateCmp = (a.due_date ?? '').localeCompare(b.due_date ?? '');
    if (dateCmp !== 0) return dateCmp;
    return Number(a.seq) - Number(b.seq);
  });

  return sorted[0] ?? null;
}

/**
 * Computes human-friendly relative due text for an installment:
 * e.g. "Due today", "Due in 3 days", "Overdue by 2 days", etc.
 * Uses today's date in Asia/Kolkata timezone.
 */
export function getInstallmentDueRelativeText(
  dueDate: string,
  state?: InstallmentStateValue | null,
  todayIso?: string,
): string {
  if (state === 'paid') return 'Paid';
  if (state === 'submitted') return 'Payment submitted';
  if (state === 'due_today') return 'Due today';

  const refToday = todayIso || getIndiaTodayIso();
  const dueMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(dueDate);
  const todayMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(refToday);

  if (!dueMatch || !todayMatch) {
    if (state === 'overdue') return 'Overdue';
    if (state === 'due_soon') return 'Due soon';
    return 'Upcoming';
  }

  const [, dy, dm, dd] = dueMatch;
  const [, ty, tm, td] = todayMatch;

  const dueUtc = Date.UTC(Number(dy), Number(dm) - 1, Number(dd));
  const todayUtc = Date.UTC(Number(ty), Number(tm) - 1, Number(td));
  const diffDays = Math.round((dueUtc - todayUtc) / (24 * 60 * 60 * 1000));

  if (diffDays === 0) {
    return 'Due today';
  }
  if (diffDays > 0) {
    return diffDays === 1 ? 'Due tomorrow' : `Due in ${diffDays} days`;
  }
  const absDays = Math.abs(diffDays);
  return absDays === 1 ? 'Overdue by 1 day' : `Overdue by ${absDays} days`;
}

export function sanitizePaymentFilename(
  rawName: string,
  ext: 'pdf' | 'jpg' | 'png',
): string {
  const withoutExt = rawName.trim().replace(/\.[a-z0-9]+$/i, '');
  const cleanedBase = withoutExt
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  const base = cleanedBase || 'payment_proof';
  return `${base}.${ext}`;
}

/**
 * Validates payment proof file (pdf, jpg, png, max 5 MB) and builds storage path:
 * `<candidate_id>/payments/<timestamp>-<filename>`
 */
export function validateAndBuildPaymentProofUpload(
  candidateId: string,
  file: { name: string; size: number; type?: string } | null | undefined,
  timestampMs = Date.now(),
):
  | { ok: true; storagePath: string; ext: 'pdf' | 'jpg' | 'png' }
  | { ok: false; error: string } {
  const trimmedCandidateId = candidateId.trim();
  if (!trimmedCandidateId) {
    return { ok: false, error: 'Candidate identifier is missing.' };
  }
  if (!file) {
    return {
      ok: false,
      error: 'Please choose a payment proof file (PDF, JPG, or PNG).',
    };
  }
  if (file.size <= 0) {
    return { ok: false, error: 'The selected proof file is empty.' };
  }
  if (file.size > MAX_DOCUMENT_BYTES) {
    return {
      ok: false,
      error: 'File is larger than 5 MB. Please choose a file up to 5 MB.',
    };
  }
  const ext = resolveDocumentExtension(file.name, file.type);
  if (!ext) {
    return {
      ok: false,
      error: 'Unsupported file format. Choose a PDF, JPG, or PNG file.',
    };
  }

  const safeFilename = sanitizePaymentFilename(file.name, ext);
  return {
    ok: true,
    ext,
    storagePath: `${trimmedCandidateId}/payments/${timestampMs}-${safeFilename}`,
  };
}

export interface CandidatePaymentCreateInput {
  candidate_id: string;
  installment_id?: string | null;
  amount: string | number;
  paid_on: string;
  reference: string;
  proof_path: string;
}

export interface CandidatePaymentInsertPayload {
  candidate_id: string;
  installment_id: string | null;
  amount: number;
  paid_on: string;
  reference: string;
  proof_path: string;
  status: 'pending';
}

export interface CandidatePaymentPayloadOptions {
  hasAnyInstallments?: boolean;
  payableInstallments?: ReadonlyArray<Pick<InstallmentStatus, 'id'>>;
}

/**
 * Returns installments whose state is not 'paid' and not 'submitted', sorted by seq ascending.
 */
export function filterPayableInstallments(
  installments: ReadonlyArray<InstallmentStatus>,
): InstallmentStatus[] {
  return [...installments]
    .filter((inst) => inst.state !== 'paid' && inst.state !== 'submitted')
    .sort((a, b) => Number(a.seq) - Number(b.seq));
}

/**
 * Computes pre-filled payment amount for an installment: max(0, amount - paid - pending_amount).
 */
export function computeInstallmentRemainingAmount(
  inst: Pick<InstallmentStatus, 'amount' | 'paid' | 'pending_amount'>,
): number {
  const raw =
    Number(inst.amount || 0) -
    Number(inst.paid || 0) -
    Number(inst.pending_amount || 0);
  return Math.max(0, Math.round(raw * 100) / 100);
}

/**
 * Formats an installment state code into a concise label for admin dropdowns.
 */
export function formatInstallmentStateLabel(
  state: InstallmentStateValue | null | undefined,
): string {
  switch (state) {
    case 'paid':
      return 'Paid';
    case 'submitted':
      return 'Awaiting confirmation';
    case 'overdue':
      return 'Overdue';
    case 'due_today':
      return 'Due today';
    case 'due_soon':
      return 'Due soon';
    case 'upcoming':
    default:
      return 'Upcoming';
  }
}

/**
 * Builds insert payload for candidate payment submission.
 * Always sets status = 'pending' and never sends confirmed_by or confirmed_at.
 */
export function buildCandidatePaymentInsertPayload(
  input: CandidatePaymentCreateInput,
  options?: CandidatePaymentPayloadOptions,
):
  | { ok: true; payload: CandidatePaymentInsertPayload }
  | { ok: false; error: string } {
  const candidateId = input.candidate_id.trim();
  if (!candidateId) {
    return { ok: false, error: 'Candidate identifier is missing.' };
  }

  const installmentId = (input.installment_id ?? '').trim() || null;

  if (options?.hasAnyInstallments) {
    if (
      options.payableInstallments &&
      options.payableInstallments.length === 0
    ) {
      return {
        ok: false,
        error:
          'All scheduled installments are already paid or awaiting confirmation.',
      };
    }
    if (!installmentId) {
      return {
        ok: false,
        error: 'Please select an installment to submit payment.',
      };
    }
    if (
      options.payableInstallments &&
      !options.payableInstallments.some((inst) => inst.id === installmentId)
    ) {
      return {
        ok: false,
        error:
          'The selected installment is no longer available. Please choose another installment.',
      };
    }
  }

  const amountNum = Number(String(input.amount ?? '').trim());
  if (!Number.isFinite(amountNum) || amountNum <= 0) {
    return { ok: false, error: 'Please enter a valid payment amount greater than ₹0.' };
  }

  const paidOn = (input.paid_on ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) {
    return { ok: false, error: 'Please select the payment date.' };
  }

  const reference = (input.reference ?? '').trim();
  if (!reference) {
    return {
      ok: false,
      error: 'Please enter the transaction reference or UTR number.',
    };
  }

  const proofPath = (input.proof_path ?? '').trim();
  if (!proofPath) {
    return { ok: false, error: 'Payment proof file is required.' };
  }

  return {
    ok: true,
    payload: {
      candidate_id: candidateId,
      installment_id: installmentId,
      amount: Math.round(amountNum * 100) / 100,
      paid_on: paidOn,
      reference,
      proof_path: proofPath,
      status: 'pending',
    },
  };
}

export function buildAdminPaymentDecisionPayload(
  adminUserId: string,
  decision: 'confirmed' | 'rejected',
  nowIso = new Date().toISOString(),
): {
  status: 'confirmed' | 'rejected';
  confirmed_by: string;
  confirmed_at: string;
} {
  return {
    status: decision,
    confirmed_by: adminUserId,
    confirmed_at: nowIso,
  };
}

/**
 * Admin can link unlinked pending or confirmed payments to an installment.
 */
export function canAdminLinkPayment(status: PaymentStatusValue): boolean {
  return status === 'pending' || status === 'confirmed';
}

/**
 * Admin sees a warning before confirming an unlinked payment when the candidate has installments.
 */
export function shouldWarnUnlinkedPaymentConfirm(
  payment: Pick<Payment, 'installment_id'>,
  candidateInstallmentCount: number,
): boolean {
  return !payment.installment_id && candidateInstallmentCount > 0;
}

/**
 * Builds the strict update payload for linking a payment to an installment.
 * Never sets amount, status, confirmed_by, or confirmed_at.
 */
export function buildAdminLinkInstallmentPayload(
  installmentId: string,
  validInstallmentIds?: ReadonlyArray<string>,
):
  | { ok: true; payload: { installment_id: string } }
  | { ok: false; error: string } {
  const trimmed = (installmentId ?? '').trim();
  if (!trimmed) {
    return {
      ok: false,
      error: 'Please select an installment to link this payment to.',
    };
  }
  if (validInstallmentIds && !validInstallmentIds.includes(trimmed)) {
    return {
      ok: false,
      error: 'Selected installment does not belong to this candidate.',
    };
  }
  return {
    ok: true,
    payload: {
      installment_id: trimmed,
    },
  };
}

export const DAYS_OF_WEEK: ReadonlyArray<{
  day: number;
  label: string;
  shortLabel: string;
}> = [
  { day: 1, label: 'Monday', shortLabel: 'Mon' },
  { day: 2, label: 'Tuesday', shortLabel: 'Tue' },
  { day: 3, label: 'Wednesday', shortLabel: 'Wed' },
  { day: 4, label: 'Thursday', shortLabel: 'Thu' },
  { day: 5, label: 'Friday', shortLabel: 'Fri' },
  { day: 6, label: 'Saturday', shortLabel: 'Sat' },
  { day: 7, label: 'Sunday', shortLabel: 'Sun' },
];

export function getDayOfWeekLabel(dayOfWeek: number): string {
  const found = DAYS_OF_WEEK.find((d) => d.day === Number(dayOfWeek));
  return found ? found.label : `Day ${dayOfWeek}`;
}

export function normalizeTimetableStatus(
  raw: string | null | undefined,
): TimetableStatusValue {
  const cleaned = (raw ?? '').trim().toLowerCase();
  if (cleaned === 'published') return 'published';
  if (cleaned === 'opted_out') return 'opted_out';
  return 'not_set';
}

export function getTimetableStatusLabel(
  raw: string | null | undefined,
): string {
  const status = normalizeTimetableStatus(raw);
  if (status === 'published') return 'Published';
  if (status === 'opted_out') return 'Opted out';
  return 'Not set';
}

/**
 * Parses "HH:MM" or "HH:MM:SS" into total minutes from midnight (0..1439), or null if invalid.
 */
export function parseTimeMinutes(
  rawTime: string | null | undefined,
): number | null {
  const trimmed = (rawTime ?? '').trim();
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (!match) return null;
  const hours = Number(match[1]);
  const mins = Number(match[2]);
  if (hours < 0 || hours > 23 || mins < 0 || mins > 59) return null;
  return hours * 60 + mins;
}

/**
 * Normalizes a database time ("18:30:00" or "18:30") to "HH:MM" for <input type="time">.
 */
export function normalizeTimeInput(
  rawTime: string | null | undefined,
): string {
  const total = parseTimeMinutes(rawTime);
  if (total === null) return '';
  const hh = String(Math.floor(total / 60)).padStart(2, '0');
  const mm = String(total % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Formats a 24-hour time string ("HH:MM" or "HH:MM:SS") in 12-hour format with AM/PM (e.g. "6:30 PM").
 */
export function formatTime12h(rawTime: string | null | undefined): string {
  const total = parseTimeMinutes(rawTime);
  if (total === null) return rawTime ? String(rawTime) : '—';
  const hours24 = Math.floor(total / 60);
  const mins = total % 60;
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  const minStr = String(mins).padStart(2, '0');
  return `${hours12}:${minStr} ${period}`;
}

export function formatTimeRange12h(
  startTime: string | null | undefined,
  endTime: string | null | undefined,
): string {
  return `${formatTime12h(startTime)} – ${formatTime12h(endTime)}`;
}

/**
 * Formats duration in minutes like "1 h 30 min", "2 h", or "45 min".
 */
export function formatDurationMinutes(
  durationMinutes: number | null | undefined,
): string {
  if (
    durationMinutes === null ||
    durationMinutes === undefined ||
    Number.isNaN(Number(durationMinutes))
  ) {
    return '0 min';
  }
  const total = Math.max(0, Math.round(Number(durationMinutes)));
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (hours > 0 && mins > 0) {
    return `${hours} h ${mins} min`;
  }
  if (hours > 0) {
    return `${hours} h`;
  }
  return `${mins} min`;
}

/**
 * Computes total hours across sessions (sum of duration_minutes / 60, formatted to one decimal).
 */
export function computeTotalSessionHours(
  sessions: Array<Pick<ClassSession, 'duration_minutes'>>,
): { totalMinutes: number; totalHoursFormatted: string } {
  const totalMinutes = sessions.reduce(
    (sum, s) => sum + Math.max(0, Number(s.duration_minutes) || 0),
    0,
  );
  const hours = totalMinutes / 60;
  return {
    totalMinutes,
    totalHoursFormatted: hours.toFixed(1),
  };
}

export interface DaySlotsGroup<TSlot extends TimetableSlot = TimetableSlot> {
  day: number;
  label: string;
  shortLabel: string;
  slots: TSlot[];
}

/**
 * Groups timetable slots into Monday (1) through Sunday (7), sorting slots within each day by start_time.
 */
export function groupTimetableSlotsByDay<
  TSlot extends TimetableSlot = TimetableSlot,
>(slots: TSlot[]): DaySlotsGroup<TSlot>[] {
  return DAYS_OF_WEEK.map(({ day, label, shortLabel }) => {
    const daySlots = slots
      .filter((s) => Number(s.day_of_week) === day)
      .sort((a, b) => {
        const startA = parseTimeMinutes(a.start_time) ?? 0;
        const startB = parseTimeMinutes(b.start_time) ?? 0;
        if (startA !== startB) return startA - startB;
        const endA = parseTimeMinutes(a.end_time) ?? 0;
        const endB = parseTimeMinutes(b.end_time) ?? 0;
        return endA - endB;
      });
    return { day, label, shortLabel, slots: daySlots };
  });
}

export interface TimetableSlotInput {
  day_of_week: number | string;
  start_time: string;
  end_time: string;
  meeting_link: string;
}

export interface TimetableSlotWritePayload {
  batch_id: string;
  sme_id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  meeting_link: string;
}

/**
 * Validates a timetable slot and builds the insert/update payload.
 * Enforces day_of_week in 1..7, end_time > start_time, and meeting_link starting with https://.
 */
export function buildTimetableSlotPayload(
  batchId: string,
  smeId: string,
  input: TimetableSlotInput,
):
  | { ok: true; payload: TimetableSlotWritePayload }
  | { ok: false; error: string } {
  const trimmedBatchId = batchId.trim();
  const trimmedSmeId = smeId.trim();
  if (!trimmedBatchId) {
    return { ok: false, error: 'Batch identifier is missing.' };
  }
  if (!trimmedSmeId) {
    return { ok: false, error: 'SME user identifier is missing.' };
  }

  const dayNum = Number(String(input.day_of_week ?? '').trim());
  if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 7) {
    return {
      ok: false,
      error: 'Please select a valid day of the week (Monday to Sunday).',
    };
  }

  const startMins = parseTimeMinutes(input.start_time);
  if (startMins === null) {
    return { ok: false, error: 'Please enter a valid start time.' };
  }

  const endMins = parseTimeMinutes(input.end_time);
  if (endMins === null) {
    return { ok: false, error: 'Please enter a valid end time.' };
  }

  if (endMins <= startMins) {
    return {
      ok: false,
      error: 'End time must be after the start time.',
    };
  }

  const link = (input.meeting_link ?? '').trim();
  if (!link.startsWith('https://')) {
    return {
      ok: false,
      error:
        'Meeting link must start with https:// (for example, https://meet.google.com/...).',
    };
  }

  try {
    const parsedUrl = new URL(link);
    if (parsedUrl.protocol !== 'https:' || !parsedUrl.hostname) {
      return {
        ok: false,
        error: 'Please enter a valid https:// meeting URL.',
      };
    }
  } catch {
    return {
      ok: false,
      error: 'Please enter a valid https:// meeting URL.',
    };
  }

  return {
    ok: true,
    payload: {
      batch_id: trimmedBatchId,
      sme_id: trimmedSmeId,
      day_of_week: dayNum,
      start_time: normalizeTimeInput(input.start_time),
      end_time: normalizeTimeInput(input.end_time),
      meeting_link: link,
    },
  };
}

export interface SessionInput {
  session_date: string;
  duration_minutes: number | string;
  topic: string;
  batch_topic_id?: string | null;
}

export interface SessionWritePayload {
  batch_id: string;
  sme_id: string;
  session_date: string;
  duration_minutes: number;
  topic: string;
  batch_topic_id?: string;
}

export function buildSessionPayload(
  batchId: string,
  smeId: string,
  input: SessionInput,
): { ok: true; payload: SessionWritePayload } | { ok: false; error: string } {
  const trimmedBatchId = batchId.trim();
  const trimmedSmeId = smeId.trim();
  if (!trimmedBatchId) {
    return { ok: false, error: 'Batch identifier is missing.' };
  }
  if (!trimmedSmeId) {
    return { ok: false, error: 'SME user identifier is missing.' };
  }

  const sessionDate = (input.session_date ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sessionDate)) {
    return { ok: false, error: 'Please select a valid session date.' };
  }

  const rawDuration = String(input.duration_minutes ?? '').trim();
  const durationNum = Number(rawDuration);
  if (!rawDuration || !Number.isInteger(durationNum) || durationNum <= 0) {
    return {
      ok: false,
      error: 'Duration must be a whole number of minutes greater than 0.',
    };
  }
  if (durationNum > 1440) {
    return {
      ok: false,
      error: 'Duration cannot exceed 1440 minutes (24 hours).',
    };
  }

  const topic = (input.topic ?? '').trim();
  if (!topic) {
    return { ok: false, error: 'Please enter the topic taught in this session.' };
  }

  const batchTopicId = (input.batch_topic_id ?? '').trim();
  const payload: SessionWritePayload = {
    batch_id: trimmedBatchId,
    sme_id: trimmedSmeId,
    session_date: sessionDate,
    duration_minutes: durationNum,
    topic,
  };
  if (batchTopicId) {
    payload.batch_topic_id = batchTopicId;
  }

  return {
    ok: true,
    payload,
  };
}

export function sortSessionsNewestFirst<
  TSession extends Pick<ClassSession, 'session_date' | 'id'>,
>(sessions: TSession[]): TSession[] {
  return [...sessions].sort((a, b) => {
    const dateCmp = (b.session_date ?? '').localeCompare(a.session_date ?? '');
    if (dateCmp !== 0) return dateCmp;
    return String(b.id ?? '').localeCompare(String(a.id ?? ''));
  });
}

/**
 * Formats an ISO date ("YYYY-MM-DD" or ISO timestamp) strictly as "DD-MMM-YYYY" (e.g. "06-Apr-2026").
 * Returns "" when empty/null so Excel cells stay clean, or caller can fall back to "—".
 */
export function formatDateDdMmmYyyy(
  dateStr: string | null | undefined,
): string {
  const trimmed = (dateStr ?? '').trim();
  if (!trimmed) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (!match) return trimmed;
  const [, year, month, day] = match;
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const monthIdx = Number(month) - 1;
  if (monthIdx < 0 || monthIdx > 11) return trimmed;
  return `${day}-${months[monthIdx]}-${year}`;
}

/**
 * Returns today's date in India (Asia/Kolkata) formatted as YYYY-MM-DD.
 */
export function getIndiaTodayIso(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function formatLocalIsoDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export type ReportFilePrefix =
  | 'fees-report'
  | 'batches-report'
  | 'placement-report';

export function buildReportFilename(
  prefix: ReportFilePrefix,
  now = new Date(),
): string {
  return `${prefix}-${formatLocalIsoDate(now)}.xlsx`;
}

export interface PlacementHandoverInput {
  handover_date: string;
  placement_member_id: string;
  notes?: string | null;
}

export function buildPlacementHandoverPayload(
  candidateId: string,
  adminUserId: string,
  input: PlacementHandoverInput,
):
  | { ok: true; payload: PlacementHandover }
  | { ok: false; error: string } {
  const trimmedCandidateId = candidateId.trim();
  const trimmedAdminId = adminUserId.trim();
  if (!trimmedCandidateId) {
    return { ok: false, error: 'Candidate identifier is missing.' };
  }
  if (!trimmedAdminId) {
    return { ok: false, error: 'Admin user identifier is missing.' };
  }

  const handoverDate = (input.handover_date ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(handoverDate)) {
    return { ok: false, error: 'Please select a valid handover date.' };
  }

  const memberId = (input.placement_member_id ?? '').trim();
  if (!memberId) {
    return {
      ok: false,
      error: 'Please select an active placement team member.',
    };
  }

  const cleanNotes = (input.notes ?? '').trim() || null;

  return {
    ok: true,
    payload: {
      candidate_id: trimmedCandidateId,
      handover_date: handoverDate,
      placement_member_id: memberId,
      notes: cleanNotes,
      created_by: trimmedAdminId,
    },
  };
}

export function formatHandoverStatusText(
  info:
    | {
        handed_over?: boolean | null;
        handover_date?: string | null;
        placement_member?: string | null;
      }
    | null
    | undefined,
): string {
  if (!info) return 'Not handed over';
  const hasHandover = Boolean(info.handed_over || info.handover_date);
  if (!hasHandover) return 'Not handed over';
  const formattedDate = formatDateDdMmmYyyy(info.handover_date) || '—';
  const memberName = (info.placement_member ?? '').trim() || 'Placement Team';
  return `Handed over on ${formattedDate} to ${memberName}`;
}

export interface CounsellorPortfolioMetrics {
  totalCandidates: number;
  totalPendingFees: number;
  overdueInstallmentsCount: number;
  handedOverCount: number;
  overdueCandidateIds: Set<string>;
}

export function computeCounsellorPortfolioMetrics(
  candidates: CandidateOverview[],
  installments: Array<Pick<InstallmentStatus, 'candidate_id' | 'state'>>,
): CounsellorPortfolioMetrics {
  const candidateIdSet = new Set(candidates.map((c) => c.candidate_id));
  const overdueCandidateIds = new Set<string>();
  let overdueInstallmentsCount = 0;

  for (const inst of installments) {
    if (
      candidateIdSet.has(inst.candidate_id) &&
      inst.state === 'overdue'
    ) {
      overdueInstallmentsCount += 1;
      overdueCandidateIds.add(inst.candidate_id);
    }
  }

  const totalPendingPaise = candidates.reduce((sum, c) => {
    const pendingVal = Number(c.pending ?? 0);
    return sum + (Number.isFinite(pendingVal) ? Math.round(pendingVal * 100) : 0);
  }, 0);

  const handedOverCount = candidates.filter((c) => Boolean(c.handed_over)).length;

  return {
    totalCandidates: candidates.length,
    totalPendingFees: totalPendingPaise / 100,
    overdueInstallmentsCount,
    handedOverCount,
    overdueCandidateIds,
  };
}

export interface CandidateFilterKeys {
  batch_id: string | null;
  program_id: string | null;
  counsellor_id: string | null;
}

export interface FeesReportFilters {
  batchFilter: string; // 'all' | '__unassigned__' | batch_id or batch_code
  programFilter: string; // 'all' | program_id or program name
  counsellorFilter: string; // 'all' | '__unassigned__' | counsellor_id or counsellor name
  onlyPendingPositive: boolean;
}

export interface FeesReportPreviewRow {
  candidate_id: string;
  candidate_code: string;
  full_name: string;
  program: string;
  module: string;
  batch_code: string;
  counsellor: string;
  net_fee: number;
  paid: number;
  pending: number;
  overdue_installments_count: number;
}

export interface FeesReportExcelRow {
  'Candidate Code': string;
  'Full Name': string;
  Program: string;
  Module: string;
  'Batch Code': string;
  Counsellor: string;
  'Net fee (INR)': number;
  'Paid (INR)': number;
  'Pending (INR)': number;
  'Overdue Installments': number;
}

function matchesCandidateBatchFilter(
  candidate: CandidateOverview,
  meta: CandidateFilterKeys | undefined,
  batchFilter: string,
): boolean {
  if (!batchFilter || batchFilter === 'all') return true;
  if (batchFilter === '__unassigned__') {
    return meta ? !meta.batch_id : !candidate.batch_code;
  }
  if (meta?.batch_id && meta.batch_id === batchFilter) return true;
  return (candidate.batch_code ?? '') === batchFilter;
}

function matchesCandidateProgramFilter(
  candidate: CandidateOverview,
  meta: CandidateFilterKeys | undefined,
  programFilter: string,
): boolean {
  if (!programFilter || programFilter === 'all') return true;
  if (meta?.program_id && meta.program_id === programFilter) return true;
  return (candidate.program ?? '') === programFilter;
}

function matchesCandidateCounsellorFilter(
  candidate: CandidateOverview,
  meta: CandidateFilterKeys | undefined,
  counsellorFilter: string,
): boolean {
  if (!counsellorFilter || counsellorFilter === 'all') return true;
  if (counsellorFilter === '__unassigned__') {
    return meta ? !meta.counsellor_id : !candidate.counsellor;
  }
  if (meta?.counsellor_id && meta.counsellor_id === counsellorFilter) {
    return true;
  }
  return (candidate.counsellor ?? '') === counsellorFilter;
}

export function buildFeesReportRows(
  candidates: CandidateOverview[],
  installments: Array<Pick<InstallmentStatus, 'candidate_id' | 'state'>>,
  filters: FeesReportFilters,
  metaByCandidateId?: Map<string, CandidateFilterKeys>,
): {
  previewRows: FeesReportPreviewRow[];
  excelRows: FeesReportExcelRow[];
} {
  const overdueCountByCandidate = new Map<string, number>();
  for (const inst of installments) {
    if (inst.state === 'overdue') {
      overdueCountByCandidate.set(
        inst.candidate_id,
        (overdueCountByCandidate.get(inst.candidate_id) ?? 0) + 1,
      );
    }
  }

  const sortedCandidates = [...candidates].sort((a, b) =>
    (a.candidate_code ?? '').localeCompare(b.candidate_code ?? '', undefined, {
      numeric: true,
      sensitivity: 'base',
    }),
  );

  const previewRows: FeesReportPreviewRow[] = [];
  const excelRows: FeesReportExcelRow[] = [];

  for (const c of sortedCandidates) {
    const meta = metaByCandidateId?.get(c.candidate_id);
    if (!matchesCandidateBatchFilter(c, meta, filters.batchFilter)) continue;
    if (!matchesCandidateProgramFilter(c, meta, filters.programFilter)) continue;
    if (!matchesCandidateCounsellorFilter(c, meta, filters.counsellorFilter)) {
      continue;
    }

    const netFee = Math.round(Number(c.net_fee ?? 0) * 100) / 100;
    const paid = Math.round(Number(c.paid ?? 0) * 100) / 100;
    const pending = Math.round(Number(c.pending ?? 0) * 100) / 100;

    if (filters.onlyPendingPositive && pending <= 0) continue;

    const overdueCount = overdueCountByCandidate.get(c.candidate_id) ?? 0;

    const row: FeesReportPreviewRow = {
      candidate_id: c.candidate_id,
      candidate_code: c.candidate_code,
      full_name: c.full_name,
      program: c.program || '—',
      module: c.module || '—',
      batch_code: c.batch_code || 'Unassigned',
      counsellor: c.counsellor || '—',
      net_fee: netFee,
      paid,
      pending,
      overdue_installments_count: overdueCount,
    };

    previewRows.push(row);
    excelRows.push({
      'Candidate Code': c.candidate_code,
      'Full Name': c.full_name,
      Program: c.program || '',
      Module: c.module || '',
      'Batch Code': c.batch_code || '',
      Counsellor: c.counsellor || '',
      'Net fee (INR)': netFee,
      'Paid (INR)': paid,
      'Pending (INR)': pending,
      'Overdue Installments': overdueCount,
    });
  }

  return { previewRows, excelRows };
}

export interface BatchesReportFilters {
  moduleFilter: string; // 'all' | module_id
  modeFilter: 'all' | 'online' | 'offline';
}

export interface BatchesReportPreviewRow {
  batch_id: string;
  batch_code: string;
  module: string;
  mode: 'online' | 'offline';
  start_date_formatted: string;
  candidates_count: number;
  smes_count: number;
  timetable_status: TimetableStatusValue;
  timetable_status_label: string;
}

export interface BatchesReportExcelRow {
  'Batch Code': string;
  Module: string;
  Mode: string;
  'Start Date': string;
  'Candidates Count': number;
  'SMEs Count': number;
  'Timetable Status': string;
}

export function buildBatchesReportRows(
  batches: Batch[],
  modules: Array<Pick<Module, 'id' | 'code' | 'name'>>,
  candidateBatchRows: Array<{ batch_id: string | null }>,
  batchSmes: BatchSme[],
  filters: BatchesReportFilters,
): {
  previewRows: BatchesReportPreviewRow[];
  excelRows: BatchesReportExcelRow[];
} {
  const moduleById = new Map(modules.map((m) => [m.id, m]));

  const candidateCountByBatch = new Map<string, number>();
  for (const c of candidateBatchRows) {
    if (c.batch_id) {
      candidateCountByBatch.set(
        c.batch_id,
        (candidateCountByBatch.get(c.batch_id) ?? 0) + 1,
      );
    }
  }

  const smeSetByBatch = new Map<string, Set<string>>();
  for (const bs of batchSmes) {
    let set = smeSetByBatch.get(bs.batch_id);
    if (!set) {
      set = new Set<string>();
      smeSetByBatch.set(bs.batch_id, set);
    }
    set.add(bs.sme_id);
  }

  const sortedBatches = [...batches].sort((a, b) =>
    (a.batch_code ?? '').localeCompare(b.batch_code ?? '', undefined, {
      numeric: true,
      sensitivity: 'base',
    }),
  );

  const previewRows: BatchesReportPreviewRow[] = [];
  const excelRows: BatchesReportExcelRow[] = [];

  for (const b of sortedBatches) {
    if (
      filters.moduleFilter &&
      filters.moduleFilter !== 'all' &&
      b.module_id !== filters.moduleFilter
    ) {
      continue;
    }
    if (
      filters.modeFilter &&
      filters.modeFilter !== 'all' &&
      b.mode !== filters.modeFilter
    ) {
      continue;
    }

    const mod = moduleById.get(b.module_id);
    const modLabel = mod ? `${mod.code} — ${mod.name}` : '—';
    const startDateFormatted = formatDateDdMmmYyyy(b.start_date);
    const candidatesCount = candidateCountByBatch.get(b.id) ?? 0;
    const smesCount = smeSetByBatch.get(b.id)?.size ?? 0;
    const ttStatus = normalizeTimetableStatus(b.timetable_status);
    const ttLabel = getTimetableStatusLabel(b.timetable_status);
    const modeLabel = b.mode === 'offline' ? 'Offline' : 'Online';

    previewRows.push({
      batch_id: b.id,
      batch_code: b.batch_code,
      module: modLabel,
      mode: b.mode,
      start_date_formatted: startDateFormatted || '—',
      candidates_count: candidatesCount,
      smes_count: smesCount,
      timetable_status: ttStatus,
      timetable_status_label: ttLabel,
    });

    excelRows.push({
      'Batch Code': b.batch_code,
      Module: mod ? `${mod.code} - ${mod.name}` : '',
      Mode: modeLabel,
      'Start Date': startDateFormatted,
      'Candidates Count': candidatesCount,
      'SMEs Count': smesCount,
      'Timetable Status': ttLabel,
    });
  }

  return { previewRows, excelRows };
}

export interface PlacementReportFilters {
  handedOverFilter: 'all' | 'yes' | 'no';
  batchFilter: string; // 'all' | '__unassigned__' | batch_id or batch_code
  counsellorFilter: string; // 'all' | '__unassigned__' | counsellor_id or counsellor name
}

export interface PlacementReportPreviewRow {
  candidate_id: string;
  candidate_code: string;
  full_name: string;
  batch_code: string;
  counsellor: string;
  handed_over: boolean;
  handed_over_label: 'Yes' | 'No';
  handover_date_formatted: string;
  placement_member: string;
}

export interface PlacementReportExcelRow {
  'Candidate Code': string;
  'Full Name': string;
  'Batch Code': string;
  Counsellor: string;
  'Handed Over': 'Yes' | 'No';
  'Handover Date': string;
  'Placement Team Member': string;
}

export function buildPlacementReportRows(
  candidates: CandidateOverview[],
  filters: PlacementReportFilters,
  metaByCandidateId?: Map<string, CandidateFilterKeys>,
): {
  previewRows: PlacementReportPreviewRow[];
  excelRows: PlacementReportExcelRow[];
} {
  const sortedCandidates = [...candidates].sort((a, b) =>
    (a.candidate_code ?? '').localeCompare(b.candidate_code ?? '', undefined, {
      numeric: true,
      sensitivity: 'base',
    }),
  );

  const previewRows: PlacementReportPreviewRow[] = [];
  const excelRows: PlacementReportExcelRow[] = [];

  for (const c of sortedCandidates) {
    const isHandedOver = Boolean(c.handed_over);
    if (filters.handedOverFilter === 'yes' && !isHandedOver) continue;
    if (filters.handedOverFilter === 'no' && isHandedOver) continue;

    const meta = metaByCandidateId?.get(c.candidate_id);
    if (!matchesCandidateBatchFilter(c, meta, filters.batchFilter)) continue;
    if (!matchesCandidateCounsellorFilter(c, meta, filters.counsellorFilter)) {
      continue;
    }

    const handoverDateFormatted = isHandedOver
      ? formatDateDdMmmYyyy(c.handover_date)
      : '';
    const handedOverLabel: 'Yes' | 'No' = isHandedOver ? 'Yes' : 'No';

    previewRows.push({
      candidate_id: c.candidate_id,
      candidate_code: c.candidate_code,
      full_name: c.full_name,
      batch_code: c.batch_code || 'Unassigned',
      counsellor: c.counsellor || '—',
      handed_over: isHandedOver,
      handed_over_label: handedOverLabel,
      handover_date_formatted: handoverDateFormatted || '—',
      placement_member: isHandedOver ? c.placement_member || '—' : '—',
    });

    excelRows.push({
      'Candidate Code': c.candidate_code,
      'Full Name': c.full_name,
      'Batch Code': c.batch_code || '',
      Counsellor: c.counsellor || '',
      'Handed Over': handedOverLabel,
      'Handover Date': handoverDateFormatted,
      'Placement Team Member': isHandedOver ? c.placement_member || '' : '',
    });
  }

  return { previewRows, excelRows };
}

/**
 * Validates new password rules:
 * - Minimum 8 characters
 * - At least one letter [a-zA-Z]
 * - At least one number [0-9]
 * - Both fields must match
 */
export function validatePasswordRules(
  password: string,
  confirmPassword: string,
): { ok: true } | { ok: false; error: string } {
  if (!password) {
    return { ok: false, error: 'New password is required.' };
  }
  if (password.length < 8) {
    return {
      ok: false,
      error: 'Password must be at least 8 characters long.',
    };
  }
  if (!/[a-zA-Z]/.test(password)) {
    return {
      ok: false,
      error: 'Password must contain at least one letter.',
    };
  }
  if (!/[0-9]/.test(password)) {
    return {
      ok: false,
      error: 'Password must contain at least one number.',
    };
  }
  if (password !== confirmPassword) {
    return {
      ok: false,
      error: 'New password and confirmation do not match.',
    };
  }
  return { ok: true };
}

export const TICKET_CATEGORIES: ReadonlyArray<{
  value: TicketCategory;
  label: string;
}> = [
  { value: 'fees_payments', label: 'Fees & payments' },
  { value: 'documents', label: 'Documents' },
  { value: 'timetable_classes', label: 'Timetable & classes' },
  { value: 'technical', label: 'Technical problem' },
  { value: 'other', label: 'Other' },
];

export function getTicketCategoryLabel(
  category: TicketCategory | string | null | undefined,
): string {
  const found = TICKET_CATEGORIES.find((c) => c.value === category);
  return found ? found.label : (category ?? 'Other');
}

export function getTicketStatusLabel(
  status: TicketStatus | string | null | undefined,
): string {
  switch (status) {
    case 'open':
      return 'Open';
    case 'in_progress':
      return 'In progress';
    case 'resolved':
      return 'Resolved';
    case 'closed':
      return 'Closed';
    default:
      return status ? String(status) : 'Open';
  }
}

export interface TicketCreateInput {
  id: string;
  candidate_id: string;
  category: TicketCategory;
  subject: string;
  description: string;
  attachment_path?: string | null;
}

export interface TicketInsertPayload {
  id: string;
  candidate_id: string;
  category: TicketCategory;
  subject: string;
  description: string;
  attachment_path: string | null;
}

/**
 * Validates and builds insert payload for a new ticket.
 * Rules:
 * - subject: 3 to 150 characters
 * - description: 3 to 4000 characters
 * - category: valid TicketCategory
 * - NEVER sends status or ticket_code (database assigns default status and generates ticket_code).
 */
export function buildTicketCreatePayload(
  input: TicketCreateInput,
): { ok: true; payload: TicketInsertPayload } | { ok: false; error: string } {
  const id = (input.id ?? '').trim();
  const candidateId = (input.candidate_id ?? '').trim();
  const subject = (input.subject ?? '').trim();
  const description = (input.description ?? '').trim();
  const category = input.category;

  if (!id) {
    return { ok: false, error: 'Ticket identifier is missing.' };
  }
  if (!candidateId) {
    return { ok: false, error: 'Candidate identifier is missing.' };
  }
  if (
    !['fees_payments', 'documents', 'timetable_classes', 'technical', 'other'].includes(
      category,
    )
  ) {
    return { ok: false, error: 'Please select a valid ticket category.' };
  }
  if (subject.length < 3 || subject.length > 150) {
    return {
      ok: false,
      error: 'Subject must be between 3 and 150 characters.',
    };
  }
  if (description.length < 3 || description.length > 4000) {
    return {
      ok: false,
      error: 'Description must be between 3 and 4000 characters.',
    };
  }

  return {
    ok: true,
    payload: {
      id,
      candidate_id: candidateId,
      category,
      subject,
      description,
      attachment_path: (input.attachment_path ?? '').trim() || null,
    },
  };
}

export interface TicketMessageInput {
  ticket_id: string;
  body: string;
  attachment_path?: string | null;
}

export interface TicketMessageInsertPayload {
  ticket_id: string;
  body: string;
  attachment_path: string | null;
}

/**
 * Validates and builds insert payload for a ticket reply.
 * Never sends author_id or author_role (set by database trigger/session).
 */
export function buildTicketMessagePayload(
  input: TicketMessageInput,
): { ok: true; payload: TicketMessageInsertPayload } | { ok: false; error: string } {
  const ticketId = (input.ticket_id ?? '').trim();
  const body = (input.body ?? '').trim();

  if (!ticketId) {
    return { ok: false, error: 'Ticket identifier is missing.' };
  }
  if (!body) {
    return { ok: false, error: 'Message body cannot be empty.' };
  }
  if (body.length > 4000) {
    return { ok: false, error: 'Message cannot exceed 4000 characters.' };
  }

  return {
    ok: true,
    payload: {
      ticket_id: ticketId,
      body,
      attachment_path: (input.attachment_path ?? '').trim() || null,
    },
  };
}

/**
 * Validates ticket attachment file (pdf, jpg, png, max 5 MB) and builds storage path:
 * `<candidate_id>/tickets/<ticket_id>/<timestamp>-<filename>`
 */
export function validateAndBuildTicketAttachmentUpload(
  candidateId: string,
  ticketId: string,
  file: { name: string; size: number; type?: string } | null | undefined,
  timestampMs = Date.now(),
):
  | { ok: true; storagePath: string; ext: 'pdf' | 'jpg' | 'png' }
  | { ok: false; error: string } {
  const trimmedCandidateId = candidateId.trim();
  const trimmedTicketId = ticketId.trim();
  if (!trimmedCandidateId) {
    return { ok: false, error: 'Candidate identifier is missing.' };
  }
  if (!trimmedTicketId) {
    return { ok: false, error: 'Ticket identifier is missing.' };
  }
  if (!file) {
    return {
      ok: false,
      error: 'Please choose an attachment file (PDF, JPG, or PNG).',
    };
  }
  if (file.size <= 0) {
    return { ok: false, error: 'The selected attachment file is empty.' };
  }
  if (file.size > MAX_DOCUMENT_BYTES) {
    return {
      ok: false,
      error: 'File is larger than 5 MB. Please choose a file up to 5 MB.',
    };
  }
  const ext = resolveDocumentExtension(file.name, file.type);
  if (!ext) {
    return {
      ok: false,
      error: 'Unsupported file format. Choose a PDF, JPG, or PNG file.',
    };
  }

  const safeFilename = sanitizePaymentFilename(file.name, ext);
  return {
    ok: true,
    ext,
    storagePath: `${trimmedCandidateId}/tickets/${trimmedTicketId}/${timestampMs}-${safeFilename}`,
  };
}

/**
 * Formats timestamp as DD-MMM-YYYY with 12-hour time in Asia/Kolkata timezone.
 * e.g. "06-Nov-2026, 03:45 PM"
 */
export function formatTicketDateTime(isoStr: string | null | undefined): string {
  if (!isoStr) return '—';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return formatDate(isoStr);
  const formatter = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  const parts = formatter.formatToParts(d);
  const partMap: Record<string, string> = {};
  for (const part of parts) {
    partMap[part.type] = part.value;
  }
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const day = partMap.day ?? '01';
  const monthIdx = Number(partMap.month ?? '1') - 1;
  const month = months[monthIdx] ?? 'Jan';
  const year = partMap.year ?? '2026';
  const hour = partMap.hour ?? '12';
  const minute = partMap.minute ?? '00';
  const dayPeriod = (partMap.dayPeriod ?? 'AM').toUpperCase();
  return `${day}-${month}-${year}, ${hour}:${minute} ${dayPeriod}`;
}

export interface ConsentAcceptanceInputRow {
  candidate_id: string;
  clause_id: string;
  typed_name: string;
}

/**
 * Validates candidate signature and builds insert rows for consent_acceptances.
 * Strictly never sends accepted_at (server trigger or defaults handle timestamp).
 */
export function buildConsentAcceptancePayloads(
  candidateId: string,
  clauseIds: string[],
  typedName: string,
):
  | { ok: true; payloads: ConsentAcceptanceInputRow[] }
  | { ok: false; error: string } {
  const trimmedId = candidateId.trim();
  const trimmedName = typedName.trim();
  if (!trimmedId) {
    return { ok: false, error: 'Candidate identifier is missing.' };
  }
  if (!clauseIds || clauseIds.length === 0) {
    return { ok: false, error: 'No clauses to accept.' };
  }
  if (trimmedName.length < 2) {
    return {
      ok: false,
      error: 'Please type your full name (at least 2 characters) as your signature.',
    };
  }

  const payloads: ConsentAcceptanceInputRow[] = clauseIds.map((clauseId) => ({
    candidate_id: trimmedId,
    clause_id: clauseId,
    typed_name: trimmedName,
  }));

  return { ok: true, payloads };
}

/**
 * Extract 1-2 letter initials for user/candidate avatars.
 */
export function getInitials(name?: string | null): string {
  if (!name) return 'CD';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'CD';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/**
 * Human label for v_onboarding_status.photo_status
 */
export function formatPhotoStatusLabel(
  status: string | null | undefined,
): string {
  const normalized = (status ?? '').toLowerCase().trim();
  if (normalized === 'approved') return 'Approved';
  if (normalized === 'pending') return 'Pending';
  if (normalized === 'rejected') return 'Rejected';
  return 'Missing';
}

/**
 * Human label for consent acceptance status
 */
export function formatConsentStatusLabel(
  consentsAccepted: number | null | undefined,
  consentsRequired: number | null | undefined,
): string {
  const accepted = Number(consentsAccepted ?? 0);
  const required = Number(consentsRequired ?? 0);
  if (required > 0 && accepted >= required) return 'Accepted';
  return 'Pending';
}

/**
 * Determines whether mandatory onboarding requirements are incomplete:
 * Candidate must have profile photo uploaded, all required consents accepted,
 * education details saved, work background saved, and CV uploaded.
 */
export function isMandatoryOnboardingIncomplete(
  onboardingStatus:
    | {
        photo_status?: string | null;
        consents_accepted?: number | null;
        consents_required?: number | null;
        education_done?: boolean | null;
        work_done?: boolean | null;
        cv_done?: boolean | null;
        onboarding_complete?: boolean | null;
      }
    | null
    | undefined,
  documents: CandidateDocument[] = [],
  extras?: {
    hasEducation?: boolean;
    hasWork?: boolean;
    hasCv?: boolean;
  },
): boolean {
  const hasProfilePhotoDoc = documents.some(
    (d) => d.doc_type === 'profile_photo',
  );
  const photoStatus = (onboardingStatus?.photo_status ?? '').toLowerCase();
  const hasPhoto =
    hasProfilePhotoDoc || (photoStatus !== '' && photoStatus !== 'missing');

  const consentsAccepted = Number(onboardingStatus?.consents_accepted ?? 0);
  const consentsRequired = Number(onboardingStatus?.consents_required ?? 0);
  const hasConsents =
    consentsRequired > 0 ? consentsAccepted >= consentsRequired : false;

  const hasEducation = Boolean(
    onboardingStatus?.education_done ?? extras?.hasEducation,
  );
  const hasWork = Boolean(onboardingStatus?.work_done ?? extras?.hasWork);
  const hasCv = Boolean(onboardingStatus?.cv_done ?? extras?.hasCv);

  return !(hasPhoto && hasConsents && hasEducation && hasWork && hasCv);
}

/**
 * A candidate may access the portal while status is 'enrolled', 'in_training', or 'certified'.
 * Only block access when profiles.active is false or candidates.status is 'dropped'.
 */
export function isCandidatePortalBlocked(
  profileActive: boolean | null | undefined,
  candidateStatus: Candidate['status'] | string | null | undefined,
): boolean {
  if (!profileActive) return true;
  return candidateStatus === 'dropped';
}

export interface EducationFormInput {
  ssc_year: string | number;
  ssc_percent: string | number;
  hsc_na: boolean;
  hsc_year: string | number;
  hsc_percent: string | number;
  diploma_na: boolean;
  diploma_stream: string;
  diploma_year: string | number;
  diploma_percent: string | number;
  graduation_na: boolean;
  graduation_stream: string;
  graduation_degree: string;
  graduation_year: string | number;
  graduation_percent: string | number;
  graduation_university: string;
  pg_na: boolean;
  pg_stream: string;
  pg_degree: string;
  pg_year: string | number;
  pg_percent: string | number;
  pg_university: string;
}

function validateEducationYear(
  raw: string | number | null | undefined,
  label: string,
  maxYear: number,
): { ok: true; value: number } | { ok: false; error: string } {
  const str = String(raw ?? '').trim();
  if (!str) {
    return { ok: false, error: `${label} passing year is required.` };
  }
  if (!/^\d{4}$/.test(str)) {
    return {
      ok: false,
      error: `${label} year must be a whole 4-digit year between 1980 and ${maxYear}.`,
    };
  }
  const num = Number(str);
  if (!Number.isInteger(num) || num < 1980 || num > maxYear) {
    return {
      ok: false,
      error: `${label} year must be between 1980 and ${maxYear}.`,
    };
  }
  return { ok: true, value: num };
}

function validateEducationPercent(
  raw: string | number | null | undefined,
  label: string,
): { ok: true; value: number } | { ok: false; error: string } {
  const str = String(raw ?? '').trim();
  if (!str) {
    return { ok: false, error: `${label} percentage is required.` };
  }
  if (!/^\d+(\.\d{1,2})?$/.test(str)) {
    return {
      ok: false,
      error: `${label} percentage must be between 0 and 100 with up to 2 decimal places.`,
    };
  }
  const num = Number(str);
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    return {
      ok: false,
      error: `${label} percentage must be between 0 and 100.`,
    };
  }
  return { ok: true, value: Math.round(num * 100) / 100 };
}

/**
 * Validates candidate education form values and produces the upsert payload for `candidate_education`.
 */
export function validateAndBuildEducationPayload(
  candidateId: string,
  input: EducationFormInput,
  currentYear = new Date().getFullYear(),
):
  | { ok: true; payload: CandidateEducation }
  | { ok: false; error: string } {
  const trimmedCandidateId = candidateId.trim();
  if (!trimmedCandidateId) {
    return { ok: false, error: 'Candidate identifier is missing.' };
  }

  const maxYear = currentYear + 1;

  // 1. Cross-section rules
  if (input.diploma_na && input.graduation_na) {
    return {
      ok: false,
      error:
        'At least one of Engineering diploma or Graduation must be entered.',
    };
  }

  if (input.hsc_na && input.diploma_na) {
    return {
      ok: false,
      error:
        'HSC can be marked "Not applicable" only when an Engineering diploma is entered.',
    };
  }

  // 2. SSC (always required)
  const sscYear = validateEducationYear(input.ssc_year, 'SSC', maxYear);
  if (!sscYear.ok) return sscYear;
  const sscPercent = validateEducationPercent(input.ssc_percent, 'SSC');
  if (!sscPercent.ok) return sscPercent;

  // 3. HSC
  let hscYearVal: number | null = null;
  let hscPercentVal: number | null = null;
  if (!input.hsc_na) {
    const y = validateEducationYear(input.hsc_year, 'HSC', maxYear);
    if (!y.ok) return y;
    const p = validateEducationPercent(input.hsc_percent, 'HSC');
    if (!p.ok) return p;
    hscYearVal = y.value;
    hscPercentVal = p.value;
  }

  // 4. Engineering diploma
  let diplomaStreamVal: string | null = null;
  let diplomaYearVal: number | null = null;
  let diplomaPercentVal: number | null = null;
  if (!input.diploma_na) {
    const stream = (input.diploma_stream ?? '').trim();
    if (!stream) {
      return { ok: false, error: 'Engineering diploma stream is required.' };
    }
    const y = validateEducationYear(
      input.diploma_year,
      'Engineering diploma',
      maxYear,
    );
    if (!y.ok) return y;
    const p = validateEducationPercent(
      input.diploma_percent,
      'Engineering diploma',
    );
    if (!p.ok) return p;
    diplomaStreamVal = stream;
    diplomaYearVal = y.value;
    diplomaPercentVal = p.value;
  }

  // 5. Graduation
  let gradStreamVal: string | null = null;
  let gradDegreeVal: string | null = null;
  let gradYearVal: number | null = null;
  let gradPercentVal: number | null = null;
  let gradUniVal: string | null = null;
  if (!input.graduation_na) {
    const stream = (input.graduation_stream ?? '').trim();
    const degree = (input.graduation_degree ?? '').trim();
    const uni = (input.graduation_university ?? '').trim();
    if (!stream) {
      return { ok: false, error: 'Graduation stream is required.' };
    }
    if (!degree) {
      return { ok: false, error: 'Graduation degree is required.' };
    }
    const y = validateEducationYear(
      input.graduation_year,
      'Graduation',
      maxYear,
    );
    if (!y.ok) return y;
    const p = validateEducationPercent(input.graduation_percent, 'Graduation');
    if (!p.ok) return p;
    if (!uni) {
      return { ok: false, error: 'Graduation university is required.' };
    }
    gradStreamVal = stream;
    gradDegreeVal = degree;
    gradYearVal = y.value;
    gradPercentVal = p.value;
    gradUniVal = uni;
  }

  // 6. Post graduation
  let pgStreamVal: string | null = null;
  let pgDegreeVal: string | null = null;
  let pgYearVal: number | null = null;
  let pgPercentVal: number | null = null;
  let pgUniVal: string | null = null;
  if (!input.pg_na) {
    const stream = (input.pg_stream ?? '').trim();
    const degree = (input.pg_degree ?? '').trim();
    const uni = (input.pg_university ?? '').trim();
    if (!stream) {
      return { ok: false, error: 'Post graduation stream is required.' };
    }
    if (!degree) {
      return { ok: false, error: 'Post graduation degree is required.' };
    }
    const y = validateEducationYear(
      input.pg_year,
      'Post graduation',
      maxYear,
    );
    if (!y.ok) return y;
    const p = validateEducationPercent(input.pg_percent, 'Post graduation');
    if (!p.ok) return p;
    if (!uni) {
      return { ok: false, error: 'Post graduation university is required.' };
    }
    pgStreamVal = stream;
    pgDegreeVal = degree;
    pgYearVal = y.value;
    pgPercentVal = p.value;
    pgUniVal = uni;
  }

  return {
    ok: true,
    payload: {
      candidate_id: trimmedCandidateId,
      ssc_year: sscYear.value,
      ssc_percent: sscPercent.value,
      hsc_na: Boolean(input.hsc_na),
      hsc_year: hscYearVal,
      hsc_percent: hscPercentVal,
      diploma_na: Boolean(input.diploma_na),
      diploma_stream: diplomaStreamVal,
      diploma_year: diplomaYearVal,
      diploma_percent: diplomaPercentVal,
      graduation_na: Boolean(input.graduation_na),
      graduation_stream: gradStreamVal,
      graduation_degree: gradDegreeVal,
      graduation_year: gradYearVal,
      graduation_percent: gradPercentVal,
      graduation_university: gradUniVal,
      pg_na: Boolean(input.pg_na),
      pg_stream: pgStreamVal,
      pg_degree: pgDegreeVal,
      pg_year: pgYearVal,
      pg_percent: pgPercentVal,
      pg_university: pgUniVal,
    },
  };
}

export interface WorkFormInput {
  work_type: WorkTypeValue;
  total_exp_years: string | number;
  sap_consultant_exp_years: string | number;
  sap_end_user_exp_years: string | number;
  relevant_domain_exp_years: string | number;
  current_ctc_lakhs: string | number;
  notice_period_months: string | number;
}

function validateHalfYearExperience(
  raw: string | number | null | undefined,
  label: string,
): { ok: true; value: number } | { ok: false; error: string } {
  const str = String(raw ?? '').trim();
  if (!str) {
    return { ok: false, error: `${label} is required.` };
  }
  const num = Number(str);
  if (!Number.isFinite(num) || num < 0 || num > 60) {
    return {
      ok: false,
      error: `${label} must be between 0 and 60 years.`,
    };
  }
  const scaled = Math.round(num * 1000);
  if (Math.abs(num * 1000 - scaled) > 1e-6 || scaled % 500 !== 0) {
    return {
      ok: false,
      error: `${label} must be in steps of 0.5 years (e.g. 0, 0.5, 1, 2.5).`,
    };
  }
  return { ok: true, value: scaled / 1000 };
}

/**
 * Validates candidate work background and builds the upsert payload for `candidate_work`.
 */
export function validateAndBuildWorkPayload(
  candidateId: string,
  input: WorkFormInput,
): { ok: true; payload: CandidateWork } | { ok: false; error: string } {
  const trimmedCandidateId = candidateId.trim();
  if (!trimmedCandidateId) {
    return { ok: false, error: 'Candidate identifier is missing.' };
  }

  if (input.work_type === 'fresher') {
    return {
      ok: true,
      payload: {
        candidate_id: trimmedCandidateId,
        work_type: 'fresher',
        total_exp_years: null,
        sap_consultant_exp_years: null,
        sap_end_user_exp_years: null,
        relevant_domain_exp_years: null,
        current_ctc_lakhs: null,
        notice_period_months: null,
      },
    };
  }

  if (input.work_type !== 'professional') {
    return { ok: false, error: 'Please select Fresher or Working professional.' };
  }

  const totalExp = validateHalfYearExperience(
    input.total_exp_years,
    'Total experience',
  );
  if (!totalExp.ok) return totalExp;

  const sapConsExp = validateHalfYearExperience(
    input.sap_consultant_exp_years,
    'SAP consultant experience',
  );
  if (!sapConsExp.ok) return sapConsExp;

  const sapUserExp = validateHalfYearExperience(
    input.sap_end_user_exp_years,
    'SAP end-user experience',
  );
  if (!sapUserExp.ok) return sapUserExp;

  const domainExp = validateHalfYearExperience(
    input.relevant_domain_exp_years,
    'Relevant domain experience',
  );
  if (!domainExp.ok) return domainExp;

  if (sapConsExp.value > totalExp.value) {
    return {
      ok: false,
      error: 'SAP consultant experience cannot exceed total experience.',
    };
  }
  if (sapUserExp.value > totalExp.value) {
    return {
      ok: false,
      error: 'SAP end-user experience cannot exceed total experience.',
    };
  }
  if (domainExp.value > totalExp.value) {
    return {
      ok: false,
      error: 'Relevant domain experience cannot exceed total experience.',
    };
  }

  const rawCtc = String(input.current_ctc_lakhs ?? '').trim();
  if (!rawCtc) {
    return { ok: false, error: 'Current CTC (in LPA) is required.' };
  }
  const ctcNum = Number(rawCtc);
  if (!Number.isFinite(ctcNum) || ctcNum < 0) {
    return {
      ok: false,
      error: 'Current CTC must be a valid non-negative number (₹ LPA).',
    };
  }

  const rawNotice = String(input.notice_period_months ?? '').trim();
  if (!rawNotice) {
    return { ok: false, error: 'Notice period (in months) is required.' };
  }
  if (!/^\d+$/.test(rawNotice)) {
    return {
      ok: false,
      error: 'Notice period must be a whole number of months from 0 to 12.',
    };
  }
  const noticeNum = Number(rawNotice);
  if (!Number.isInteger(noticeNum) || noticeNum < 0 || noticeNum > 12) {
    return {
      ok: false,
      error: 'Notice period must be between 0 and 12 months.',
    };
  }

  return {
    ok: true,
    payload: {
      candidate_id: trimmedCandidateId,
      work_type: 'professional',
      total_exp_years: totalExp.value,
      sap_consultant_exp_years: sapConsExp.value,
      sap_end_user_exp_years: sapUserExp.value,
      relevant_domain_exp_years: domainExp.value,
      current_ctc_lakhs: Math.round(ctcNum * 100) / 100,
      notice_period_months: noticeNum,
    },
  };
}

export function resolveCvExtension(
  fileName: string,
  mimeType?: string,
): 'pdf' | 'doc' | 'docx' | null {
  const lowerName = fileName.trim().toLowerCase();
  const lowerMime = (mimeType ?? '').trim().toLowerCase();
  const extMatch = /\.([a-z0-9]+)$/.exec(lowerName);
  const rawExt = extMatch ? extMatch[1] : '';

  if (rawExt === 'pdf' || (!rawExt && lowerMime === 'application/pdf')) {
    return 'pdf';
  }
  if (rawExt === 'doc' || (!rawExt && lowerMime === 'application/msword')) {
    return 'doc';
  }
  if (
    rawExt === 'docx' ||
    (!rawExt &&
      lowerMime ===
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
  ) {
    return 'docx';
  }
  return null;
}

export function sanitizeCvFilename(
  rawName: string,
  ext: 'pdf' | 'doc' | 'docx',
): string {
  const withoutExt = rawName.trim().replace(/\.[a-z0-9]+$/i, '');
  const cleanedBase = withoutExt
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  const base = cleanedBase || 'cv';
  return `${base}.${ext}`;
}

/**
 * Validates CV file (pdf, doc, docx, max 5 MB) and builds storage path:
 * `<candidate_id>/cv/<timestamp>-<filename>`
 */
export function validateAndBuildCvUpload(
  candidateId: string,
  file: { name: string; size: number; type?: string } | null | undefined,
  timestampMs = Date.now(),
):
  | {
      ok: true;
      storagePath: string;
      fileName: string;
      ext: 'pdf' | 'doc' | 'docx';
    }
  | { ok: false; error: string } {
  const trimmedCandidateId = candidateId.trim();
  if (!trimmedCandidateId) {
    return { ok: false, error: 'Candidate identifier is missing.' };
  }
  if (!file) {
    return {
      ok: false,
      error: 'Please choose a CV file (PDF, DOC, or DOCX).',
    };
  }
  if (file.size <= 0) {
    return { ok: false, error: 'The selected CV file is empty.' };
  }
  if (file.size > MAX_DOCUMENT_BYTES) {
    return {
      ok: false,
      error: 'File is larger than 5 MB. Please choose a file up to 5 MB.',
    };
  }
  const ext = resolveCvExtension(file.name, file.type);
  if (!ext) {
    return {
      ok: false,
      error: 'Unsupported file format. Choose a PDF, DOC, or DOCX file.',
    };
  }

  const safeFilename = sanitizeCvFilename(file.name, ext);
  const originalName = file.name.trim() || safeFilename;
  return {
    ok: true,
    ext,
    fileName: originalName,
    storagePath: `${trimmedCandidateId}/cv/${timestampMs}-${safeFilename}`,
  };
}

export type CandidateCvRow = CandidateCv;

export const OPPORTUNITY_FILES_BUCKET = 'opportunity-files';

export const OPPORTUNITY_VISIBILITY_HOURS = [12, 24, 48] as const;
export type OpportunityVisibilityHours =
  (typeof OPPORTUNITY_VISIBILITY_HOURS)[number];

export const PIPELINE_STAGE_OPTIONS: ReadonlyArray<{
  value: OpportunityPipelineStage;
  label: string;
}> = [
  { value: 'profile_shared', label: 'Profile shared' },
  { value: 'shortlisted', label: 'Shortlisted' },
  { value: 'interview', label: 'Interview' },
  { value: 'on_hold', label: 'On hold' },
  { value: 'no_show', label: 'No show' },
  { value: 'selected', label: 'Selected' },
  { value: 'offer_made', label: 'Offer made' },
  { value: 'joined', label: 'Joined' },
  { value: 'rejected', label: 'Rejected' },
];

export function formatPipelineStageLabel(
  stage: OpportunityPipelineStage | string | null | undefined,
): string {
  if (!stage) return 'No stage';
  const match = PIPELINE_STAGE_OPTIONS.find((opt) => opt.value === stage);
  return match ? match.label : stage;
}

export const RESPONSE_STATE_OPTIONS: ReadonlyArray<{
  value: OpportunityResponseState;
  label: string;
}> = [
  { value: 'interested', label: 'Interested' },
  { value: 'not_interested', label: 'Not interested' },
  { value: 'waiting', label: 'Waiting' },
  { value: 'no_response', label: 'No response' },
];

export function formatResponseStateLabel(
  state: OpportunityResponseState | string | null | undefined,
): string {
  if (state === 'interested') return 'Interested';
  if (state === 'not_interested') return 'Not interested';
  if (state === 'waiting') return 'Waiting';
  if (state === 'no_response') return 'No response';
  return state ? String(state) : '—';
}

export function formatTimeLeft(
  expiresAtIso: string | null | undefined,
  nowMs = Date.now(),
): string {
  if (!expiresAtIso) return 'Expired';
  const targetMs = new Date(expiresAtIso).getTime();
  if (Number.isNaN(targetMs)) return 'Expired';
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) return 'Expired';
  const totalMinutes = Math.ceil(diffMs / 60000);
  if (totalMinutes < 60) return `${totalMinutes}m left`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours < 24) {
    return mins > 0 ? `${hours}h ${mins}m left` : `${hours}h left`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h left` : `${days}d left`;
}

export function formatPackageRangeInr(
  minLakhs: number | null | undefined,
  maxLakhs: number | null | undefined,
): string {
  const hasMin = minLakhs !== null && minLakhs !== undefined && Number.isFinite(Number(minLakhs));
  const hasMax = maxLakhs !== null && maxLakhs !== undefined && Number.isFinite(Number(maxLakhs));
  const formatVal = (v: number) => {
    const rounded = Math.round(v * 100) / 100;
    return Number.isInteger(rounded) ? String(rounded) : String(rounded);
  };

  if (hasMin && hasMax) {
    const min = Number(minLakhs);
    const max = Number(maxLakhs);
    if (min === max) return `₹${formatVal(min)} lakhs per annum`;
    return `₹${formatVal(min)} – ₹${formatVal(max)} lakhs per annum`;
  }
  if (hasMin) return `From ₹${formatVal(Number(minLakhs))} lakhs per annum`;
  if (hasMax) return `Up to ₹${formatVal(Number(maxLakhs))} lakhs per annum`;
  return 'Package not specified';
}

export function formatCtcLakhs(ctc: number | null | undefined): string {
  if (ctc === null || ctc === undefined || !Number.isFinite(Number(ctc))) {
    return '—';
  }
  const num = Math.round(Number(ctc) * 100) / 100;
  return `₹${num} lakhs per annum`;
}

export function isOpportunityLive(
  opportunity: Pick<Opportunity, 'id' | 'cancelled'>,
  responsesForOpportunity: ReadonlyArray<Pick<OpportunityResponse, 'expires_at'>>,
  nowMs = Date.now(),
): boolean {
  if (opportunity.cancelled) return false;
  return responsesForOpportunity.some((r) => {
    const t = new Date(r.expires_at).getTime();
    return !Number.isNaN(t) && t > nowMs;
  });
}

export type OpportunityStatusLabel = 'Live' | 'Closed' | 'Cancelled';

export function computeOpportunityStatus(
  opportunity: Pick<Opportunity, 'id' | 'cancelled'>,
  responsesForOpportunity: ReadonlyArray<Pick<OpportunityResponse, 'expires_at'>>,
  nowMs = Date.now(),
): OpportunityStatusLabel {
  if (opportunity.cancelled) return 'Cancelled';
  if (isOpportunityLive(opportunity, responsesForOpportunity, nowMs)) {
    return 'Live';
  }
  return 'Closed';
}

export interface OpportunityResponseCounts {
  sent: number;
  interested: number;
  notInterested: number;
  waiting: number;
  noResponse: number;
}

export function computeOpportunityCounts(
  responses: ReadonlyArray<Pick<OpportunityResponse, 'response_state'>>,
): OpportunityResponseCounts {
  let interested = 0;
  let notInterested = 0;
  let waiting = 0;
  let noResponse = 0;

  for (const r of responses) {
    if (r.response_state === 'interested') interested += 1;
    else if (r.response_state === 'not_interested') notInterested += 1;
    else if (r.response_state === 'waiting') waiting += 1;
    else if (r.response_state === 'no_response') noResponse += 1;
  }

  return {
    sent: responses.length,
    interested,
    notInterested,
    waiting,
    noResponse,
  };
}

export interface PlacementDashboardSummary {
  candidatesVisible: number;
  liveOpportunities: number;
  waitingForDecision: number;
  pipelineCounts: Record<OpportunityPipelineStage, number>;
}

export function computePlacementDashboardSummary(
  candidatesVisible: number,
  opportunities: ReadonlyArray<Pick<Opportunity, 'id' | 'cancelled'>>,
  responses: ReadonlyArray<
    Pick<
      OpportunityResponse,
      'opportunity_id' | 'expires_at' | 'response_state' | 'pipeline_stage'
    >
  >,
  nowMs = Date.now(),
): PlacementDashboardSummary {
  const responsesByOpp = new Map<
    string,
    Array<Pick<OpportunityResponse, 'expires_at'>>
  >();

  let waitingForDecision = 0;
  const pipelineCounts: Record<OpportunityPipelineStage, number> = {
    profile_shared: 0,
    shortlisted: 0,
    interview: 0,
    on_hold: 0,
    no_show: 0,
    selected: 0,
    offer_made: 0,
    joined: 0,
    rejected: 0,
  };

  for (const r of responses) {
    const list = responsesByOpp.get(r.opportunity_id) ?? [];
    list.push(r);
    responsesByOpp.set(r.opportunity_id, list);

    if (r.response_state === 'interested' && !r.pipeline_stage) {
      waitingForDecision += 1;
    }
    if (r.pipeline_stage && r.pipeline_stage in pipelineCounts) {
      pipelineCounts[r.pipeline_stage] += 1;
    }
  }

  let liveOpportunities = 0;
  for (const opp of opportunities) {
    if (isOpportunityLive(opp, responsesByOpp.get(opp.id) ?? [], nowMs)) {
      liveOpportunities += 1;
    }
  }

  return {
    candidatesVisible,
    liveOpportunities,
    waitingForDecision,
    pipelineCounts,
  };
}

/**
 * Validates JD file (pdf, doc, docx, max 5 MB) and builds storage path:
 * `<opportunity_id>/<timestamp>-<filename>` in bucket `opportunity-files`.
 */
export function validateAndBuildJdUpload(
  opportunityId: string,
  file: { name: string; size: number; type?: string } | null | undefined,
  timestampMs = Date.now(),
):
  | {
      ok: true;
      storagePath: string;
      fileName: string;
      ext: 'pdf' | 'doc' | 'docx';
    }
  | { ok: false; error: string } {
  const trimmedId = opportunityId.trim();
  if (!trimmedId) {
    return { ok: false, error: 'Opportunity identifier is missing.' };
  }
  if (!file) {
    return {
      ok: false,
      error: 'Please choose a job description file (PDF, DOC, or DOCX).',
    };
  }
  if (file.size <= 0) {
    return { ok: false, error: 'The selected file is empty.' };
  }
  if (file.size > MAX_DOCUMENT_BYTES) {
    return {
      ok: false,
      error: 'File is larger than 5 MB. Please choose a file up to 5 MB.',
    };
  }
  const ext = resolveCvExtension(file.name, file.type);
  if (!ext) {
    return {
      ok: false,
      error: 'Unsupported file format. Choose a PDF, DOC, or DOCX file.',
    };
  }
  const safeName = sanitizeCvFilename(file.name, ext);
  return {
    ok: true,
    ext,
    fileName: file.name.trim() || safeName,
    storagePath: `${trimmedId}/${timestampMs}-${safeName}`,
  };
}

export interface OpportunityCreateInput {
  id: string;
  company: string;
  jobTitle: string;
  description: string;
  jdPath: string | null;
  packageMin: string | number | null | undefined;
  packageMax: string | number | null | undefined;
}

export interface OpportunityInsertPayload {
  id: string;
  company: string;
  job_title: string;
  description: string | null;
  jd_path: string | null;
  package_min_lakhs: number | null;
  package_max_lakhs: number | null;
}

/**
 * Validates and builds the `opportunities` insert payload.
 * Never includes `created_by` or `cancelled`.
 */
export function validateAndBuildOpportunityInsert(
  input: OpportunityCreateInput,
): { ok: true; payload: OpportunityInsertPayload } | { ok: false; error: string } {
  const id = input.id.trim();
  const company = input.company.trim();
  const jobTitle = input.jobTitle.trim();
  const description = input.description.trim();
  const jdPath = input.jdPath ? input.jdPath.trim() : null;

  if (!id) {
    return { ok: false, error: 'Opportunity ID is missing.' };
  }
  if (!company) {
    return { ok: false, error: 'Company name is required.' };
  }
  if (!jobTitle) {
    return { ok: false, error: 'Job title is required.' };
  }
  if (!description && !jdPath) {
    return {
      ok: false,
      error:
        'Provide either a job description text or upload a job description file.',
    };
  }

  let minVal: number | null = null;
  const rawMin = String(input.packageMin ?? '').trim();
  if (rawMin !== '') {
    const parsed = Number(rawMin);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return {
        ok: false,
        error: 'Minimum package must be a valid non-negative number (₹ LPA).',
      };
    }
    minVal = Math.round(parsed * 100) / 100;
  }

  let maxVal: number | null = null;
  const rawMax = String(input.packageMax ?? '').trim();
  if (rawMax !== '') {
    const parsed = Number(rawMax);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return {
        ok: false,
        error: 'Maximum package must be a valid non-negative number (₹ LPA).',
      };
    }
    maxVal = Math.round(parsed * 100) / 100;
  }

  if (minVal !== null && maxVal !== null && maxVal < minVal) {
    return {
      ok: false,
      error: 'Maximum package cannot be below minimum package.',
    };
  }

  return {
    ok: true,
    payload: {
      id,
      company,
      job_title: jobTitle,
      description: description || null,
      jd_path: jdPath || null,
      package_min_lakhs: minVal,
      package_max_lakhs: maxVal,
    },
  };
}

export function buildSendOpportunityFeedback(
  sentCount: number,
  selectedCount: number,
): { primary: string; skipped: string | null } {
  const safeSent = Math.max(0, Math.floor(sentCount));
  const safeSelected = Math.max(0, Math.floor(selectedCount));
  const skippedCount = Math.max(0, safeSelected - safeSent);

  return {
    primary: `Sent to ${safeSent} candidate${safeSent === 1 ? '' : 's'}`,
    skipped:
      skippedCount > 0
        ? `${skippedCount} were skipped because they are not in training or certified.`
        : null,
  };
}

export const EMAIL_QUEUED_CONFIRMATION = 'Saved. An email will be sent shortly.';

export function buildSendOpportunityRpcParams(input: {
  opportunityId: string;
  candidateIds: string[];
  hours: OpportunityVisibilityHours | number;
  emailCandidates: boolean;
}): {
  p_opportunity: string;
  p_candidates: string[];
  p_hours: number;
  p_email: boolean;
} {
  return {
    p_opportunity: input.opportunityId,
    p_candidates: input.candidateIds,
    p_hours: Number(input.hours),
    p_email: Boolean(input.emailCandidates),
  };
}

export function buildSetPipelineStageRpcParams(input: {
  recipientId: string;
  stage: OpportunityPipelineStage | string;
  note?: string | null;
  emailCandidate: boolean;
}): {
  p_recipient: string;
  p_stage: string;
  p_note: string | null;
  p_email: boolean;
} {
  const cleanNote = (input.note ?? '').trim() || null;
  const allowEmail = shouldAllowPipelineStageEmail(input.stage);
  return {
    p_recipient: input.recipientId,
    p_stage: input.stage,
    p_note: cleanNote,
    p_email: allowEmail ? Boolean(input.emailCandidate) : false,
  };
}

export type PlacementCandidateSortField =
  | 'candidate_code'
  | 'full_name'
  | 'module'
  | 'stage'
  | 'work_exp'
  | 'graduation'
  | 'cv_present';

export function filterAndSortPlacementCandidates(
  candidates: ReadonlyArray<CandidateProfileFull>,
  filters: {
    moduleFilter: string;
    stageFilter: 'in_training' | 'certified' | 'both';
    search: string;
  },
  sort: { field: PlacementCandidateSortField; direction: SortDirection },
): CandidateProfileFull[] {
  const q = filters.search.trim().toLowerCase();

  const filtered = candidates.filter((c) => {
    if (filters.moduleFilter && filters.moduleFilter !== 'all') {
      if ((c.module ?? '') !== filters.moduleFilter) return false;
    }
    if (filters.stageFilter !== 'both') {
      if (c.stage !== filters.stageFilter) return false;
    }
    if (q) {
      const matchesName = (c.full_name ?? '').toLowerCase().includes(q);
      const matchesCode = (c.candidate_code ?? '').toLowerCase().includes(q);
      if (!matchesName && !matchesCode) return false;
    }
    return true;
  });

  const dir = sort.direction === 'asc' ? 1 : -1;
  return [...filtered].sort((a, b) => {
    switch (sort.field) {
      case 'candidate_code':
        return dir * (a.candidate_code || '').localeCompare(b.candidate_code || '');
      case 'full_name':
        return dir * (a.full_name || '').localeCompare(b.full_name || '');
      case 'module':
        return dir * (a.module || '').localeCompare(b.module || '');
      case 'stage':
        return dir * (a.stage || '').localeCompare(b.stage || '');
      case 'work_exp': {
        const expA =
          a.work_type === 'professional'
            ? Number(a.total_exp_years ?? 0)
            : a.work_type === 'fresher'
              ? 0
              : -1;
        const expB =
          b.work_type === 'professional'
            ? Number(b.total_exp_years ?? 0)
            : b.work_type === 'fresher'
              ? 0
              : -1;
        return dir * (expA - expB);
      }
      case 'graduation': {
        const pctA = a.graduation_na ? -1 : Number(a.graduation_percent ?? -1);
        const pctB = b.graduation_na ? -1 : Number(b.graduation_percent ?? -1);
        if (pctA !== pctB) return dir * (pctA - pctB);
        return (
          dir *
          (a.graduation_degree || '').localeCompare(b.graduation_degree || '')
        );
      }
      case 'cv_present': {
        const cvA = a.cv_path ? 1 : 0;
        const cvB = b.cv_path ? 1 : 0;
        return dir * (cvA - cvB);
      }
    }
  });
}

export function formatCandidatePackageRangeInr(
  minLakhs: number | null | undefined,
  maxLakhs: number | null | undefined,
): string | null {
  const hasMin =
    minLakhs !== null &&
    minLakhs !== undefined &&
    Number.isFinite(Number(minLakhs));
  const hasMax =
    maxLakhs !== null &&
    maxLakhs !== undefined &&
    Number.isFinite(Number(maxLakhs));
  if (!hasMin && !hasMax) return null;

  const formatVal = (v: number) => String(Math.round(v * 100) / 100);

  if (hasMin && hasMax) {
    const min = Number(minLakhs);
    const max = Number(maxLakhs);
    if (min === max) return `₹ ${formatVal(min)} lakhs per annum`;
    return `₹ ${formatVal(min)} to ${formatVal(max)} lakhs per annum`;
  }
  if (hasMin) return `From ₹ ${formatVal(Number(minLakhs))} lakhs per annum`;
  return `Up to ₹ ${formatVal(Number(maxLakhs))} lakhs per annum`;
}

export interface CandidateClosingCountdown {
  label: string;
  isUrgent: boolean;
  isExpired: boolean;
  remainingMs: number;
}

export function formatCandidateClosingCountdown(
  expiresAtIso: string | null | undefined,
  nowMs = Date.now(),
): CandidateClosingCountdown {
  if (!expiresAtIso) {
    return { label: 'Closed', isUrgent: false, isExpired: true, remainingMs: 0 };
  }
  const targetMs = new Date(expiresAtIso).getTime();
  if (Number.isNaN(targetMs)) {
    return { label: 'Closed', isUrgent: false, isExpired: true, remainingMs: 0 };
  }
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    return { label: 'Closed', isUrgent: false, isExpired: true, remainingMs: 0 };
  }
  const totalMinutes = Math.max(1, Math.ceil(diffMs / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  const label =
    hours > 0
      ? mins > 0
        ? `Please answer within ${hours} h ${mins} min`
        : `Please answer within ${hours} h`
      : `Please answer within ${mins} min`;

  return {
    label,
    isUrgent: diffMs < 2 * 60 * 60 * 1000,
    isExpired: false,
    remainingMs: diffMs,
  };
}

export function isCandidateOpportunityLive(
  opp: Pick<CandidateOpportunity, 'expires_at'>,
  nowMs = Date.now(),
): boolean {
  const targetMs = new Date(opp.expires_at).getTime();
  return !Number.isNaN(targetMs) && targetMs > nowMs;
}

export function sortCandidateOpportunitiesSoonestFirst<
  TOpp extends Pick<CandidateOpportunity, 'expires_at'>,
>(opportunities: ReadonlyArray<TOpp>): TOpp[] {
  return [...opportunities].sort((a, b) => {
    const tA = new Date(a.expires_at).getTime();
    const tB = new Date(b.expires_at).getTime();
    return (Number.isNaN(tA) ? 0 : tA) - (Number.isNaN(tB) ? 0 : tB);
  });
}

export function countUnansweredCandidateOpportunities(
  opportunities: ReadonlyArray<Pick<CandidateOpportunity, 'expires_at'>>,
  nowMs = Date.now(),
): number {
  return opportunities.filter((opp) => isCandidateOpportunityLive(opp, nowMs))
    .length;
}

export function isCandidateOpportunityApplyBlocked(
  onboardingStatus?:
    | {
        education_done?: boolean | null;
        work_done?: boolean | null;
        cv_done?: boolean | null;
      }
    | null,
  flags?: {
    hasEducation?: boolean;
    hasWork?: boolean;
    hasCv?: boolean;
  },
): boolean {
  const eduDone = Boolean(onboardingStatus?.education_done || flags?.hasEducation);
  const workDone = Boolean(onboardingStatus?.work_done || flags?.hasWork);
  const cvDone = Boolean(onboardingStatus?.cv_done || flags?.hasCv);
  return !(eduDone && workDone && cvDone);
}

export const APPLICATION_PROGRESS_STEPS = [
  'Applied',
  'Profile shared',
  'Shortlisted',
  'Interview',
  'Selected',
  'Offer made',
  'Joined',
] as const;

export type CandidateApplicationStatusTone =
  | 'blue'
  | 'green'
  | 'teal'
  | 'dark_green'
  | 'grey'
  | 'amber';

export interface CandidateApplicationStatusInfo {
  label: string;
  tone: CandidateApplicationStatusTone;
  stepIndex: number;
  isRejected: boolean;
}

export function formatCandidateApplicationStatus(
  stage: OpportunityPipelineStage | string | null | undefined,
): CandidateApplicationStatusInfo {
  switch (stage) {
    case 'profile_shared':
      return {
        label: 'Your profile has been shared with the company',
        tone: 'blue',
        stepIndex: 1,
        isRejected: false,
      };
    case 'shortlisted':
      return {
        label: 'Shortlisted',
        tone: 'green',
        stepIndex: 2,
        isRejected: false,
      };
    case 'interview':
      return {
        label: 'Interview stage',
        tone: 'teal',
        stepIndex: 3,
        isRejected: false,
      };
    case 'on_hold':
      return {
        label: 'On hold',
        tone: 'amber',
        stepIndex: 3,
        isRejected: false,
      };
    case 'no_show':
      return {
        label: 'Not selected',
        tone: 'grey',
        stepIndex: -1,
        isRejected: true,
      };
    case 'selected':
      return {
        label: 'Selected',
        tone: 'green',
        stepIndex: 4,
        isRejected: false,
      };
    case 'offer_made':
      return {
        label: 'Offer made',
        tone: 'dark_green',
        stepIndex: 5,
        isRejected: false,
      };
    case 'joined':
      return {
        label: 'Joined',
        tone: 'green',
        stepIndex: 6,
        isRejected: false,
      };
    case 'rejected':
      return {
        label: 'Not selected',
        tone: 'grey',
        stepIndex: -1,
        isRejected: true,
      };
    default:
      return {
        label: 'Applied. Waiting for an update',
        tone: 'blue',
        stepIndex: 0,
        isRejected: false,
      };
  }
}

export function shouldAllowPipelineStageEmail(
  stage: OpportunityPipelineStage | string | null | undefined,
): boolean {
  return stage === 'shortlisted' || stage === 'no_show' || stage === 'rejected';
}

export function isClosedRejectionStage(
  stage: OpportunityPipelineStage | string | null | undefined,
): boolean {
  return stage === 'rejected' || stage === 'no_show';
}

export const EDUCATION_OPTION_CATEGORIES: ReadonlyArray<EducationOptionCategory> = [
  'diploma_stream',
  'graduation_stream',
  'graduation_degree',
  'graduation_university',
  'pg_stream',
  'pg_degree',
  'pg_university',
] as const;

export const EDUCATION_OPTION_CATEGORY_CONFIG: Record<
  EducationOptionCategory,
  { label: string; singular: string; description: string }
> = {
  diploma_stream: {
    label: 'Diploma Streams',
    singular: 'Diploma Stream',
    description: 'Engineering diploma branches shown in the candidate Diploma section.',
  },
  graduation_stream: {
    label: 'Graduation Streams',
    singular: 'Graduation Stream',
    description: 'Academic streams available for undergraduate degrees.',
  },
  graduation_degree: {
    label: 'Graduation Degrees',
    singular: 'Graduation Degree',
    description: 'Undergraduate degree names such as B.E., B.Tech, B.Com, or B.Sc.',
  },
  graduation_university: {
    label: 'Graduation Universities',
    singular: 'Graduation University',
    description: 'Universities and autonomous institutes for graduation.',
  },
  pg_stream: {
    label: 'PG Streams',
    singular: 'PG Stream',
    description: 'Post-graduation specializations and academic streams.',
  },
  pg_degree: {
    label: 'PG Degrees',
    singular: 'PG Degree',
    description: 'Post-graduation degree names such as M.Tech, MBA, or MCA.',
  },
  pg_university: {
    label: 'PG Universities',
    singular: 'PG University',
    description: 'Universities and institutes for post-graduation.',
  },
};

export function generateEducationYears(
  maxYear = new Date().getFullYear() + 1,
  minYear = 1990,
): number[] {
  const years: number[] = [];
  for (let y = maxYear; y >= minYear; y--) {
    years.push(y);
  }
  return years;
}

export async function parseFunctionsError(
  error: unknown,
): Promise<{ error?: string; message: string }> {
  if (!error) return { message: 'An unknown error occurred.' };
  const errObj = error as {
    message?: string;
    error?: string;
    context?: { json?: () => Promise<any>; text?: () => Promise<string> };
    response?: { json?: () => Promise<any> };
  };

  if (errObj.context && typeof errObj.context.json === 'function') {
    try {
      const data = await errObj.context.json();
      return {
        error: data.error,
        message:
          data.message || data.error || errObj.message || 'Operation failed.',
      };
    } catch {
      try {
        if (typeof errObj.context.text === 'function') {
          const text = await errObj.context.text();
          return { message: text || errObj.message || 'Operation failed.' };
        }
      } catch {}
    }
  }

  if (errObj.response && typeof errObj.response.json === 'function') {
    try {
      const data = await errObj.response.json();
      return {
        error: data.error,
        message:
          data.message || data.error || errObj.message || 'Operation failed.',
      };
    } catch {}
  }

  return {
    error: errObj.error,
    message: errObj.message || 'Operation failed.',
  };
}

export function sortCandidateApplicationsNewestFirst<
  TApp extends Pick<
    CandidateApplication,
    'stage_updated_at' | 'applied_at' | 'recipient_id'
  >,
>(applications: ReadonlyArray<TApp>): TApp[] {
  return [...applications].sort((a, b) => {
    const tA = new Date(a.stage_updated_at || a.applied_at).getTime();
    const tB = new Date(b.stage_updated_at || b.applied_at).getTime();
    const safeA = Number.isNaN(tA) ? 0 : tA;
    const safeB = Number.isNaN(tB) ? 0 : tB;
    if (safeB !== safeA) return safeB - safeA;

    const appA = new Date(a.applied_at).getTime();
    const appB = new Date(b.applied_at).getTime();
    const safeAppA = Number.isNaN(appA) ? 0 : appA;
    const safeAppB = Number.isNaN(appB) ? 0 : appB;
    if (safeAppB !== safeAppA) return safeAppB - safeAppA;

    return String(a.recipient_id).localeCompare(String(b.recipient_id));
  });
}

export function getMostRecentUpdatedApplication(
  applications: ReadonlyArray<CandidateApplication>,
): {
  application: CandidateApplication;
  status: CandidateApplicationStatusInfo;
  summaryText: string;
} | null {
  const withUpdates = applications.filter((a) => Boolean(a.pipeline_stage));
  if (withUpdates.length === 0) return null;
  const sorted = sortCandidateApplicationsNewestFirst(withUpdates);
  const latest = sorted[0];
  const status = formatCandidateApplicationStatus(latest.pipeline_stage);
  return {
    application: latest,
    status,
    summaryText: `${latest.company}: ${status.label}`,
  };
}

export type CandidateHistoryFilterChip =
  | 'all'
  | 'interested'
  | 'not_interested'
  | 'missed_closed'
  | 'open';

export interface CandidateHistorySummary {
  total: number;
  interested: number;
  notInterested: number;
  missed: number;
  cancelled: number;
  missedOrClosed: number;
  open: number;
}

export function computeCandidateHistorySummary(
  rows: ReadonlyArray<Pick<CandidateOpportunityHistoryItem, 'status'>>,
): CandidateHistorySummary {
  let interested = 0;
  let notInterested = 0;
  let missed = 0;
  let cancelled = 0;
  let open = 0;

  for (const row of rows) {
    if (row.status === 'interested') {
      interested += 1;
    } else if (row.status === 'not_interested') {
      notInterested += 1;
    } else if (row.status === 'missed') {
      missed += 1;
    } else if (row.status === 'cancelled') {
      cancelled += 1;
    } else if (row.status === 'open') {
      open += 1;
    }
  }

  return {
    total: rows.length,
    interested,
    notInterested,
    missed,
    cancelled,
    missedOrClosed: missed + cancelled,
    open,
  };
}

export function sortCandidateHistoryNewestFirst<
  TRow extends Pick<CandidateOpportunityHistoryItem, 'sent_at' | 'recipient_id'>,
>(rows: ReadonlyArray<TRow>): TRow[] {
  return [...rows].sort((a, b) => {
    const tA = new Date(a.sent_at).getTime();
    const tB = new Date(b.sent_at).getTime();
    const safeA = Number.isNaN(tA) ? 0 : tA;
    const safeB = Number.isNaN(tB) ? 0 : tB;
    if (safeB !== safeA) return safeB - safeA;
    return String(a.recipient_id).localeCompare(String(b.recipient_id));
  });
}

export function filterAndSearchCandidateHistory<
  TRow extends Pick<
    CandidateOpportunityHistoryItem,
    'status' | 'company' | 'job_title' | 'sent_at' | 'recipient_id'
  >,
>(
  rows: ReadonlyArray<TRow>,
  filter: CandidateHistoryFilterChip,
  searchQuery: string,
): TRow[] {
  const q = searchQuery.trim().toLowerCase();
  const filtered = rows.filter((row) => {
    if (filter === 'interested' && row.status !== 'interested') return false;
    if (filter === 'not_interested' && row.status !== 'not_interested') {
      return false;
    }
    if (
      filter === 'missed_closed' &&
      row.status !== 'missed' &&
      row.status !== 'cancelled'
    ) {
      return false;
    }
    if (filter === 'open' && row.status !== 'open') return false;

    if (!q) return true;
    return (
      (row.company ?? '').toLowerCase().includes(q) ||
      (row.job_title ?? '').toLowerCase().includes(q)
    );
  });

  return sortCandidateHistoryNewestFirst(filtered);
}

export function formatHistoryOpenStatusBadge(
  expiresAtIso: string | null | undefined,
  nowMs = Date.now(),
): string {
  if (!expiresAtIso) return 'Open';
  const targetMs = new Date(expiresAtIso).getTime();
  if (Number.isNaN(targetMs)) return 'Open';
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) return 'Open';

  const totalMinutes = Math.max(1, Math.ceil(diffMs / 60000));
  if (totalMinutes < 60) {
    return `Open. Closes in ${totalMinutes} min`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours < 24) {
    return mins > 0
      ? `Open. Closes in ${hours} h ${mins} min`
      : `Open. Closes in ${hours} h`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0
    ? `Open. Closes in ${days} d ${remHours} h`
    : `Open. Closes in ${days} d`;
}

export function getMostRecentUpdatedHistoryApplication(
  rows: ReadonlyArray<CandidateOpportunityHistoryItem>,
): {
  item: CandidateOpportunityHistoryItem;
  status: CandidateApplicationStatusInfo;
  summaryText: string;
} | null {
  const withUpdates = rows.filter(
    (r) => r.status === 'interested' && Boolean(r.pipeline_stage),
  );
  if (withUpdates.length === 0) return null;

  const sorted = [...withUpdates].sort((a, b) => {
    const tA = new Date(a.stage_updated_at || a.responded_at || a.sent_at).getTime();
    const tB = new Date(b.stage_updated_at || b.responded_at || b.sent_at).getTime();
    const safeA = Number.isNaN(tA) ? 0 : tA;
    const safeB = Number.isNaN(tB) ? 0 : tB;
    if (safeB !== safeA) return safeB - safeA;
    return String(a.recipient_id).localeCompare(String(b.recipient_id));
  });

  const latest = sorted[0];
  const status = formatCandidateApplicationStatus(latest.pipeline_stage);
  return {
    item: latest,
    status,
    summaryText: `${latest.company}: ${status.label}`,
  };
}

export function formatTimestampDateIst(
  isoStr: string | null | undefined,
): string {
  if (!isoStr) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoStr.trim())) {
    return formatDate(isoStr.trim());
  }
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return formatDate(isoStr);
  const formatter = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const parts = formatter.formatToParts(d);
  const partMap: Record<string, string> = {};
  for (const part of parts) {
    partMap[part.type] = part.value;
  }
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const day = partMap.day ?? '01';
  const monthIdx = Number(partMap.month ?? '1') - 1;
  const month = months[monthIdx] ?? 'Jan';
  const year = partMap.year ?? '2026';
  return `${day}-${month}-${year}`;
}

export type AuthStateChangeAction =
  | 'sign_out'
  | 'recovery'
  | 'ignore_same_user'
  | 'load_profile';

/**
 * Determines how `App.tsx` should react to `supabase.auth.onAuthStateChange` events.
 * Prevents full-screen loading / workspace remounts when tabs lose and regain focus or
 * mobile browsers resume from camera/file pickers and emit duplicate `SIGNED_IN` / `TOKEN_REFRESHED` events.
 */
export function resolveAuthStateChangeAction(
  event: string,
  currentUserId: string | null | undefined,
  nextUserId: string | null | undefined,
  _hasLoadedProfile = true,
): AuthStateChangeAction {
  if (event === 'PASSWORD_RECOVERY') {
    return 'recovery';
  }
  if (event === 'SIGNED_OUT' || !nextUserId) {
    return 'sign_out';
  }
  if (
    currentUserId &&
    nextUserId === currentUserId &&
    (event === 'SIGNED_IN' ||
      event === 'TOKEN_REFRESHED' ||
      event === 'USER_UPDATED' ||
      event === 'INITIAL_SESSION')
  ) {
    return 'ignore_same_user';
  }
  return 'load_profile';
}

const IMAGE_EXTENSION_REGEX = /\.(jpe?g|png|heic|heif|webp)$/i;

/**
 * Detects whether a picked file is an image using its MIME type OR filename extension
 * (mobile file pickers sometimes supply an empty `file.type`).
 */
export function isImageFile(
  file: { name?: string | null; type?: string | null } | null | undefined,
): boolean {
  if (!file) return false;
  const mime = (file.type ?? '').trim().toLowerCase();
  if (mime.startsWith('image/')) {
    return true;
  }
  const name = (file.name ?? '').trim();
  return IMAGE_EXTENSION_REGEX.test(name);
}

/**
 * Converts storage/network/image-processing errors into plain-language messages.
 */
export function formatUploadError(
  error: unknown,
  isOffline = false,
): string {
  if (isOffline) {
    return 'No internet connection. Please check your network and try again.';
  }

  const rawMessage =
    typeof error === 'string'
      ? error
      : error && typeof error === 'object' && 'message' in error
        ? String((error as { message?: unknown }).message ?? '')
        : '';
  const lower = rawMessage.toLowerCase();
  const status =
    error && typeof error === 'object' && 'status' in error
      ? Number((error as { status?: unknown }).status)
      : NaN;

  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed') ||
    lower.includes('load failed') ||
    lower.includes('offline') ||
    lower.includes('internet disconnected')
  ) {
    return 'No internet connection. Please check your network and try again.';
  }

  if (
    status === 413 ||
    lower.includes('payload too large') ||
    lower.includes('exceeded the maximum allowed size') ||
    lower.includes('larger than 5 mb') ||
    lower.includes('file is too large')
  ) {
    return 'This file is too large to upload. Maximum allowed size is 5 MB.';
  }

  if (
    status === 401 ||
    lower.includes('jwt expired') ||
    lower.includes('session') ||
    lower.includes('refresh token') ||
    lower.includes('not authenticated')
  ) {
    return 'Your session has expired. Please sign in again.';
  }

  if (
    lower.includes('could not process this image') ||
    lower.includes('not a valid image') ||
    lower.includes('unsupported file format') ||
    lower.includes('must be a jpg or png') ||
    (lower.includes('mime type') && lower.includes('not supported'))
  ) {
    return rawMessage.trim() || 'This file format is not supported. Please choose a JPG, PNG, or PDF file.';
  }

  return formatDbError(error);
}

const CANDIDATE_SECTION_VALUES = [
  'home',
  'onboarding',
  'opportunities',
  'fees',
  'timetable',
  'topics',
  'tickets',
  'profile',
] as const;

export type ValidCandidateSection = (typeof CANDIDATE_SECTION_VALUES)[number];

export function sanitizeStoredCandidateSection(
  raw: string | null | undefined,
): ValidCandidateSection | null {
  if (!raw) return null;
  const trimmed = raw.trim() as ValidCandidateSection;
  return (CANDIDATE_SECTION_VALUES as readonly string[]).includes(trimmed)
    ? trimmed
    : null;
}

export function sanitizeStoredOpportunitiesTab(
  raw: string | null | undefined,
): 'open' | 'history' | null {
  if (raw === 'open') {
    return 'open';
  }
  if (raw === 'history' || raw === 'my_applications') {
    return 'history';
  }
  return null;
}

const ADMIN_SECTION_VALUES = [
  'dashboard',
  'catalog',
  'education_lists',
  'placement',
  'placement_opportunities',
  'staff',
  'batches',
  'candidates',
  'payments',
  'document_review',
  'reports',
  'tickets',
] as const;

export type ValidAdminSection = (typeof ADMIN_SECTION_VALUES)[number];

export function sanitizeStoredAdminSection(
  raw: string | null | undefined,
): ValidAdminSection | null {
  if (!raw) return null;
  const trimmed = raw.trim() as ValidAdminSection;
  return (ADMIN_SECTION_VALUES as readonly string[]).includes(trimmed)
    ? trimmed
    : null;
}

const PLACEMENT_SECTION_VALUES = ['home', 'candidates', 'opportunities'] as const;
export type ValidPlacementSection = (typeof PLACEMENT_SECTION_VALUES)[number];

export function sanitizeStoredPlacementSection(
  raw: string | null | undefined,
): ValidPlacementSection | null {
  if (!raw) return null;
  const trimmed = raw.trim() as ValidPlacementSection;
  return (PLACEMENT_SECTION_VALUES as readonly string[]).includes(trimmed)
    ? trimmed
    : null;
}

const COUNSELLOR_SECTION_VALUES = ['home', 'candidates'] as const;
export type ValidCounsellorSection = (typeof COUNSELLOR_SECTION_VALUES)[number];

export function sanitizeStoredCounsellorSection(
  raw: string | null | undefined,
): ValidCounsellorSection | null {
  if (!raw) return null;
  const trimmed = raw.trim() as ValidCounsellorSection;
  return (COUNSELLOR_SECTION_VALUES as readonly string[]).includes(trimmed)
    ? trimmed
    : null;
}

const SME_BATCH_TAB_VALUES = [
  'candidates',
  'timetable',
  'sessions',
  'topics',
] as const;
export type ValidSmeBatchTab = (typeof SME_BATCH_TAB_VALUES)[number];

export function sanitizeStoredSmeBatchTab(
  raw: string | null | undefined,
): ValidSmeBatchTab | null {
  if (!raw) return null;
  const trimmed = raw.trim() as ValidSmeBatchTab;
  return (SME_BATCH_TAB_VALUES as readonly string[]).includes(trimmed)
    ? trimmed
    : null;
}

export function isPlacementMemberLoginManaged(
  member: Pick<{ profile_id?: string | null }, 'profile_id'> | null | undefined,
): boolean {
  return Boolean(member?.profile_id);
}

export function hasPlacementMemberWithEmail(
  members: Array<Pick<{ id?: string; email: string | null | undefined }, 'id' | 'email'>>,
  email: string,
  excludeMemberId?: string | null,
): boolean {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  return members.some((m) => {
    if (excludeMemberId && m.id === excludeMemberId) return false;
    return (m.email ?? '').trim().toLowerCase() === normalized;
  });
}

export function validateNewPlacementMemberInput(
  input: { fullName: string; email: string },
  existingMembers: Array<Pick<{ id?: string; email: string | null | undefined }, 'id' | 'email'>>,
):
  | { ok: true; fullName: string; email: string }
  | { ok: false; error: string } {
  const trimmedName = input.fullName.trim();
  const trimmedEmail = input.email.trim().toLowerCase();

  if (!trimmedName) {
    return { ok: false, error: 'Full name is required.' };
  }
  if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  if (hasPlacementMemberWithEmail(existingMembers, trimmedEmail)) {
    return { ok: false, error: 'This person is already on the list.' };
  }

  return { ok: true, fullName: trimmedName, email: trimmedEmail };
}

export const MAX_FINANCE_EMAIL_NOTE_LENGTH = 500;

export type AdminPaymentsTab = 'pending' | 'confirmed';

export function sanitizeStoredAdminPaymentsTab(
  raw: string | null | undefined,
): AdminPaymentsTab | null {
  if (raw === 'pending' || raw === 'confirmed') return raw;
  return null;
}

export interface PaymentFinanceEmailBadgeInfo {
  tone: 'green' | 'blue' | 'red';
  label: string;
}

export function formatPaymentFinanceEmailBadge(
  status: PaymentFinanceEmailStatus | null | undefined,
): PaymentFinanceEmailBadgeInfo | null {
  if (!status) return null;
  if (status.waiting) {
    return {
      tone: 'blue',
      label: 'Waiting to be sent (within about 5 minutes)',
    };
  }
  if (status.last_sent_at) {
    return {
      tone: 'green',
      label: `Emailed to finance on ${formatTimestampDateIst(status.last_sent_at)}`,
    };
  }
  if (!status.last_sent_at && !status.waiting && status.last_error) {
    return {
      tone: 'red',
      label: `Failed: ${status.last_error}`,
    };
  }
  return null;
}

export function hasPaymentBeenEmailedToFinance(
  status: PaymentFinanceEmailStatus | null | undefined,
): boolean {
  return Boolean(status?.last_sent_at);
}

export function isFinanceEmailSendDisabled(
  status: PaymentFinanceEmailStatus | null | undefined,
): boolean {
  return Boolean(status?.waiting);
}

export function validateFinanceEmailNote(
  rawNote: string | null | undefined,
): { ok: true; note: string | null } | { ok: false; error: string } {
  const trimmed = (rawNote ?? '').trim();
  if (trimmed.length > MAX_FINANCE_EMAIL_NOTE_LENGTH) {
    return {
      ok: false,
      error: `Note cannot exceed ${MAX_FINANCE_EMAIL_NOTE_LENGTH} characters.`,
    };
  }
  return { ok: true, note: trimmed || null };
}

export function buildRequestFinanceEmailRpcParams(
  paymentId: string,
  rawNote: string | null | undefined,
):
  | { ok: true; params: { p_payment: string; p_note: string | null } }
  | { ok: false; error: string } {
  const trimmedId = (paymentId ?? '').trim();
  if (!trimmedId) {
    return { ok: false, error: 'Payment identifier is missing.' };
  }
  const noteCheck = validateFinanceEmailNote(rawNote);
  if (!noteCheck.ok) return noteCheck;
  return {
    ok: true,
    params: {
      p_payment: trimmedId,
      p_note: noteCheck.note,
    },
  };
}

export function sortConfirmedPaymentsNewestFirst<
  TPayment extends Pick<Payment, 'confirmed_at' | 'created_at' | 'paid_on' | 'id'>,
>(payments: ReadonlyArray<TPayment>): TPayment[] {
  return [...payments].sort((a, b) => {
    const tA = new Date(a.confirmed_at || a.created_at || a.paid_on || 0).getTime();
    const tB = new Date(b.confirmed_at || b.created_at || b.paid_on || 0).getTime();
    const safeA = Number.isNaN(tA) ? 0 : tA;
    const safeB = Number.isNaN(tB) ? 0 : tB;
    if (safeB !== safeA) return safeB - safeA;

    const pA = (a.paid_on ?? '').localeCompare(b.paid_on ?? '');
    if (pA !== 0) return -pA;

    return String(a.id).localeCompare(String(b.id));
  });
}

export interface FinanceEmailPreviewModel {
  candidateDisplay: string;
  amountFormatted: string;
  paidDateFormatted: string;
  transactionIdDisplay: string;
  hasTransactionId: boolean;
  proofStatusText: 'Proof file: attached' | 'No proof file';
}

export function buildFinanceEmailPreviewModel(input: {
  candidateName?: string | null;
  candidateCode?: string | null;
  amount: number;
  paidOn: string;
  reference?: string | null;
  proofPath?: string | null;
}): FinanceEmailPreviewModel {
  const name = (input.candidateName ?? '').trim();
  const code = (input.candidateCode ?? '').trim();
  const candidateDisplay =
    name && code
      ? `${name} (${code})`
      : name || code || 'Candidate';

  const trimmedRef = (input.reference ?? '').trim();
  const hasTransactionId = Boolean(trimmedRef);

  return {
    candidateDisplay,
    amountFormatted: formatInr(input.amount),
    paidDateFormatted: formatDate(input.paidOn),
    transactionIdDisplay: hasTransactionId ? trimmedRef : 'Not provided',
    hasTransactionId,
    proofStatusText: (input.proofPath ?? '').trim()
      ? 'Proof file: attached'
      : 'No proof file',
  };
}

export const MODULE_TOPIC_TITLE_MIN_LENGTH = 2;
export const MODULE_TOPIC_TITLE_MAX_LENGTH = 200;

export function validateModuleTopicTitle(
  rawTitle: string,
  existingTopics: Array<Pick<ModuleTopic, 'id' | 'title'>>,
  excludeTopicId?: string | null,
): { ok: true; title: string } | { ok: false; error: string } {
  const title = rawTitle.trim();
  if (
    title.length < MODULE_TOPIC_TITLE_MIN_LENGTH ||
    title.length > MODULE_TOPIC_TITLE_MAX_LENGTH
  ) {
    return {
      ok: false,
      error: `Topic title must be between ${MODULE_TOPIC_TITLE_MIN_LENGTH} and ${MODULE_TOPIC_TITLE_MAX_LENGTH} characters.`,
    };
  }
  const lower = title.toLowerCase();
  const duplicate = existingTopics.some(
    (t) =>
      t.id !== excludeTopicId &&
      (t.title ?? '').trim().toLowerCase() === lower,
  );
  if (duplicate) {
    return {
      ok: false,
      error: 'A topic with this title already exists in this module.',
    };
  }
  return { ok: true, title };
}

export function sortModuleTopics<
  TTopic extends Pick<ModuleTopic, 'id' | 'position' | 'created_at'>,
>(topics: ReadonlyArray<TTopic>): TTopic[] {
  return [...topics].sort((a, b) => {
    const posDiff = Number(a.position ?? 0) - Number(b.position ?? 0);
    if (posDiff !== 0) return posDiff;
    const createdCmp = (a.created_at ?? '').localeCompare(b.created_at ?? '');
    if (createdCmp !== 0) return createdCmp;
    return String(a.id).localeCompare(String(b.id));
  });
}

export function getNextModuleTopicPosition(
  topics: ReadonlyArray<Pick<ModuleTopic, 'position'>>,
): number {
  if (topics.length === 0) return 10;
  const maxPos = topics.reduce(
    (max, t) => Math.max(max, Number(t.position) || 0),
    0,
  );
  const byCount = (topics.length + 1) * 10;
  return Math.max(maxPos + 10, byCount);
}

export function reorderModuleTopicsWithPositions<
  TTopic extends Pick<ModuleTopic, 'id' | 'position' | 'created_at'>,
>(
  topics: ReadonlyArray<TTopic>,
  topicId: string,
  direction: 'up' | 'down',
): {
  changed: boolean;
  ordered: TTopic[];
  updates: Array<{ id: string; position: number }>;
} {
  const ordered = sortModuleTopics(topics);
  const idx = ordered.findIndex((t) => t.id === topicId);
  if (idx === -1) {
    return { changed: false, ordered, updates: [] };
  }
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= ordered.length) {
    return { changed: false, ordered, updates: [] };
  }

  const swapped = [...ordered];
  const current = swapped[idx];
  swapped[idx] = swapped[targetIdx];
  swapped[targetIdx] = current;

  const updates: Array<{ id: string; position: number }> = [];
  const renumbered = swapped.map((t, index) => {
    const nextPosition = (index + 1) * 10;
    if (t.position !== nextPosition) {
      updates.push({ id: t.id, position: nextPosition });
    }
    return {
      ...t,
      position: nextPosition,
    };
  });

  return {
    changed: updates.length > 0,
    ordered: renumbered,
    updates,
  };
}

export function sortBatchTopics<
  TTopic extends Pick<BatchTopic, 'id' | 'position'>,
>(topics: ReadonlyArray<TTopic>): TTopic[] {
  return [...topics].sort((a, b) => {
    const posDiff = Number(a.position ?? 0) - Number(b.position ?? 0);
    if (posDiff !== 0) return posDiff;
    return String(a.id).localeCompare(String(b.id));
  });
}

export function computeTopicsProgress(
  topics: ReadonlyArray<Pick<BatchTopic, 'status'>>,
): { completed: number; total: number; percent: number } {
  const total = topics.length;
  if (total === 0) {
    return { completed: 0, total: 0, percent: 0 };
  }
  const completed = topics.filter((t) => t.status === 'completed').length;
  const percent = Math.round((completed / total) * 100);
  return { completed, total, percent };
}

export function filterPendingBatchTopics<TTopic extends BatchTopic>(
  topics: ReadonlyArray<TTopic>,
): TTopic[] {
  return sortBatchTopics(topics).filter((t) => t.status === 'pending');
}

export function normalizeTopicEmailStatus(
  raw: unknown,
): TopicEmailStatus {
  const row = Array.isArray(raw) ? raw[0] : raw;
  if (!row || typeof row !== 'object') {
    return { total: 0, sent: 0, waiting: 0 };
  }
  const obj = row as Partial<Record<keyof TopicEmailStatus, unknown>>;
  return {
    total: Math.max(0, Number(obj.total ?? 0) || 0),
    sent: Math.max(0, Number(obj.sent ?? 0) || 0),
    waiting: Math.max(0, Number(obj.waiting ?? 0) || 0),
  };
}

export function getAutoFilledSessionTopicText(
  currentText: string,
  selectedTopicId: string,
  topics: ReadonlyArray<Pick<BatchTopic, 'id' | 'title'>>,
): string {
  if (currentText.trim().length > 0 || !selectedTopicId) {
    return currentText;
  }
  const matched = topics.find((t) => t.id === selectedTopicId);
  return matched ? matched.title : currentText;
}
