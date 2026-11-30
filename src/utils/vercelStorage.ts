import {
  AdminScheduleItem,
  ExamPackage,
  ExamResultSummary,
  ParticipantProfile,
  StudentAnswer,
} from '../types/cbt';
import { ProctorParticipantRow } from '../components/ProctorDashboardView';
import { AdminProctorItem } from '../components/AdminViews';

export interface CBTCloudPayload {
  packages?: ExamPackage[];
  packagePatch?: ExamPackage | ExamPackage[];
  packageQuestionAppend?: {
    packageId: string;
    questions: unknown[];
    questionsUpdatedAt?: number;
  };
  deletedPackageIds?: string[];
  forceReplacePackages?: boolean;
  packagesUpdatedAt?: number;
  schedules?: AdminScheduleItem[];
  deletedScheduleIds?: string[];
  forceReplaceSchedules?: boolean;
  schedulesUpdatedAt?: number;
  participants?: ProctorParticipantRow[];
  participantPatch?:
    | Partial<ProctorParticipantRow>
    | Partial<ProctorParticipantRow>[];
  deletedParticipantIds?: string[];
  forceReplaceParticipants?: boolean;
  proctors?: AdminProctorItem[];
  activeToken?: string;
  tokenUpdatedAt?: number;
  forceTokenUpdate?: boolean;
  resultsHistory?: ExamResultSummary[];
  resultAppend?: ExamResultSummary;
  resultsClearedAt?: number;
  adminSettings?: Record<string, unknown> & { updatedAt?: number };
  updatedAt?: number;
  clientNow?: number;
  schemaVersion?: number;
}

export interface VercelStorageResponse {
  ok: boolean;
  engine: 'vercel-kv' | 'vercel-serverless' | 'local';
  storageBackend?: 'supabase' | 'redis' | 'local';
  serverTime?: number;
  ephemeralStorageWarning?: boolean;
  savedOnServer?: boolean;
  updatedAt?: number;
  unchanged?: boolean;
  packagesOmitted?: boolean;
  resultsOmitted?: boolean;
  packagesUpdatedAt?: number;
  networkError?: boolean;
  timeout?: boolean;
  rateLimited?: boolean;
  quotaExceeded?: boolean;
  kvError?: boolean;
  kvErrorKind?: string;
  status?: number;
  reason?: string;
  error?: string;
  data: CBTCloudPayload | null;
}

export interface AuthLoginRequest {
  role: 'admin' | 'proctor' | 'student';
  username: string;
  password: string;
  encryptionCode?: string;
}

export interface AuthLoginResponse {
  ok: boolean;
  status?: number;
  serverEmpty?: boolean;
  networkError?: boolean;
  quotaExceeded?: boolean;
  kvError?: boolean;
  kvErrorKind?: string;
  error?: string;
  reason?: string;
  token?: string;
  role?: 'admin' | 'proctor' | 'student';
  serverTime?: number;
  completedSubjects?: string[];
  schedules?: AdminScheduleItem[];
  ownRow?: Record<string, any>;
  account?: Record<string, any>;
}

export interface VerifyExamEntryResponse {
  ok: boolean;
  networkError?: boolean;
  quotaExceeded?: boolean;
  kvError?: boolean;
  kvErrorKind?: string;
  status?: number;
  serverTime?: number;
  error?: string;
  reason?:
    | 'non_active'
    | 'locked'
    | 'invalid_token'
    | 'no_schedule'
    | 'unauthorized'
    | 'session_replaced';
  schedule?: AdminScheduleItem;
  schedules?: AdminScheduleItem[];
  ownRow?: Record<string, any>;
  examPackage?: ExamPackage;
  participantStatus?: 'Active' | 'Non Active';
}

export interface ReportViolationResponse {
  ok: boolean;
  engine?: 'vercel-kv' | 'vercel-serverless' | 'local';
  networkError?: boolean;
  quotaExceeded?: boolean;
  kvError?: boolean;
  kvErrorKind?: string;
  status?: number;
  reason?: string;
  serverTime?: number;
  updatedAt?: number;
  violationCount?: number;
  violationReason?: string;
  violationAt?: string;
  violationTimestamp?: number;
  answersWiped?: boolean;
  participant?: Record<string, any>;
  error?: string;
}

export interface StartExamServerResponse {
  ok: boolean;
  engine?: 'vercel-kv' | 'vercel-serverless' | 'local';
  networkError?: boolean;
  quotaExceeded?: boolean;
  kvError?: boolean;
  kvErrorKind?: string;
  timeout?: boolean;
  status?: number;
  reason?: string;
  serverTime?: number;
  examStartedAt?: number;
  examDeadlineAt?: number;
  remainingSeconds?: number;
  error?: string;
}

export interface SubmitExamServerResponse {
  ok: boolean;
  engine?: 'vercel-kv' | 'vercel-serverless' | 'local';
  networkError?: boolean;
  quotaExceeded?: boolean;
  kvError?: boolean;
  kvErrorKind?: string;
  timeout?: boolean;
  fallbackClientGrade?: boolean;
  status?: number;
  reason?: string;
  serverTime?: number;
  error?: string;
  updatedAt?: number;
  summary?: ExamResultSummary;
}

// Keep Bearer session token strictly in JS memory (never in localStorage/sessionStorage)
let authSessionToken: string | null = null;
let authSessionRole: 'admin' | 'proctor' | 'student' | null = null;

// Track server-vs-client clock offset so CRDT timestamps stay consistent even on skewed devices
let serverClockOffsetMs = 0;

function syncServerClock(serverTime?: number): void {
  if (typeof serverTime === 'number' && Number.isFinite(serverTime) && serverTime > 0) {
    serverClockOffsetMs = serverTime - Date.now();
  }
}

export function getServerNow(): number {
  return Date.now() + serverClockOffsetMs;
}

export function setAuthSessionToken(
  token: string | null,
  role?: 'admin' | 'proctor' | 'student' | null
): void {
  authSessionToken = token && token.trim() ? token.trim() : null;
  authSessionRole = authSessionToken ? role || authSessionRole : null;
}

export function getAuthSessionRole(): 'admin' | 'proctor' | 'student' | null {
  return authSessionToken ? authSessionRole : null;
}

export function hasAuthSessionToken(): boolean {
  return Boolean(authSessionToken);
}

export function getAuthSessionToken(): string | null {
  return authSessionToken;
}

export function clearAuthSessionToken(): void {
  authSessionToken = null;
  authSessionRole = null;
}

type SessionReplacedHandler = (message: string) => void;
const sessionReplacedHandlers = new Set<SessionReplacedHandler>();

export function onSessionReplaced(handler: SessionReplacedHandler): () => void {
  sessionReplacedHandlers.add(handler);
  return () => {
    sessionReplacedHandlers.delete(handler);
  };
}

function notifyIfSessionReplaced(
  status: number,
  reason?: string,
  errorMsg?: string,
  tokenUsed?: string | null
): void {
  if (
    status === 401 &&
    reason === 'session_replaced' &&
    (!tokenUsed || tokenUsed === authSessionToken)
  ) {
    clearAuthSessionToken();
    const msg =
      errorMsg ||
      'Sesi Anda dihentikan karena akun ini login di perangkat lain.';
    sessionReplacedHandlers.forEach((fn) => {
      try {
        fn(msg);
      } catch {
        // ignore
      }
    });
  }
}

function buildAuthHeaders(
  extra?: Record<string, string>,
  overrideToken?: string | null
): Record<string, string> {
  const effectiveToken =
    overrideToken && overrideToken.trim()
      ? overrideToken.trim()
      : authSessionToken;
  return {
    Accept: 'application/json',
    ...(effectiveToken
      ? {
          Authorization: `Bearer ${effectiveToken}`,
          'X-CBT-Session': effectiveToken,
        }
      : {}),
    ...(extra || {}),
  };
}

function isAbortTimeoutError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      'name' in err &&
      (err as { name?: string }).name === 'AbortError'
  );
}

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit,
  timeoutMs = 12_000
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

let cooldownUntilMs = 0;
let consecutiveThrottleCount = 0;
let lastCooldownQuotaExceeded = false;
let lastCooldownKvErrorKind = '';
let lastCooldownError = '';

function markThrottleBackoff(
  status: number,
  quotaExceeded?: boolean,
  errorMsg?: string,
  kvErrorKind?: string
): void {
  // Never trigger cooldown backoff on 403 because /api/storage uses 403 for domain rejections
  // (e.g. non_active, locked, invalid_token, completed); only back off on 429 or 503.
  if (status === 429 || status === 503) {
    consecutiveThrottleCount = Math.min(consecutiveThrottleCount + 1, 4);
    const jitterMs = Math.floor(Math.random() * 10_000);
    if (quotaExceeded) {
      lastCooldownQuotaExceeded = true;
      lastCooldownKvErrorKind = kvErrorKind || 'quota_exceeded';
      lastCooldownError =
        errorMsg ||
        'Kuota bandwidth/request Database Redis (Upstash) habis (HTTP 429). Hubungkan database Redis baru di Vercel Marketplace lalu Redeploy.';
      cooldownUntilMs = Date.now() + Math.min(120_000, 60_000 + jitterMs);
    } else {
      const baseMs = 15_000 * Math.pow(2, consecutiveThrottleCount - 1);
      lastCooldownQuotaExceeded = false;
      lastCooldownKvErrorKind = kvErrorKind || '';
      if (errorMsg) lastCooldownError = errorMsg;
      cooldownUntilMs = Date.now() + Math.min(120_000, baseMs) + (jitterMs % 5_000);
    }
  }
}

function clearThrottleBackoff(): void {
  consecutiveThrottleCount = 0;
  cooldownUntilMs = 0;
  lastCooldownQuotaExceeded = false;
  lastCooldownKvErrorKind = '';
  lastCooldownError = '';
}

export function isCloudSyncCoolingDown(): boolean {
  return Date.now() < cooldownUntilMs;
}

export async function authenticateWithServer(
  req: AuthLoginRequest
): Promise<AuthLoginResponse> {
  const attemptLogin = async (): Promise<AuthLoginResponse> => {
    try {
      const res = await fetchWithTimeout(
        '/api/storage',
        {
          method: 'POST',
          headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            action: 'auth_login',
            role: req.role,
            username: req.username,
            password: req.password,
            encryptionCode: req.encryptionCode,
            schemaVersion: 3,
          }),
        },
        12_000
      );
      const json = (await res.json().catch(() => ({}))) as AuthLoginResponse;
      syncServerClock(json.serverTime);
      if (res.ok && json.ok && json.token) {
        setAuthSessionToken(json.token, json.role || req.role);
        clearThrottleBackoff();
        return json;
      }
      if (res.status === 429 || res.status === 503) {
        markThrottleBackoff(
          res.status,
          Boolean(json.quotaExceeded),
          json.error,
          json.kvErrorKind
        );
      }
      return {
        ok: false,
        status: res.status,
        serverEmpty: Boolean(json.serverEmpty),
        quotaExceeded: Boolean(json.quotaExceeded),
        kvError: Boolean(json.kvError),
        kvErrorKind: json.kvErrorKind,
        error: json.error,
        reason: json.reason,
        completedSubjects: Array.isArray(json.completedSubjects)
          ? json.completedSubjects
          : undefined,
      };
    } catch (err) {
      return {
        ok: false,
        networkError: true,
        ...(isAbortTimeoutError(err)
          ? {
              error:
                'Koneksi ke server melebihi batas waktu (timeout). Silakan coba lagi.',
            }
          : {}),
      };
    }
  };

  const firstAttempt = await attemptLogin();
  if (
    !firstAttempt.ok &&
    !firstAttempt.quotaExceeded &&
    firstAttempt.status !== 429 &&
    (firstAttempt.status === 503 || firstAttempt.networkError)
  ) {
    await new Promise((resolve) => window.setTimeout(resolve, 450));
    return attemptLogin();
  }
  return firstAttempt;
}

export async function logoutFromServer(
  overrideToken?: string | null
): Promise<void> {
  const effectiveToken =
    overrideToken && overrideToken.trim()
      ? overrideToken.trim()
      : authSessionToken;
  if (!effectiveToken) return;
  try {
    await fetchWithTimeout(
      '/api/storage',
      {
        method: 'POST',
        headers: buildAuthHeaders(
          { 'Content-Type': 'application/json' },
          effectiveToken
        ),
        body: JSON.stringify({
          action: 'auth_logout',
          schemaVersion: 3,
        }),
        keepalive: true,
      },
      5_000
    );
  } catch {
    // Best-effort revocation; local session token is still cleared immediately
  }
}

export async function verifyExamEntryWithServer(params: {
  username: string;
  enteredToken: string;
  selectedScheduleId?: string;
}): Promise<VerifyExamEntryResponse> {
  try {
    const res = await fetchWithTimeout(
      '/api/storage',
      {
        method: 'POST',
        headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'verify_exam_entry',
          username: params.username,
          enteredToken: params.enteredToken,
          selectedScheduleId: params.selectedScheduleId,
          schemaVersion: 3,
        }),
      },
      12_000
    );
    const json = (await res.json().catch(() => ({}))) as VerifyExamEntryResponse;
    syncServerClock(json.serverTime);
    if (res.ok && json.ok) {
      clearThrottleBackoff();
      return json;
    }
    if (res.status === 429 || res.status === 503) {
      markThrottleBackoff(
        res.status,
        Boolean(json.quotaExceeded),
        json.error,
        json.kvErrorKind
      );
    }
    notifyIfSessionReplaced(res.status, json.reason, json.error);
    return {
      ok: false,
      status: res.status,
      quotaExceeded: Boolean(json.quotaExceeded),
      kvError: Boolean(json.kvError),
      kvErrorKind: json.kvErrorKind,
      error: json.error,
      reason: json.reason,
      participantStatus: json.participantStatus,
    };
  } catch (err) {
    return {
      ok: false,
      networkError: true,
      ...(isAbortTimeoutError(err)
        ? { error: 'Verifikasi token ke server melebihi batas waktu (timeout). Coba ulangi.' }
        : {}),
    };
  }
}

export async function startExamOnServer(params: {
  username: string;
  packageId: string;
  packageTitle?: string;
  durationMinutes?: number;
}): Promise<StartExamServerResponse> {
  try {
    const res = await fetchWithTimeout(
      '/api/storage',
      {
        method: 'POST',
        headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'start_exam',
          username: params.username,
          packageId: params.packageId,
          packageTitle: params.packageTitle,
          durationMinutes: params.durationMinutes,
          schemaVersion: 3,
        }),
      },
      10_000
    );
    const json = (await res.json().catch(() => ({}))) as StartExamServerResponse;
    syncServerClock(json.serverTime);
    if (res.ok && json.ok) {
      return json;
    }
    notifyIfSessionReplaced(res.status, json.reason, json.error);
    return {
      ok: false,
      status: res.status,
      quotaExceeded: Boolean(json.quotaExceeded),
      kvError: Boolean(json.kvError),
      kvErrorKind: json.kvErrorKind,
      reason: json.reason,
      error: json.error,
    };
  } catch (err) {
    return {
      ok: false,
      networkError: true,
      timeout: isAbortTimeoutError(err),
    };
  }
}

export async function reportViolationToServer(
  params: {
    username: string;
    reason: string;
    packageId?: string;
    draftAnswers?: Record<string, StudentAnswer>;
    remainingSeconds?: number;
  },
  options?: {
    overrideToken?: string | null;
    keepalive?: boolean;
  }
): Promise<ReportViolationResponse> {
  try {
    const serializedBody = JSON.stringify({
      action: 'report_violation',
      username: params.username,
      reason: params.reason,
      packageId: params.packageId,
      ...(params.draftAnswers ? { draftAnswers: params.draftAnswers } : {}),
      ...(typeof params.remainingSeconds === 'number'
        ? { remainingSeconds: params.remainingSeconds }
        : {}),
      schemaVersion: 3,
    });
    const useKeepalive =
      Boolean(options?.keepalive) && serializedBody.length < 55_000;
    const res = await fetchWithTimeout(
      '/api/storage',
      {
        method: 'POST',
        headers: buildAuthHeaders(
          { 'Content-Type': 'application/json' },
          options?.overrideToken
        ),
        body: serializedBody,
        ...(useKeepalive ? { keepalive: true } : {}),
      },
      10_000
    );
    const json = (await res.json().catch(() => ({}))) as ReportViolationResponse;
    syncServerClock(json.serverTime);
    if (res.ok && json.ok) {
      return json;
    }
    notifyIfSessionReplaced(
      res.status,
      json.reason,
      json.error,
      options?.overrideToken
    );
    return {
      ok: false,
      status: res.status,
      quotaExceeded: Boolean(json.quotaExceeded),
      kvError: Boolean(json.kvError),
      kvErrorKind: json.kvErrorKind,
      reason: json.reason,
      error: json.error,
    };
  } catch {
    return {
      ok: false,
      networkError: true,
    };
  }
}

export async function submitExamToServer(params: {
  packageId: string;
  packageTitle: string;
  answers: Record<string, StudentAnswer>;
  timeUsedSeconds: number;
  participant: ParticipantProfile;
  submissionId?: string;
}): Promise<SubmitExamServerResponse> {
  try {
    const res = await fetchWithTimeout(
      '/api/storage',
      {
        method: 'POST',
        headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'submit_exam',
          packageId: params.packageId,
          packageTitle: params.packageTitle,
          answers: params.answers,
          timeUsedSeconds: params.timeUsedSeconds,
          participant: params.participant,
          ...(params.submissionId ? { submissionId: params.submissionId } : {}),
          schemaVersion: 3,
        }),
      },
      15_000
    );
    const json = (await res.json().catch(() => ({}))) as SubmitExamServerResponse;
    syncServerClock(json.serverTime);
    if (res.status === 429 || res.status === 503) {
      markThrottleBackoff(
        res.status,
        Boolean(json.quotaExceeded),
        json.error,
        json.kvErrorKind
      );
    }
    if (res.ok && json.ok) {
      clearThrottleBackoff();
      return {
        ...json,
        engine: json.engine || 'vercel-serverless',
      };
    }
    notifyIfSessionReplaced(res.status, json.reason, json.error);
    return {
      ok: false,
      status: res.status,
      quotaExceeded: Boolean(json.quotaExceeded),
      kvError: Boolean(json.kvError),
      kvErrorKind: json.kvErrorKind,
      reason: json.reason,
      fallbackClientGrade: Boolean(json.fallbackClientGrade),
      error: json.error,
    };
  } catch (err) {
    const timedOut = isAbortTimeoutError(err);
    return {
      ok: false,
      networkError: true,
      timeout: timedOut,
      ...(timedOut
        ? {
            error:
              'Pengiriman jawaban ke server melebihi batas waktu (timeout). Jawaban tetap tersimpan aman di antrean perangkat dan akan dikirim ulang otomatis.',
          }
        : {}),
    };
  }
}

export async function requestResetFromServer(username: string): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(
      '/api/storage',
      {
        method: 'POST',
        headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'request_reset',
          username,
          schemaVersion: 3,
        }),
      },
      8_000
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchVercelStorage(options?: {
  since?: number;
  pkgSince?: number;
  skipPackages?: boolean;
  skipResults?: boolean;
  skipStudents?: boolean;
  studentHint?: string;
  force?: boolean;
}): Promise<VercelStorageResponse> {
  if (!options?.force && Date.now() < cooldownUntilMs) {
    return {
      ok: false,
      engine: 'local',
      rateLimited: true,
      ...(lastCooldownQuotaExceeded
        ? {
            quotaExceeded: true,
            kvError: true,
            kvErrorKind: lastCooldownKvErrorKind || 'quota_exceeded',
          }
        : {}),
      ...(lastCooldownError ? { error: lastCooldownError } : {}),
      data: null,
    };
  }

  try {
    const params = new URLSearchParams();
    if (typeof options?.since === 'number' && options.since > 0) {
      params.set('since', String(Math.floor(options.since)));
    }
    if (typeof options?.pkgSince === 'number' && options.pkgSince > 0) {
      params.set('pkgSince', String(Math.floor(options.pkgSince)));
    }
    if (options?.skipPackages) {
      params.set('skipPackages', '1');
    }
    if (options?.skipResults) {
      params.set('skipResults', '1');
    }
    if (options?.skipStudents) {
      params.set('skipStudents', '1');
    }
    if (options?.studentHint && options.studentHint.trim()) {
      params.set('studentHint', options.studentHint.trim().toUpperCase());
    }
    const queryStr = params.toString();
    const res = await fetchWithTimeout(
      `/api/storage${queryStr ? `?${queryStr}` : ''}`,
      {
        method: 'GET',
        headers: buildAuthHeaders(),
        cache: 'no-store',
      },
      12_000
    );
    if (!res.ok) {
      const errJson = (await res.json().catch(() => ({}))) as {
        reason?: string;
        error?: string;
        storageBackend?: 'supabase' | 'redis' | 'local';
        quotaExceeded?: boolean;
        kvError?: boolean;
        kvErrorKind?: string;
      };
      if (res.status === 429 || res.status === 503) {
        markThrottleBackoff(
          res.status,
          Boolean(errJson.quotaExceeded),
          errJson.error,
          errJson.kvErrorKind
        );
        return {
          ok: false,
          engine: 'local',
          ...(errJson.storageBackend
            ? { storageBackend: errJson.storageBackend }
            : {}),
          rateLimited: true,
          quotaExceeded: Boolean(errJson.quotaExceeded),
          kvError: Boolean(errJson.kvError),
          kvErrorKind: errJson.kvErrorKind,
          status: res.status,
          reason: errJson.reason,
          error: errJson.error,
          data: null,
        };
      }
      notifyIfSessionReplaced(res.status, errJson.reason, errJson.error);
      return {
        ok: false,
        engine: 'local',
        ...(errJson.storageBackend
          ? { storageBackend: errJson.storageBackend }
          : {}),
        status: res.status,
        reason: errJson.reason,
        error: errJson.error,
        quotaExceeded: Boolean(errJson.quotaExceeded),
        kvError: Boolean(errJson.kvError),
        kvErrorKind: errJson.kvErrorKind,
        data: null,
      };
    }
    clearThrottleBackoff();
    const json = (await res.json()) as VercelStorageResponse;
    syncServerClock(json.serverTime);
    return json;
  } catch {
    return { ok: false, engine: 'local', data: null };
  }
}

export async function saveVercelStorage(
  payload: Partial<CBTCloudPayload>,
  options?: {
    overrideToken?: string | null;
    keepalive?: boolean;
  }
): Promise<VercelStorageResponse> {
  try {
    const serializedBody = JSON.stringify({
      ...payload,
      clientNow: Date.now(),
      schemaVersion: 3,
    });
    const isLargeUpload =
      payload.packages !== undefined ||
      payload.packagePatch !== undefined ||
      payload.packageQuestionAppend !== undefined ||
      payload.participants !== undefined ||
      payload.resultsHistory !== undefined ||
      serializedBody.length > 50_000;
    const useKeepalive =
      Boolean(options?.keepalive) && serializedBody.length < 55_000;
    const res = await fetchWithTimeout(
      '/api/storage',
      {
        method: 'POST',
        headers: buildAuthHeaders(
          { 'Content-Type': 'application/json' },
          options?.overrideToken
        ),
        body: serializedBody,
        ...(useKeepalive ? { keepalive: true } : {}),
      },
      isLargeUpload ? 45_000 : 15_000
    );
    if (!res.ok) {
      if (res.status === 413) {
        return {
          ok: false,
          engine: 'local',
          status: 413,
          error:
            'Ukuran data soal/gambar melebihi batas kirim server (4,5 MB). Kurangi resolusi gambar atau unggah secara bertahap per mata pelajaran.',
          data: null,
        };
      }
      const errJson = (await res.json().catch(() => ({}))) as {
        reason?: string;
        error?: string;
        storageBackend?: 'supabase' | 'redis' | 'local';
        quotaExceeded?: boolean;
        kvError?: boolean;
        kvErrorKind?: string;
      };
      if (res.status === 429 || res.status === 503) {
        markThrottleBackoff(
          res.status,
          Boolean(errJson.quotaExceeded),
          errJson.error,
          errJson.kvErrorKind
        );
        return {
          ok: false,
          engine: 'local',
          ...(errJson.storageBackend
            ? { storageBackend: errJson.storageBackend }
            : {}),
          rateLimited: true,
          quotaExceeded: Boolean(errJson.quotaExceeded),
          kvError: Boolean(errJson.kvError),
          kvErrorKind: errJson.kvErrorKind,
          status: res.status,
          reason: errJson.reason,
          error: errJson.error,
          data: null,
        };
      }
      notifyIfSessionReplaced(
        res.status,
        errJson.reason,
        errJson.error,
        options?.overrideToken
      );
      return {
        ok: false,
        engine: 'local',
        ...(errJson.storageBackend
          ? { storageBackend: errJson.storageBackend }
          : {}),
        status: res.status,
        reason: errJson.reason,
        error: errJson.error,
        quotaExceeded: Boolean(errJson.quotaExceeded),
        kvError: Boolean(errJson.kvError),
        kvErrorKind: errJson.kvErrorKind,
        data: null,
      };
    }
    clearThrottleBackoff();
    const json = (await res.json()) as VercelStorageResponse;
    syncServerClock(json.serverTime);
    return json;
  } catch (err) {
    const timedOut = isAbortTimeoutError(err);
    return {
      ok: false,
      engine: 'local',
      networkError: true,
      timeout: timedOut,
      error: timedOut
        ? 'Waktu kirim data ke server habis (timeout 45 detik). Perkecil ukuran gambar di soal atau unggah per mata pelajaran.'
        : 'Koneksi ke server terputus saat menyimpan data (network error). Periksa koneksi internet lalu coba lagi.',
      data: null,
    };
  }
}

export async function pullStorageFromUrl(
  targetUrl?: string,
  sourceToken?: string
): Promise<VercelStorageResponse> {
  const cleanUrl = String(targetUrl || '').trim();
  const cleanToken = String(sourceToken || '').trim();
  if (
    !cleanUrl ||
    cleanUrl === '/api/storage' ||
    cleanUrl.startsWith('/api/storage?')
  ) {
    return fetchVercelStorage({ force: true });
  }

  try {
    const res = await fetchWithTimeout(
      '/api/storage',
      {
        method: 'POST',
        headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'pull_external_storage',
          targetUrl: cleanUrl,
          ...(cleanToken ? { sourceToken: cleanToken } : {}),
          schemaVersion: 3,
        }),
      },
      25_000
    );
    const json = (await res.json().catch(() => ({}))) as VercelStorageResponse;
    syncServerClock(json.serverTime);
    if (res.ok && json.ok && json.data) {
      clearThrottleBackoff();
      return json;
    }

    // Fallback: try direct browser GET if same-origin or CORS-enabled JSON endpoint
    let directEndpoint = cleanUrl;
    if (!directEndpoint.startsWith('/')) {
      const withProto = /^https?:\/\//i.test(directEndpoint)
        ? directEndpoint
        : `https://${directEndpoint}`;
      const u = new URL(withProto);
      if (!u.pathname || u.pathname === '/') {
        u.pathname = '/api/storage';
      }
      directEndpoint = u.toString();
    }
    const directRes = await fetchWithTimeout(
      directEndpoint,
      {
        method: 'GET',
        headers: buildAuthHeaders(),
        cache: 'no-store',
      },
      12_000
    );
    if (directRes.ok) {
      const directJson = (await directRes.json().catch(() => null)) as Record<
        string,
        any
      > | null;
      const extracted =
        directJson &&
        typeof directJson === 'object' &&
        directJson.data &&
        typeof directJson.data === 'object'
          ? (directJson.data as CBTCloudPayload)
          : directJson &&
            typeof directJson === 'object' &&
            (Array.isArray(directJson.participants) ||
              Array.isArray(directJson.schedules) ||
              Array.isArray(directJson.packages) ||
              Array.isArray(directJson.proctors))
          ? (directJson as CBTCloudPayload)
          : null;
      if (extracted) {
        return {
          ok: true,
          engine:
            (directJson?.engine as VercelStorageResponse['engine']) ||
            'vercel-serverless',
          updatedAt: Date.now(),
          data: extracted,
        };
      }
    }

    return {
      ok: false,
      engine: 'local',
      status: res.status,
      error:
        json.error ||
        `Gagal menarik data storage dari URL (${cleanUrl}). Pastikan URL valid dan dapat diakses.`,
      data: null,
    };
  } catch (err) {
    return {
      ok: false,
      engine: 'local',
      error: isAbortTimeoutError(err)
        ? 'Koneksi ke URL Storage melebihi batas waktu (timeout).'
        : 'Gagal menarik data dari URL Storage. Periksa format URL atau jaringan Anda.',
      data: null,
    };
  }
}

