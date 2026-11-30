import React, { useState, useEffect, useMemo } from 'react';
import {
  Play,
  Clock,
  FileText,
  AlertCircle,
  Lock,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import {
  AdminScheduleItem,
  ExamPackage,
  ExamResultSummary,
  ParticipantProfile,
} from '../types/cbt';
import {
  ProctorParticipantRow,
  doesKelasMatch,
  isParticipantStatusActive,
  normalizeKelasCode,
  resolveParticipantRuang,
} from './ProctorDashboardView';
import { getPkgClass } from './AdminViews';
import { stripDemoSampleIfUploadedPresent } from '../data/cbtData';
import {
  fetchVercelStorage,
  verifyExamEntryWithServer,
} from '../utils/vercelStorage';
import { detectMobileExamEnvironment } from '../utils/mobileExamLock';

export function cleanMapelTitle(raw?: string): string {
  return String(raw || '')
    .replace(/^Simulasi TKA\s*-\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function getRealQuestions(pkg?: ExamPackage | null) {
  if (!pkg || !Array.isArray(pkg.questions)) return [];
  return stripDemoSampleIfUploadedPresent(pkg.questions);
}

function pickBestMatchingPkg(candidates: ExamPackage[]): ExamPackage | undefined {
  if (candidates.length === 0) return undefined;
  return candidates.reduce((best, current) => {
    const bestQs = getRealQuestions(best).length;
    const currQs = getRealQuestions(current).length;
    const bestTs =
      typeof best.questionsUpdatedAt === 'number' ? best.questionsUpdatedAt : 0;
    const currTs =
      typeof current.questionsUpdatedAt === 'number'
        ? current.questionsUpdatedAt
        : 0;
    if (currTs !== bestTs && currQs > 0 && bestQs > 0) {
      return currTs > bestTs ? current : best;
    }
    return currQs > bestQs ? current : best;
  });
}

export function resolvePackageForSchedule(
  sch: AdminScheduleItem | undefined,
  packages: ExamPackage[]
): ExamPackage | undefined {
  if (!sch || typeof sch !== 'object') return undefined;

  const safePackages = Array.isArray(packages)
    ? packages.filter((p): p is ExamPackage => Boolean(p && typeof p === 'object'))
    : [];
  const rawMapelTitle = String(sch.mapel ?? '').trim();
  const targetMapelLower = cleanMapelTitle(rawMapelTitle);
  const parsedDuration = parseInt(String(sch.durasi ?? ''), 10);
  const normKelas = normalizeKelasCode(sch.kelas) || String(sch.kelas ?? '').trim();

  let matched: ExamPackage | undefined = undefined;

  if (targetMapelLower && safePackages.length > 0) {
    // 1. Strictly match exact subject title AND matching class first
    const exactTitleAndClassMatches = safePackages.filter(
      (pkg) =>
        cleanMapelTitle(pkg.title) === targetMapelLower &&
        (doesKelasMatch(sch.kelas, getPkgClass(pkg)) ||
          doesKelasMatch(getPkgClass(pkg), sch.kelas))
    );
    matched = pickBestMatchingPkg(exactTitleAndClassMatches);

    // 2. If none matched for the exact class, allow exact title match ONLY on class-agnostic ("Semua Kelas") packages
    if (!matched) {
      const exactTitleSharedClassMatches = safePackages.filter((pkg) => {
        if (cleanMapelTitle(pkg.title) !== targetMapelLower) return false;
        const rawTarget = String(pkg.targetClass ?? '').trim().toUpperCase();
        return (
          !rawTarget ||
          rawTarget === 'SEMUA' ||
          rawTarget === 'SEMUA KELAS'
        );
      });
      matched = pickBestMatchingPkg(exactTitleSharedClassMatches);
    }
  }

  // Never steal questions from another subject, another class, or built-in demo packages.
  // If no Bank Soal package matches this schedule's subject + class yet, return an empty 0-question package.
  if (!matched) {
    return {
      id: `empty_sch_${String(sch.id ?? 'default')}`,
      code: String(sch.id || 'MAPEL').toUpperCase(),
      title: rawMapelTitle || 'Mata Pelajaran Ujian',
      level: 'SMA / MA / SMK / Sederajat',
      subtest: 'Wajib Umum',
      durationMinutes:
        !isNaN(parsedDuration) && parsedDuration > 0 ? parsedDuration : 90,
      targetClass: normKelas ? `Kelas ${normKelas}` : 'Kelas X',
      questions: [],
    };
  }

  return {
    ...matched,
    title: rawMapelTitle || String(matched.title ?? 'Mata Pelajaran Ujian'),
    targetClass: normKelas ? `Kelas ${normKelas}` : matched.targetClass,
    durationMinutes:
      !isNaN(parsedDuration) && parsedDuration > 0
        ? parsedDuration
        : matched.durationMinutes,
    questions: getRealQuestions(matched),
  };
}

interface ParticipantConfirmationProps {
  initialProfile: ParticipantProfile;
  packages: ExamPackage[];
  participants?: ProctorParticipantRow[];
  resultsHistory?: ExamResultSummary[];
  activeToken: string;
  isScheduleActive: boolean;
  activeSchedules: AdminScheduleItem[];
  onRefreshToken: () => void;
  onSyncRemoteData?: (data: {
    packages?: ExamPackage[];
    verifiedPackage?: ExamPackage;
    schedules?: AdminScheduleItem[];
    ownRow?: Record<string, any>;
    activeToken?: string;
    tokenUpdatedAt?: number;
  }) => void;
  onSubmitProfile: (profile: ParticipantProfile) => void;
}

export const ParticipantConfirmationView: React.FC<ParticipantConfirmationProps> = ({
  initialProfile,
  packages,
  participants = [],
  resultsHistory = [],
  activeToken,
  isScheduleActive,
  activeSchedules,
  onSyncRemoteData,
  onSubmitProfile,
}) => {
  // Resolve the logged-in student's registered name and class (read-only)
  const matchedParticipant = useMemo(() => {
    const cleanUsername = initialProfile.username.trim().toUpperCase();
    return participants.find(
      (p) =>
        p.username.trim().toUpperCase() === cleanUsername ||
        p.namaPeserta.trim().toUpperCase() === cleanUsername
    );
  }, [initialProfile.username, participants]);

  const resolvedFullName =
    matchedParticipant?.namaPeserta ||
    initialProfile.fullName ||
    initialProfile.username;

  const studentKelas = useMemo(() => {
    const rawKelas =
      matchedParticipant?.kelas || initialProfile.kelas || 'X';
    return normalizeKelasCode(rawKelas) || 'X';
  }, [initialProfile.kelas, matchedParticipant]);

  const studentRuang = useMemo(
    () => resolveParticipantRuang(matchedParticipant),
    [matchedParticipant]
  );

  // Strictly show only active schedules matching the student's class (never leak other classes/majors or legacy zombie SIMULASI schedules)
  const studentActiveSchedules = useMemo(() => {
    return activeSchedules.filter((sch) => {
      if (!sch || !sch.isActive) return false;
      const cleanName = cleanMapelTitle(sch.mapel);
      if (!cleanName) return false;
      if (
        /^\s*simulasi\b/i.test(cleanName) &&
        sch.simulasiWhitelistedV4 !== true
      ) {
        return false;
      }
      return doesKelasMatch(studentKelas, sch.kelas);
    });
  }, [activeSchedules, studentKelas]);

  const completedSubjectsSet = useMemo(() => {
    const cleanUser = (
      matchedParticipant?.username ||
      initialProfile.username ||
      ''
    )
      .trim()
      .toUpperCase();
    const isRowReset = Boolean(
      matchedParticipant && matchedParticipant.loginState !== 'Selesai'
    );
    const lastResetAt =
      typeof matchedParticipant?.lastResetAt === 'number' &&
      matchedParticipant.lastResetAt > 0
        ? matchedParticipant.lastResetAt
        : 0;
    if (!cleanUser) return new Set<string>();

    const rawResetSubjectTitle =
      matchedParticipant?.resetSubjectTitle ||
      packages.find(
        (p) =>
          p.id ===
          (matchedParticipant?.resetPackageId ||
            matchedParticipant?.violationPackageId ||
            matchedParticipant?.draftPackageId)
      )?.title ||
      '';
    const resetSubjectKey = cleanMapelTitle(rawResetSubjectTitle);

    const getResultTs = (r: ExamResultSummary): number => {
      if (typeof r.completedAtTs === 'number' && r.completedAtTs > 0) {
        return r.completedAtTs;
      }
      const match = String(r.id || '').match(/^res_(\d{10,})/);
      if (match) {
        const parsed = Number(match[1]);
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
      }
      return 0;
    };

    const titles = resultsHistory
      .filter((r) => {
        if (r?.participant?.username?.trim().toUpperCase() !== cleanUser) {
          return false;
        }
        // Only unlock the specific subject that was reset by Admin/Proctor
        // so other previously completed subjects remain locked.
        if (isRowReset && lastResetAt > 0) {
          const resultTs = getResultTs(r);
          const resultSubjectKey = cleanMapelTitle(r.packageTitle);
          if (resetSubjectKey) {
            if (
              resultSubjectKey === resetSubjectKey &&
              (resultTs === 0 || resultTs <= lastResetAt)
            ) {
              return false;
            }
            return true;
          }
          if (resultTs === 0 || resultTs <= lastResetAt) {
            return false;
          }
          return true;
        }
        return !isRowReset || studentActiveSchedules.length > 1;
      })
      .map((r) => cleanMapelTitle(r.packageTitle))
      .filter(Boolean);
    return new Set(titles);
  }, [
    initialProfile.username,
    matchedParticipant,
    packages,
    resultsHistory,
    studentActiveSchedules.length,
  ]);

  const isScheduleCompleted = useMemo(
    () => (sch?: AdminScheduleItem) =>
      Boolean(sch && completedSubjectsSet.has(cleanMapelTitle(sch.mapel))),
    [completedSubjectsSet]
  );

  const uncompletedStudentSchedules = useMemo(
    () => studentActiveSchedules.filter((s) => !isScheduleCompleted(s)),
    [studentActiveSchedules, isScheduleCompleted]
  );

  const allActiveSchedulesCompleted =
    studentActiveSchedules.length > 0 && uncompletedStudentSchedules.length === 0;

  const [selectedScheduleId, setSelectedScheduleId] = useState<string>(
    uncompletedStudentSchedules[0]?.id || studentActiveSchedules[0]?.id || ''
  );

  useEffect(() => {
    if (studentActiveSchedules.length === 0) {
      setSelectedScheduleId('');
      return;
    }
    const currentSelected = studentActiveSchedules.find(
      (s) => s.id === selectedScheduleId
    );
    if (
      !currentSelected ||
      (isScheduleCompleted(currentSelected) &&
        uncompletedStudentSchedules.length > 0)
    ) {
      setSelectedScheduleId(
        uncompletedStudentSchedules[0]?.id || studentActiveSchedules[0].id
      );
    }
  }, [
    studentActiveSchedules,
    uncompletedStudentSchedules,
    selectedScheduleId,
    isScheduleCompleted,
  ]);

  const selectedSchedule = useMemo(
    () =>
      studentActiveSchedules.find((s) => s.id === selectedScheduleId) ||
      uncompletedStudentSchedules[0] ||
      studentActiveSchedules[0],
    [studentActiveSchedules, uncompletedStudentSchedules, selectedScheduleId]
  );

  const nonTkaPackages = useMemo(
    () =>
      packages.filter(
        (pkg) =>
          !pkg.title.toLowerCase().includes('simulasi tka') &&
          !pkg.code.toUpperCase().startsWith('TKA-')
      ),
    [packages]
  );
  const availablePackages = nonTkaPackages.length > 0 ? nonTkaPackages : packages;

  const activePackage = useMemo(
    () =>
      selectedSchedule
        ? resolvePackageForSchedule(selectedSchedule, availablePackages)
        : undefined,
    [selectedSchedule, availablePackages]
  );

  const [enteredToken, setEnteredToken] = useState('');
  const [error, setError] = useState('');
  const [isVerifyingToken, setIsVerifyingToken] = useState(false);

  const isStudentDeactivated = Boolean(
    matchedParticipant && !isParticipantStatusActive(matchedParticipant.status)
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanInput = enteredToken
      .replace(/[\s\u200B-\u200D\uFEFF]+/g, '')
      .toUpperCase();
    if (!cleanInput) {
      setError('Silakan masukkan Token ujian terlebih dahulu.');
      return;
    }

    if (isStudentDeactivated) {
      setError(
        'Akses Ditolak: Status peserta Anda sedang Non Active pada menu Kelompok Tes. Silakan hubungi Proktor atau Administrator untuk mengaktifkan status peserta.'
      );
      return;
    }

    if (allActiveSchedulesCompleted || isScheduleCompleted(selectedSchedule)) {
      setError(
        'Anda sudah menyelesaikan mata pelajaran ini. Hubungi Proktor/Administrator jika membutuhkan Reset Login atau pilih jadwal ujian lain yang belum dikerjakan.'
      );
      return;
    }

    const cleanActiveProp = (activeToken || '').replace(/\s+/g, '').toUpperCase();
    let storedLocalToken = '';
    try {
      storedLocalToken = (
        localStorage.getItem('pusmendik_cbt_token_v1') || ''
      )
        .replace(/\s+/g, '')
        .toUpperCase();
    } catch {
      // ignore
    }

    const localTokenMatches =
      (cleanActiveProp.length > 0 && cleanInput === cleanActiveProp) ||
      (storedLocalToken.length > 0 && cleanInput === storedLocalToken);

    let isTokenValid = false;
    let remoteActiveSchedule: AdminScheduleItem | undefined = selectedSchedule;
    let resolvedPkg: ExamPackage | undefined = activePackage;
    const cleanStudentUser = (
      matchedParticipant?.username ||
      initialProfile.username ||
      ''
    )
      .trim()
      .toUpperCase();

    let serverSessionUnauthorized = false;

    // Always verify live server status (catches Non Active deactivation in Kelompok Tes) + server token + latest questions
    setIsVerifyingToken(true);
    try {
      const verifyRes = await verifyExamEntryWithServer({
        username: cleanStudentUser,
        enteredToken: cleanInput,
        selectedScheduleId: selectedSchedule?.id,
      });

      if (verifyRes.ok) {
        isTokenValid = true;
        if (verifyRes.schedule) {
          remoteActiveSchedule = verifyRes.schedule;
        }
        if (
          verifyRes.examPackage &&
          getRealQuestions(verifyRes.examPackage).length > 0
        ) {
          resolvedPkg = verifyRes.examPackage;
        }
        if (
          verifyRes.examPackage ||
          verifyRes.schedules ||
          verifyRes.ownRow
        ) {
          onSyncRemoteData?.({
            verifiedPackage: verifyRes.examPackage,
            schedules: verifyRes.schedules,
            ownRow: verifyRes.ownRow,
          });
        }
      } else if (!verifyRes.networkError) {
        if (verifyRes.reason === 'unauthorized') {
          serverSessionUnauthorized = true;
          setError(
            verifyRes.error ||
              'Sesi login peserta belum terverifikasi atau telah berakhir di server. Silakan klik Keluar lalu login kembali.'
          );
          return;
        }
        setError(
          verifyRes.error ||
            'Verifikasi ujian ditolak oleh server. Pastikan status peserta Active dan token sesuai.'
        );
        return;
      } else {
        // Genuine network outage during check: allow local token check only if browser already has synced local token
        isTokenValid = localTokenMatches;
      }

      // If verify_exam_entry already delivered a verified non-empty examPackage, no redundant full-DB fetch is needed.
      // Only fetch /api/storage when questions are still empty or verify had a network fallback.
      const needsSecondaryStorageFetch =
        Boolean(verifyRes.networkError) ||
        !resolvedPkg ||
        getRealQuestions(resolvedPkg).length === 0;

      if (needsSecondaryStorageFetch) {
        const res = await fetchVercelStorage({ force: true });
        if (!res.ok && (res.quotaExceeded || res.kvError) && res.error) {
          setError(res.error);
          return;
        }
        if (res.ok && res.data) {
          onSyncRemoteData?.({
            packages: res.data.packages,
            schedules: res.data.schedules,
            activeToken: res.data.activeToken,
            tokenUpdatedAt: res.data.tokenUpdatedAt,
          });

          // Double-check live participant status from server list
          if (Array.isArray(res.data.participants) && cleanStudentUser) {
            const liveRow = res.data.participants.find(
              (p) => p?.username?.trim().toUpperCase() === cleanStudentUser
            );
            if (liveRow && !isParticipantStatusActive(liveRow.status)) {
              setError(
                'Akses Ditolak: Status peserta Anda telah dinonaktifkan (Non Active) pada menu Kelompok Tes. Silakan hubungi Proktor atau Administrator.'
              );
              return;
            }
          }

          if (verifyRes.networkError) {
            const serverToken = String(res.data.activeToken || '')
              .replace(/\s+/g, '')
              .toUpperCase();
            if (serverToken && cleanInput === serverToken) {
              isTokenValid = true;
            }
          }

          if (Array.isArray(res.data.schedules)) {
            const remoteActiveList = res.data.schedules.filter((s) =>
              Boolean(s && s.isActive)
            );
            const exactRemote = remoteActiveList.filter((s) =>
              doesKelasMatch(studentKelas, s.kelas)
            );
            const matchingSelected = (remoteActiveSchedule || selectedSchedule)
              ? exactRemote.find(
                  (s) => s.id === (remoteActiveSchedule || selectedSchedule)?.id
                )
              : undefined;
            const firstUncompletedRemote = exactRemote.find(
              (s) => !isScheduleCompleted(s)
            );
            remoteActiveSchedule =
              matchingSelected ||
              firstUncompletedRemote ||
              exactRemote[0] ||
              undefined;
          }
          if (
            remoteActiveSchedule &&
            Array.isArray(res.data.packages) &&
            res.data.packages.length > 0
          ) {
            const fetchedPkg = resolvePackageForSchedule(
              remoteActiveSchedule,
              res.data.packages
            );
            if (fetchedPkg && getRealQuestions(fetchedPkg).length > 0) {
              resolvedPkg = fetchedPkg;
            }
          }
        }
      }
    } catch {
      isTokenValid = localTokenMatches;
    } finally {
      setIsVerifyingToken(false);
    }

    if (!remoteActiveSchedule) {
      setError(
        `Jadwal ujian untuk Kelas ${studentKelas} belum diaktifkan oleh Administrator. Mata pelajaran dan sesi ujian untuk kelas Anda belum tersedia saat ini.`
      );
      return;
    }

    if (!isTokenValid) {
      setError(
        serverSessionUnauthorized
          ? 'Sesi login peserta belum terverifikasi atau telah berakhir di server. Silakan klik Keluar lalu login kembali.'
          : 'Token yang Anda masukkan tidak sesuai dengan token ujian aktif saat ini. Pastikan token sesuai dengan yang tampil di Beranda Proktor/Administrator.'
      );
      return;
    }

    setError('');
    const resolvedSubjectTitle =
      remoteActiveSchedule?.mapel ||
      resolvedPkg?.title ||
      initialProfile.activeSubjectTitle ||
      'Ujian SAS';

    onSubmitProfile({
      ...initialProfile,
      fullName: resolvedFullName,
      kelas: studentKelas,
      activeSubjectTitle: resolvedSubjectTitle,
      selectedPackageId: resolvedPkg?.id || '',
      enteredToken: cleanInput,
    });
  };

  const hasActiveSchedule =
    Boolean(isScheduleActive) &&
    studentActiveSchedules.length > 0 &&
    Boolean(selectedSchedule);

  const activeSubjectLabel =
    hasActiveSchedule && String(selectedSchedule?.mapel || '').trim()
      ? String(selectedSchedule!.mapel).trim()
      : '-';

  return (
    <main className="flex-1 max-w-[1200px] w-full mx-auto px-4 sm:px-8 py-8">
      {/* Main Confirmation Card */}
      <div className="max-w-[680px] mx-auto bg-white rounded-[14px] px-7 sm:px-10 py-8 shadow-[0_20px_50px_-12px_rgba(15,23,42,0.14)] border border-slate-100">
        <h1 className="text-xl font-bold text-slate-800">
          Konfirmasi Data Peserta
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          Pastikan identitas peserta, kelas, dan mata pelajaran di bawah ini sudah sesuai, lalu masukkan token untuk memulai ujian.
        </p>

        {error && (
          <div className="mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 flex items-center gap-2 text-xs font-medium text-rose-700">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {/* Satuan Pendidikan */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 sm:items-center py-1.5 border-b border-slate-100">
            <label className="text-xs font-semibold text-slate-500">
              Satuan Pendidikan
            </label>
            <div className="sm:col-span-2 text-sm font-medium text-slate-900">
              {initialProfile.schoolName}
            </div>
          </div>

          {/* Nama Peserta (Tidak dapat diedit oleh siswa) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 sm:items-center py-1.5 border-b border-slate-100">
            <label className="text-xs font-semibold text-slate-500">
              Nama Peserta
            </label>
            <div className="sm:col-span-2 text-sm font-bold text-slate-900">
              {resolvedFullName}
            </div>
          </div>

          {/* Kelas Peserta (Warna Hitam) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 sm:items-center py-1.5 border-b border-slate-100">
            <label className="text-xs font-semibold text-slate-500">
              Kelas Peserta
            </label>
            <div className="sm:col-span-2 text-sm font-bold text-slate-900">
              Kelas {studentKelas}
            </div>
          </div>

          {/* Ruang Ujian */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 sm:items-center py-1.5 border-b border-slate-100">
            <label className="text-xs font-semibold text-slate-500">
              Ruang Ujian
            </label>
            <div className="sm:col-span-2 text-sm font-bold text-slate-900">
              {studentRuang}
            </div>
          </div>

          {/* Mata Pelajaran */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 sm:items-center py-1.5 border-b border-slate-100">
            <label className="text-xs font-semibold text-slate-500">
              Mata Pelajaran
            </label>
            <div className="sm:col-span-2">
              {hasActiveSchedule && studentActiveSchedules.length > 1 ? (
                <select
                  value={selectedSchedule?.id || ''}
                  onChange={(e) => {
                    setSelectedScheduleId(e.target.value);
                    setError('');
                  }}
                  className="w-full px-3.5 py-2 text-sm font-bold text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600 focus:bg-white transition-colors"
                >
                  {studentActiveSchedules.map((sch) => {
                    const done = isScheduleCompleted(sch);
                    return (
                      <option key={sch.id} value={sch.id} disabled={done}>
                        {sch.mapel}
                        {done ? ' (Sudah Selesai)' : ''}
                      </option>
                    );
                  })}
                </select>
              ) : (
                <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-900">
                  <span>{activeSubjectLabel}</span>
                  {hasActiveSchedule && selectedSchedule && isScheduleCompleted(selectedSchedule) && (
                    <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[11px] font-bold">
                      Sudah Selesai
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Token Input (Selalu aktif agar siswa dapat langsung mengetikkan token) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 sm:items-center py-1.5">
            <label htmlFor="tokenInput" className="text-xs font-semibold text-slate-600">
              Token
            </label>
            <div className="sm:col-span-2">
              <input
                id="tokenInput"
                type="text"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="characters"
                spellCheck={false}
                value={enteredToken}
                onChange={(e) => {
                  setEnteredToken(e.target.value.toUpperCase());
                  setError('');
                }}
                placeholder="Ketikkan token ujian di sini"
                className="w-full px-3.5 py-2 font-mono text-sm font-bold tracking-widest uppercase border rounded-lg text-slate-900 bg-slate-50 border-slate-300 focus:border-blue-600 focus:bg-white focus:outline-none transition-colors"
              />
            </div>
          </div>

          {isStudentDeactivated && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
              Status peserta Anda saat ini <strong>Non Active</strong> pada menu Kelompok Tes. Silakan hubungi Proktor atau Administrator untuk mengaktifkan status peserta.
            </div>
          )}

          {!hasActiveSchedule && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs font-medium text-amber-800">
              Belum ada jadwal mata pelajaran yang aktif untuk <strong>Kelas {studentKelas}</strong> saat ini. Silakan tunggu hingga Administrator/Proktor mengaktifkan jadwal ujian kelas Anda.
            </div>
          )}

          {allActiveSchedulesCompleted && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-800">
              Seluruh mata pelajaran ujian yang aktif untuk kelas Anda telah selesai dikerjakan. Hubungi Proktor/Administrator jika Anda perlu Reset Login untuk mengulang.
            </div>
          )}

          <div className="pt-4">
            <button
              type="submit"
              disabled={isVerifyingToken || allActiveSchedulesCompleted || isStudentDeactivated}
              className="w-full py-2.5 px-6 rounded-full text-sm font-semibold transition-all bg-[#0066ff] hover:bg-[#0052cc] text-white shadow-[0_6px_16px_rgba(0,102,255,0.28)] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {isVerifyingToken ? 'Memverifikasi Token...' : 'Submit'}
            </button>
          </div>
        </form>
      </div>
    </main>
  );
};

interface TestConfirmationViewProps {
  profile: ParticipantProfile;
  examPackage: ExamPackage;
  onStartExam: () => void;
  onBackToProfile: () => void;
  requireScreenPinningChecklist?: boolean;
  examBrowserUserAgent?: string;
}

export const TestConfirmationView: React.FC<TestConfirmationViewProps> = ({
  profile,
  examPackage,
  onStartExam,
  onBackToProfile,
  requireScreenPinningChecklist = true,
  examBrowserUserAgent,
}) => {
  const nowStr = new Date().toLocaleDateString('id-ID', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });

  const mobileEnv = useMemo(
    () => detectMobileExamEnvironment(examBrowserUserAgent),
    [examBrowserUserAgent]
  );
  const needsMobilePinningConfirmation =
    requireScreenPinningChecklist &&
    mobileEnv.isTouchMobile &&
    !mobileEnv.isExamBrowserApp;
  const [hasConfirmedPinning, setHasConfirmedPinning] = useState(false);
  const [showPinningHelpModal, setShowPinningHelpModal] = useState(false);

  const questionCount = getRealQuestions(examPackage).length;
  const hasQuestions = questionCount > 0;
  const canStartExam =
    hasQuestions && (!needsMobilePinningConfirmation || hasConfirmedPinning);

  return (
    <main className="flex-1 max-w-[1050px] w-full mx-auto px-4 sm:px-8 py-10 flex items-center justify-center">
      <div className="w-full grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
        {/* Right/Main Card: Konfirmasi Tes */}
        <div className="md:col-span-8 bg-white rounded-[14px] px-7 sm:px-10 py-8 shadow-[0_20px_50px_-12px_rgba(15,23,42,0.14)] border border-slate-100">
          <h1 className="text-xl font-bold text-slate-800">Konfirmasi Tes</h1>
          <p className="text-xs text-slate-500 mt-1">
            Periksa rincian mata uji di bawah ini. Tekan tombol Mulai untuk membuka lembar soal.
          </p>

          <div className="mt-6 divide-y divide-slate-100">
            <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <span className="text-xs font-semibold text-slate-500">Nama Peserta</span>
              <span className="text-sm font-bold text-slate-900">
                {profile.fullName}
              </span>
            </div>

            <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <span className="text-xs font-semibold text-slate-500">Nama Tes</span>
              <span className="text-sm font-semibold text-slate-800">
                {examPackage?.title || 'Belum Ada Mata Pelajaran'}
              </span>
            </div>

            <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <span className="text-xs font-semibold text-slate-500">Subtes</span>
              <span className="text-sm font-medium text-slate-700">
                {examPackage?.subtest || 'Wajib Umum'}
              </span>
            </div>

            <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <span className="text-xs font-semibold text-slate-500">Status Tes</span>
              {hasQuestions ? (
                <span className="text-sm font-semibold text-emerald-700">
                  Tes Baru (Siap Dikerjakan)
                </span>
              ) : (
                <span className="text-sm font-semibold text-amber-700">
                  Soal Belum Diunggah
                </span>
              )}
            </div>

            <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <span className="text-xs font-semibold text-slate-500">Waktu Pelaksanaan</span>
              <span className="text-sm text-slate-700">{nowStr}</span>
            </div>

            <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <span className="text-xs font-semibold text-slate-500">
                Alokasi Waktu Tes
              </span>
              <span className="text-sm font-mono font-bold text-slate-800">
                {hasQuestions
                  ? `${examPackage?.durationMinutes || 90} Menit (${questionCount} Butir Soal)`
                  : `${examPackage?.durationMinutes || 90} Menit (Belum ada butir soal)`}
              </span>
            </div>
          </div>

          {!hasQuestions && (
            <div className="mt-5 p-3.5 rounded-lg bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs font-medium text-amber-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
              <span>
                Bank soal untuk mata pelajaran <strong>{examPackage?.title || 'ini'}</strong> belum diunggah oleh Administrator. Anda belum dapat memulai ujian hingga soal tersedia.
              </span>
            </div>
          )}

          {mobileEnv.isTouchMobile && mobileEnv.isExamBrowserApp && (
            <div className="mt-5 p-3 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center gap-2.5 text-xs font-semibold text-emerald-800">
              <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-600" />
              <span>
                Perangkat terdeteksi menggunakan <strong>Aplikasi ExamBrowser</strong> (Kunci Layar Aktif).
              </span>
            </div>
          )}

          {needsMobilePinningConfirmation && (
            <div className="mt-5 p-3.5 rounded-xl bg-blue-50/80 border border-blue-200 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-blue-950">
                  <Lock className="w-4 h-4 text-[#001a6e] shrink-0" />
                  <span>
                    Kunci Layar HP Sebelum Mulai ({mobileEnv.isIOS ? 'Akses Terpandu' : 'Sematkan Aplikasi'})
                  </span>
                </div>
                <button
                  type="button"
                  data-skip-fullscreen="true"
                  onClick={() => setShowPinningHelpModal(true)}
                  className="shrink-0 text-[11px] font-bold text-[#0066ff] hover:underline cursor-pointer"
                >
                  Lihat Cara
                </button>
              </div>
              <p className="text-[11.5px] text-blue-900 leading-relaxed">
                Agar tombol <strong>Home, Kembali, dan Status Bar</strong> terkunci penuh oleh HP selama ujian, aktifkan{' '}
                <strong>
                  {mobileEnv.isIOS
                    ? 'Akses Terpandu (Guided Access)'
                    : 'Sematkan Aplikasi (Screen Pinning)'}
                </strong>{' '}
                serta <strong>Mode Jangan Ganggu</strong> sebelum menekan tombol Mulai.
              </p>
              <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-white border border-blue-200/80 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasConfirmedPinning}
                  onChange={(e) => setHasConfirmedPinning(e.target.checked)}
                  className="mt-0.5 w-4 h-4 text-[#0066ff] rounded border-slate-300 focus:ring-[#0066ff]"
                />
                <span className="text-[11.5px] font-semibold text-slate-800 leading-snug">
                  Saya sudah mengaktifkan{' '}
                  {mobileEnv.isIOS
                    ? 'Akses Terpandu (Guided Access)'
                    : 'Sematkan Aplikasi (Screen Pinning)'}{' '}
                  dan Mode Jangan Ganggu di HP saya.
                </span>
              </label>
            </div>
          )}

          <div className="mt-7 flex flex-col sm:flex-row items-center gap-3">
            <button
              type="button"
              onClick={onBackToProfile}
              className="w-full sm:w-auto px-5 py-2.5 rounded-full border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors cursor-pointer"
            >
              Ubah Data Peserta
            </button>
            <button
              type="button"
              onClick={onStartExam}
              disabled={!canStartExam}
              className="w-full flex-1 py-2.5 px-6 rounded-full bg-[#0066ff] hover:bg-[#0052cc] text-white text-sm font-semibold shadow-[0_6px_16px_rgba(0,102,255,0.28)] flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>Mulai</span>
            </button>
          </div>
        </div>

        {/* Side Instruction Panel */}
        <div className="md:col-span-4 bg-white rounded-[14px] p-6 shadow-sm border border-slate-200/80 space-y-4">
          <div className="flex items-center gap-2.5 text-slate-800 font-bold text-sm">
            <FileText className="w-4 h-4 text-[#0066ff]" />
            <span>Petunjuk Pengerjaan</span>
          </div>
          <ul className="space-y-2.5 text-xs leading-relaxed text-slate-600 list-disc pl-4">
            <li>
              Gunakan tombol <strong>Soal Berikutnya</strong> dan{' '}
              <strong>Soal Sebelumnya</strong> di bagian bawah untuk berpindah nomor soal.
            </li>
            <li>
              Tekan tombol kuning <strong>Ragu-Ragu</strong> apabila Anda belum yakin dengan jawaban yang dipilih.
            </li>
            <li>
              Klik tombol <strong>Daftar Soal</strong> di pojok kanan atas untuk melihat ringkasan seluruh nomor soal.
            </li>
            <li>
              Perhatikan <strong>Sisa Waktu</strong> yang berjalan mundur di bagian kanan atas layar.
            </li>
          </ul>
          <div className="pt-2 border-t border-slate-100 flex items-center gap-2 text-xs text-slate-500">
            <Clock className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span>Jawaban tersimpan secara otomatis setiap kali Anda berpindah soal.</span>
          </div>
        </div>
      </div>

      {showPinningHelpModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/65 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 shadow-2xl border border-slate-200 space-y-3.5 text-slate-800 animate-cbt-slide-up">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-[#001a6e]" />
                <h3 className="text-sm font-bold text-slate-900">
                  {mobileEnv.isIOS
                    ? 'Cara Akses Terpandu (iPhone/iPad)'
                    : 'Cara Sematkan Aplikasi (Android)'}
                </h3>
              </div>
              <button
                type="button"
                data-skip-fullscreen="true"
                onClick={() => setShowPinningHelpModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
                aria-label="Tutup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {mobileEnv.isIOS ? (
              <ol className="list-decimal pl-4 space-y-1.5 text-xs text-slate-600 leading-relaxed">
                <li>
                  Buka <strong>Pengaturan</strong> → <strong>Aksesibilitas</strong> → aktifkan <strong>Akses Terpandu (Guided Access)</strong>.
                </li>
                <li>
                  Kembali ke halaman CBT ini, tekan tombol <strong>Samping / Home 3 kali</strong> → ketuk <strong>Mulai</strong>.
                </li>
                <li>
                  Setelah ujian selesai &amp; Logout, tekan tombol Samping 3 kali lagi untuk melepas kunci.
                </li>
              </ol>
            ) : (
              <ol className="list-decimal pl-4 space-y-1.5 text-xs text-slate-600 leading-relaxed">
                <li>
                  Pastikan <strong>Sematkan Aplikasi</strong> (<em>App Pinning / Screen Pinning</em>) sudah aktif di Pengaturan Keamanan HP.
                </li>
                <li>
                  Tekan tombol <strong>Recent Apps (kotak/garis tiga)</strong> → ketuk <strong>ikon aplikasi di bagian atas</strong> → pilih <strong>Sematkan / Pin</strong>.
                </li>
                <li>
                  Setelah ujian selesai &amp; Logout, tahan tombol <strong>Kembali + Recent Apps</strong> untuk melepas sematan.
                </li>
              </ol>
            )}
            <button
              type="button"
              data-skip-fullscreen="true"
              onClick={() => setShowPinningHelpModal(false)}
              className="w-full py-2 rounded-lg bg-[#0066ff] hover:bg-[#0052cc] text-white text-xs font-semibold cursor-pointer"
            >
              Tutup Panduan
            </button>
          </div>
        </div>
      )}
    </main>
  );
};
