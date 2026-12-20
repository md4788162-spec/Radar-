import { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  EyeOff,
  Gamepad2,
  History,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Star,
  Target,
  XCircle,
} from 'lucide-react';
import type {
  VipDailyPackApiResponse,
  VipHistoryApiResponse,
  VipHistoryCategory,
  VipHistoryStatus,
} from '../types/radarMatch';

interface VipDailyPackSectionProps {
  data: VipDailyPackApiResponse | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  isVip: boolean;
  isAdmin: boolean;
  notifPermission: NotificationPermission | 'unsupported';
  onRequestNotifPermission: () => void;
  onAdminRefresh: () => void;
  onReload: () => void;
  onUnlockVipScroll?: () => void;
  onTriggerSampleNotification?: () => void;
  vipHistoryData?: VipHistoryApiResponse | null;
  vipHistoryLoading?: boolean;
  onRefreshVipHistory?: () => void;
  onExportVipJson?: () => Promise<void> | void;
  viewMode?: 'today' | 'history';
  onViewModeChange?: (mode: 'today' | 'history') => void;
}

type PackSectionFilter = 'all' | 'safe' | 'exact' | 'first_half' | 'top5' | 'fifa';

function formatKickoff(unix: number | null): string {
  if (!unix) return 'À venir';
  try {
    return new Date(unix * 1000).toLocaleTimeString('fr-FR', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'À venir';
  }
}

function isValidFootballDisplayMatch(kickoffUnix: number | null, nowSec: number): boolean {
  if (!kickoffUnix || !Number.isFinite(kickoffUnix)) return false;
  if (kickoffUnix <= nowSec) return false;
  const utcHour = new Date(kickoffUnix * 1000).getUTCHours();
  return utcHour >= 14 && utcHour <= 23;
}

function isValidFifaDisplayMatch(kickoffUnix: number | null, nowSec: number): boolean {
  if (kickoffUnix === null) return true;
  return kickoffUnix > nowSec;
}

function TeamBadge({
  name,
  logo,
  size = 'sm',
}: {
  name: string;
  logo: string | null;
  size?: 'sm' | 'md';
}) {
  const [imgErr, setImgErr] = useState(false);
  const dimCls = size === 'md' ? 'w-10 h-10 text-xs' : 'w-6 h-6 text-[10px]';
  if (logo && !imgErr) {
    return (
      <img
        src={logo}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setImgErr(true)}
        className={`${dimCls} rounded-full object-contain bg-white dark:bg-[#071124] border border-blue-200 dark:border-blue-500/25 shrink-0`}
      />
    );
  }
  return (
    <span
      className={`${dimCls} rounded-full bg-blue-600/15 dark:bg-blue-500/20 text-blue-700 dark:text-sky-300 font-bold inline-flex items-center justify-center shrink-0`}
    >
      {name.slice(0, 2).toUpperCase()}
    </span>
  );
}

export function VipDailyPackSection({
  data,
  loading,
  refreshing,
  error: _error,
  isVip,
  isAdmin,
  onAdminRefresh,
  onReload,
  onUnlockVipScroll,
  vipHistoryData,
  vipHistoryLoading = false,
  onRefreshVipHistory,
  onExportVipJson,
  viewMode,
  onViewModeChange,
}: VipDailyPackSectionProps) {
  const [internalMode, setInternalMode] = useState<'today' | 'history'>('today');
  const activeMode = viewMode ?? internalMode;
  const setActiveMode = (mode: 'today' | 'history') => {
    setInternalMode(mode);
    onViewModeChange?.(mode);
  };

  const [sectionFilter, setSectionFilter] = useState<PackSectionFilter>('all');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'all' | VipHistoryStatus>('all');
  const [historyCatFilter, setHistoryCatFilter] = useState<'all' | VipHistoryCategory>('all');
  const [historyDateFilter, setHistoryDateFilter] = useState<string>('all');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [maskedMatchKeys, setMaskedMatchKeys] = useState<Record<string, boolean>>({});
  const [maskedPredictionKeys, setMaskedPredictionKeys] = useState<Record<string, boolean>>({});
  const [captureCleanMode, setCaptureCleanMode] = useState(false);
  const [exportingJson, setExportingJson] = useState(false);
  const [exportedJson, setExportedJson] = useState(false);

  const handleExportClick = async () => {
    if (!onExportVipJson || exportingJson) return;
    setExportingJson(true);
    try {
      await onExportVipJson();
      setExportedJson(true);
      window.setTimeout(() => setExportedJson(false), 2200);
    } finally {
      setExportingJson(false);
    }
  };

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  const nowSec = Math.floor(nowMs / 1000);
  const rawPack = data?.pack ?? null;

  // Hide any finished/already-started matches and any Football match outside 14h–23h
  const filteredPack = useMemo(() => {
    if (!rawPack) return null;
    const exactScoreMatches = (rawPack.exactScoreMatches ?? []).filter((m) =>
      isValidFootballDisplayMatch(m.kickoffUnix, nowSec)
    );
    const firstHalfExactMatches = (rawPack.firstHalfExactMatches ?? []).filter((m) =>
      isValidFootballDisplayMatch(m.kickoffUnix, nowSec)
    );
    const topFiveMatches = (rawPack.topFiveMatches ?? []).filter((m) =>
      isValidFootballDisplayMatch(m.kickoffUnix, nowSec)
    );
    const safePick =
      rawPack.safePick && isValidFootballDisplayMatch(rawPack.safePick.kickoffUnix, nowSec)
        ? rawPack.safePick
        : null;
    const fifaUpcomingMatches = (rawPack.fifaUpcomingMatches ?? []).filter((m) =>
      isValidFifaDisplayMatch(m.kickoffUnix, nowSec)
    );
    return {
      ...rawPack,
      exactScoreMatches,
      firstHalfExactMatches,
      topFiveMatches,
      safePick,
      fifaUpcomingMatches,
    };
  }, [rawPack, nowSec]);

  const preview = data?.preview ?? null;

  const filteredLockedMatches = useMemo(() => {
    const rawLocked = data?.lockedMatches ?? [];
    return rawLocked.filter((m) =>
      m.category === 'fifa'
        ? isValidFifaDisplayMatch(m.kickoffUnix, nowSec)
        : isValidFootballDisplayMatch(m.kickoffUnix, nowSec)
    );
  }, [data?.lockedMatches, nowSec]);

  const showSafe = sectionFilter === 'all' || sectionFilter === 'safe';
  const showExact = sectionFilter === 'all' || sectionFilter === 'exact';
  const showFirstHalf = sectionFilter === 'all' || sectionFilter === 'first_half';
  const showTop5 = sectionFilter === 'all' || sectionFilter === 'top5';
  const showFifa = sectionFilter === 'all' || sectionFilter === 'fifa';

  const hasVisibleMatches = Boolean(
    filteredPack &&
      (filteredPack.safePick ||
        filteredPack.exactScoreMatches.length > 0 ||
        filteredPack.firstHalfExactMatches.length > 0 ||
        filteredPack.topFiveMatches.length > 0 ||
        filteredPack.fifaUpcomingMatches.length > 0)
  );

  const visibleCardKeys = useMemo(() => {
    if (!filteredPack) return [] as string[];
    const keys: string[] = [];
    if (showSafe && filteredPack.safePick) {
      keys.push(`safe_${filteredPack.safePick.matchId}`);
    }
    if (showExact) {
      for (const m of filteredPack.exactScoreMatches) keys.push(`exact_${m.matchId}`);
    }
    if (showFirstHalf) {
      for (const m of filteredPack.firstHalfExactMatches) keys.push(`ht_${m.matchId}`);
    }
    if (showTop5) {
      for (const m of filteredPack.topFiveMatches) keys.push(`top5_${m.matchId}`);
    }
    if (showFifa) {
      for (const m of filteredPack.fifaUpcomingMatches) keys.push(`fifa_${m.matchId}`);
    }
    return keys;
  }, [filteredPack, showSafe, showExact, showFirstHalf, showTop5, showFifa]);

  const hasAnyMask =
    Object.values(maskedMatchKeys).some(Boolean) ||
    Object.values(maskedPredictionKeys).some(Boolean);

  const toggleMatchMask = (key: string) => {
    setMaskedMatchKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const togglePredictionMask = (key: string) => {
    setMaskedPredictionKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleMaskAlternate = () => {
    const nextMatch: Record<string, boolean> = {};
    visibleCardKeys.forEach((key, idx) => {
      if (idx % 2 === 1) nextMatch[key] = true;
    });
    setMaskedPredictionKeys({});
    setMaskedMatchKeys(nextMatch);
  };

  const handleMaskAllPredictions = () => {
    const nextPred: Record<string, boolean> = {};
    visibleCardKeys.forEach((key) => {
      nextPred[key] = true;
    });
    setMaskedMatchKeys({});
    setMaskedPredictionKeys(nextPred);
  };

  const handleMaskAllMatches = () => {
    const nextMatch: Record<string, boolean> = {};
    visibleCardKeys.forEach((key) => {
      nextMatch[key] = true;
    });
    setMaskedPredictionKeys({});
    setMaskedMatchKeys(nextMatch);
  };

  const handleShowAll = () => {
    setMaskedMatchKeys({});
    setMaskedPredictionKeys({});
  };

  const filteredHistoryItems = useMemo(() => {
    const items = vipHistoryData?.items ?? [];
    return items.filter((item) => {
      if (item.status === 'pending') return false;
      if (historyStatusFilter !== 'all' && item.status !== historyStatusFilter) return false;
      if (historyCatFilter !== 'all' && item.category !== historyCatFilter) return false;
      if (historyDateFilter !== 'all' && item.dateKey !== historyDateFilter) return false;
      return true;
    });
  }, [vipHistoryData, historyStatusFilter, historyCatFilter, historyDateFilter]);

  const handleMaskAlternateHistory = () => {
    const nextMatch: Record<string, boolean> = {};
    filteredHistoryItems.forEach((item, idx) => {
      if (idx % 2 === 1) nextMatch[`hist_${item.id}`] = true;
    });
    setMaskedMatchKeys((prev) => ({ ...prev, ...nextMatch }));
  };

  const handleMaskAllHistory = () => {
    const nextMatch: Record<string, boolean> = {};
    filteredHistoryItems.forEach((item) => {
      nextMatch[`hist_${item.id}`] = true;
    });
    setMaskedMatchKeys((prev) => ({ ...prev, ...nextMatch }));
  };

  const hasAnyHistoryMask = filteredHistoryItems.some(
    (item) => maskedMatchKeys[`hist_${item.id}`]
  );

  const formatHistoryDateLabel = (dateKey: string) => {
    try {
      const [y, m, d] = dateKey.split('-').map(Number);
      if (!y || !m || !d) return dateKey;
      return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('fr-FR', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      });
    } catch {
      return dateKey;
    }
  };

  return (
    <section className="bg-white dark:bg-[#0B172E] border border-blue-200 dark:border-blue-500/30 rounded-2xl p-5 sm:p-6 space-y-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Star className="w-5 h-5 text-blue-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
          <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Top
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeMode === 'history' && onExportVipJson && (
            <button
              type="button"
              onClick={() => void handleExportClick()}
              disabled={exportingJson}
              className="min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-xl bg-[#F4F8FF] dark:bg-[#0F203D] border border-blue-200 dark:border-blue-500/30 text-blue-700 dark:text-sky-300 hover:border-blue-500/60 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              {exportedJson ? (
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              ) : (
                <Download className={`w-3.5 h-3.5 ${exportingJson ? 'animate-pulse' : ''}`} aria-hidden="true" />
              )}
              <span>
                {exportingJson ? 'Export…' : exportedJson ? 'JSON exporté' : 'Exporter JSON'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              if (activeMode === 'history') {
                onRefreshVipHistory?.();
              } else if (isAdmin) {
                onAdminRefresh();
              } else {
                onReload();
              }
            }}
            disabled={activeMode === 'history' ? vipHistoryLoading : refreshing || loading}
            className="min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl bg-blue-600 hover:bg-blue-500 dark:bg-blue-500 dark:hover:bg-blue-400 text-white transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${
                (activeMode === 'history' ? vipHistoryLoading : refreshing || loading)
                  ? 'animate-spin'
                  : ''
              }`}
              aria-hidden="true"
            />
            <span>
              {(activeMode === 'history' ? vipHistoryLoading : refreshing || loading)
                ? 'Actualisation…'
                : 'Actualiser'}
            </span>
          </button>
        </div>
      </div>

      {/* Primary VIP GOLD Mode Switcher: Sélections du jour / VIP Historique */}
      <div className="flex items-center gap-2 p-1 rounded-xl bg-[#F4F8FF] dark:bg-[#071124] border border-blue-100 dark:border-blue-500/20 w-full sm:w-fit">
        <button
          type="button"
          onClick={() => setActiveMode('today')}
          className={`flex-1 sm:flex-initial min-h-[40px] px-4 py-2 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
            activeMode === 'today'
              ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-sky-300'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Sélections du jour</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveMode('history');
            if (!vipHistoryData && onRefreshVipHistory) {
              onRefreshVipHistory();
            }
          }}
          className={`flex-1 sm:flex-initial min-h-[40px] px-4 py-2 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
            activeMode === 'history'
              ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-sky-300'
          }`}
        >
          <History className="w-3.5 h-3.5" aria-hidden="true" />
          <span>
            Historique VIP &amp; Gratuit
            {vipHistoryData && vipHistoryData.stats.total > 0
              ? ` (${vipHistoryData.stats.total})`
              : ''}
          </span>
        </button>
      </div>

      {/* VIP HISTORIQUE VIEW */}
      {activeMode === 'history' && (
        <div className="space-y-5">
          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-blue-100 dark:border-blue-500/20 bg-[#F4F8FF] dark:bg-[#071124] p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Total Top
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                {vipHistoryData?.stats.total ?? 0}
              </div>
            </div>
            <div className="rounded-xl border border-blue-100 dark:border-blue-500/20 bg-[#F4F8FF] dark:bg-[#071124] p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Gagnés
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                {vipHistoryData?.stats.won ?? 0}
              </div>
            </div>
            <div className="rounded-xl border border-blue-100 dark:border-blue-500/20 bg-[#F4F8FF] dark:bg-[#071124] p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Perdus
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-red-600 dark:text-red-400">
                {vipHistoryData?.stats.lost ?? 0}
              </div>
            </div>
            <div className="rounded-xl border border-blue-100 dark:border-blue-500/20 bg-[#F4F8FF] dark:bg-[#071124] p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Taux de réussite
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-blue-600 dark:text-sky-400">
                {vipHistoryData?.stats.settled
                  ? `${vipHistoryData.stats.winRate}%`
                  : '—'}
              </div>
            </div>
          </div>

          {/* Filters & Masking Controls */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'all', label: 'Tous' },
                  { id: 'won', label: 'Gagnés' },
                  { id: 'lost', label: 'Perdus' },
                ] as const
              ).map((tab) => {
                const active = historyStatusFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setHistoryStatusFilter(tab.id)}
                    className={`min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-blue-600 dark:bg-blue-500 text-white'
                        : 'bg-[#EFF5FF] dark:bg-[#071124] border border-blue-200 dark:border-blue-500/20 text-slate-700 dark:text-slate-300 hover:border-blue-500/50'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}

              {vipHistoryData && vipHistoryData.dates.length > 1 && (
                <select
                  aria-label="Filtrer par date"
                  value={historyDateFilter}
                  onChange={(e) => setHistoryDateFilter(e.target.value)}
                  className="min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#EFF5FF] dark:bg-[#071124] border border-blue-200 dark:border-blue-500/25 text-slate-700 dark:text-slate-200 sm:ml-auto"
                >
                  <option value="all">Toutes les dates</option>
                  {vipHistoryData.dates.map((dk) => (
                    <option key={dk} value={dk}>
                      {formatHistoryDateLabel(dk)}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {(
                [
                  { id: 'all', label: 'Toutes rubriques' },
                  { id: 'safe', label: 'Safe ⭐️' },
                  { id: 'exact', label: 'Scores Exacts' },
                  { id: 'first_half', label: '1ère MT' },
                  { id: 'top5', label: 'Top 5' },
                  { id: 'fifa', label: 'FIFA' },
                  { id: 'free', label: 'Gratuit' },
                ] as const
              ).map((cat) => {
                const active = historyCatFilter === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setHistoryCatFilter(cat.id)}
                    className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-slate-900 dark:bg-sky-500/20 text-white dark:text-sky-300 border border-slate-900 dark:border-sky-400/50'
                        : 'bg-white dark:bg-[#071124] border border-blue-100 dark:border-blue-500/20 text-slate-600 dark:text-slate-300 hover:border-blue-400/50'
                    }`}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>

            {filteredHistoryItems.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#F4F8FF] dark:bg-[#071124] border border-blue-100 dark:border-blue-500/20 p-2.5">
                <button
                  type="button"
                  onClick={handleMaskAlternateHistory}
                  className="min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-[#0B172E] border border-blue-200 dark:border-blue-500/25 text-slate-700 dark:text-slate-200 hover:border-blue-500/60 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <EyeOff className="w-3.5 h-3.5 text-blue-600 dark:text-sky-400" aria-hidden="true" />
                  <span>1 visible / 1 masqué</span>
                </button>
                <button
                  type="button"
                  onClick={handleMaskAllHistory}
                  className="min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-[#0B172E] border border-blue-200 dark:border-blue-500/25 text-slate-700 dark:text-slate-200 hover:border-blue-500/60 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <EyeOff className="w-3.5 h-3.5 text-blue-600 dark:text-sky-400" aria-hidden="true" />
                  <span>Masquer tout</span>
                </button>
                {hasAnyHistoryMask && (
                  <button
                    type="button"
                    onClick={handleShowAll}
                    className="min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 dark:bg-blue-500 text-white hover:bg-blue-500 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Tout afficher</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCaptureCleanMode((prev) => !prev)}
                  className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg border inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors sm:ml-auto ${
                    captureCleanMode
                      ? 'bg-blue-600 dark:bg-blue-500 border-blue-600 text-white'
                      : 'bg-white dark:bg-[#0B172E] border-blue-200 dark:border-blue-500/25 text-slate-700 dark:text-slate-200 hover:border-blue-500/60'
                  }`}
                >
                  <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{captureCleanMode ? 'Mode capture actif' : 'Modèle capture'}</span>
                </button>
              </div>
            )}
          </div>

          {/* History Loading State */}
          {vipHistoryLoading && !vipHistoryData && (
            <div className="py-10 text-center space-y-2">
              <RefreshCw
                className="w-6 h-6 text-blue-600 dark:text-sky-400 animate-spin mx-auto"
                aria-hidden="true"
              />
              <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Vérification des résultats Top…
              </p>
            </div>
          )}

          {/* History Empty State */}
          {!vipHistoryLoading && filteredHistoryItems.length === 0 && (
            <div className="rounded-2xl border border-blue-100 dark:border-blue-500/20 bg-[#F4F8FF] dark:bg-[#071124] p-6 text-center space-y-2">
              <History className="w-6 h-6 text-blue-600 dark:text-sky-400 mx-auto" aria-hidden="true" />
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Aucun pronostic dans ce filtre
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Seuls les matchs terminés (Gagnés ou Perdus) sont ajoutés ici automatiquement dès la fin du match.
              </p>
            </div>
          )}

          {/* History Match Cards */}
          {filteredHistoryItems.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredHistoryItems.map((item) => {
                const histKey = `hist_${item.id}`;
                const isMasked = Boolean(maskedMatchKeys[histKey]);

                const statusMeta =
                  item.status === 'won'
                    ? {
                        label: 'Gagné',
                        icon: CheckCircle2,
                        cls: 'text-emerald-700 dark:text-emerald-400',
                      }
                    : item.status === 'lost'
                      ? {
                          label: 'Perdu',
                          icon: XCircle,
                          cls: 'text-red-600 dark:text-red-400',
                        }
                      : item.status === 'cancelled'
                        ? {
                            label: 'Annulé',
                            icon: Ban,
                            cls: 'text-slate-500 dark:text-slate-400',
                          }
                        : {
                            label: 'En attente',
                            icon: Clock,
                            cls: 'text-blue-600 dark:text-sky-400',
                          };
                const StatusIcon = statusMeta.icon;

                return (
                  <div
                    key={item.id}
                    className="relative rounded-2xl border border-blue-100 dark:border-blue-500/20 bg-[#F4F8FF] dark:bg-[#071124] p-4 space-y-3 overflow-hidden"
                  >
                    <div className={isMasked ? 'blur-[8px] select-none pointer-events-none opacity-60 space-y-3' : 'space-y-3'}>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="truncate">
                          {item.categoryLabel} · {formatHistoryDateLabel(item.dateKey)} · {item.league} · {formatKickoff(item.kickoffUnix)}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className={`inline-flex items-center gap-1 font-semibold ${statusMeta.cls}`}>
                            <StatusIcon className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{statusMeta.label}</span>
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                          <TeamBadge name={item.homeTeam} logo={item.homeLogo} />
                          <span className="truncate">{item.homeTeam}</span>
                        </div>
                        <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                          <TeamBadge name={item.awayTeam} logo={item.awayLogo} />
                          <span className="truncate">{item.awayTeam}</span>
                        </div>
                      </div>

                      {!isVip && item.status === 'pending' && item.category !== 'free' ? (
                        <button
                          type="button"
                          onClick={() => onUnlockVipScroll?.()}
                          className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#0B172E] border border-blue-200 dark:border-blue-500/30 hover:border-blue-500/60 transition-colors"
                        >
                          <span
                            aria-hidden="true"
                            className="h-3.5 w-24 rounded-full bg-slate-400/55 dark:bg-sky-300/35 blur-[5px] select-none pointer-events-none shrink-0"
                          />
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-sky-400">
                            <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>Prono réservé aux membres VIP</span>
                          </span>
                        </button>
                      ) : (
                        <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white dark:bg-[#0B172E] border border-blue-200 dark:border-blue-500/30">
                          <div className="min-w-0 space-y-0.5">
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {item.marketCategory}
                            </div>
                            <div className="text-xs sm:text-sm font-bold text-blue-700 dark:text-sky-400 truncate">
                              {item.selection}
                            </div>
                          </div>

                          <div className="flex items-center gap-3 pl-3 border-l border-blue-100 dark:border-white/10 shrink-0 text-right">
                            {item.finalScore && (
                              <div>
                                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                  {item.halfTimeScore ? `MT ${item.halfTimeScore}` : 'Score'}
                                </div>
                                <div className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                                  {item.finalScore}
                                </div>
                              </div>
                            )}
                            <div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400">Cote</div>
                              <div className="font-mono text-sm font-bold tabular-nums text-blue-700 dark:text-sky-300">
                                {item.odds.toFixed(2)}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {isMasked && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-white/55 dark:bg-[#0B172E]/55 p-4">
                        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold shadow-sm">
                          <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Match masqué</span>
                        </span>
                        {!captureCleanMode && (
                          <button
                            type="button"
                            onClick={() => toggleMatchMask(histKey)}
                            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-white dark:bg-[#0F203D] border border-blue-200 dark:border-blue-500/35 text-xs font-semibold text-blue-700 dark:text-sky-300"
                          >
                            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Afficher</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TODAY SELECTIONS VIEW */}
      {activeMode === 'today' && (
        <>
          {/* Loading State */}
          {loading && !filteredPack && !preview && (
            <div className="py-10 text-center space-y-2">
              <RefreshCw
                className="w-6 h-6 text-blue-600 dark:text-sky-400 animate-spin mx-auto"
                aria-hidden="true"
              />
              <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Chargement des sélections Top…
              </p>
            </div>
          )}

      {/* Locked State for Non-VIP Users — Real Match Cards + Blurred VIP Lock Bar */}
      {!isVip && data?.isLocked && (
        <div className="space-y-4">
          {filteredLockedMatches.length === 0 ? (
            <div className="rounded-2xl border border-blue-100 dark:border-blue-500/20 bg-[#F4F8FF] dark:bg-[#071124] p-6 text-center space-y-3">
              <Star className="w-6 h-6 text-blue-600 dark:text-sky-400 mx-auto" aria-hidden="true" />
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Sélections Top en cours de préparation
              </div>
              <button
                type="button"
                onClick={onReload}
                disabled={loading}
                className="min-h-[40px] px-4 py-2 text-xs font-bold rounded-xl bg-blue-600 hover:bg-blue-500 text-white transition-colors inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Actualiser</span>
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {(
                  [
                    { id: 'all' as const, label: 'Tout voir' },
                    ...(filteredLockedMatches.some((m) => m.category === 'safe')
                      ? [{ id: 'safe' as const, label: 'Safe ⭐️ (1)' }]
                      : []),
                    ...(filteredLockedMatches.some((m) => m.category === 'exact')
                      ? [
                          {
                            id: 'exact' as const,
                            label: `Scores Exacts (${filteredLockedMatches.filter((m) => m.category === 'exact').length})`,
                          },
                        ]
                      : []),
                    ...(filteredLockedMatches.some((m) => m.category === 'first_half')
                      ? [
                          {
                            id: 'first_half' as const,
                            label: `1ère MT 0-0 (${filteredLockedMatches.filter((m) => m.category === 'first_half').length})`,
                          },
                        ]
                      : []),
                    ...(filteredLockedMatches.some((m) => m.category === 'top5')
                      ? [
                          {
                            id: 'top5' as const,
                            label: `Top ${filteredLockedMatches.filter((m) => m.category === 'top5').length}`,
                          },
                        ]
                      : []),
                    ...(filteredLockedMatches.some((m) => m.category === 'fifa')
                      ? [
                          {
                            id: 'fifa' as const,
                            label: `FIFA à venir (${filteredLockedMatches.filter((m) => m.category === 'fifa').length})`,
                          },
                        ]
                      : []),
                  ] as Array<{ id: PackSectionFilter; label: string }>
                ).map((tab) => {
                  const active = sectionFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setSectionFilter(tab.id)}
                      className={`min-h-[40px] px-3.5 py-1.5 text-xs font-semibold rounded-xl whitespace-nowrap shrink-0 transition-colors ${
                        active
                          ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                          : 'bg-[#EFF5FF] dark:bg-[#071124] border border-blue-200 dark:border-blue-500/20 text-slate-700 dark:text-slate-300 hover:border-blue-500/50'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredLockedMatches
                  .filter((m) => sectionFilter === 'all' || m.category === sectionFilter)
                  .map((m) => (
                    <div
                      key={m.key}
                      className="rounded-2xl border border-blue-100 dark:border-blue-500/20 bg-[#F4F8FF] dark:bg-[#071124] p-4 space-y-3.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="truncate">{m.league}</span>
                        <span className="font-semibold text-blue-700 dark:text-sky-400 shrink-0">
                          {m.categoryLabel}
                        </span>
                      </div>

                      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-center">
                        <div className="flex flex-col items-center gap-1.5 min-w-0">
                          <TeamBadge name={m.homeTeam} logo={m.homeLogo} size="md" />
                          <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 truncate max-w-full">
                            {m.homeTeam}
                          </span>
                        </div>

                        <div className="flex flex-col items-center justify-center px-2 shrink-0">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            VS
                          </span>
                          <span className="font-mono text-sm sm:text-base font-bold tabular-nums text-blue-600 dark:text-sky-400">
                            {formatKickoff(m.kickoffUnix)}
                          </span>
                        </div>

                        <div className="flex flex-col items-center gap-1.5 min-w-0">
                          <TeamBadge name={m.awayTeam} logo={m.awayLogo} size="md" />
                          <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 truncate max-w-full">
                            {m.awayTeam}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => onUnlockVipScroll?.()}
                        className="w-full min-h-[44px] flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#0B172E] border border-blue-200 dark:border-blue-500/30 hover:border-blue-500/60 transition-colors cursor-pointer"
                      >
                        <span
                          aria-hidden="true"
                          className="h-3.5 w-24 sm:w-28 rounded-full bg-slate-400/55 dark:bg-sky-300/35 blur-[5px] select-none pointer-events-none shrink-0"
                        />
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-sky-400">
                          <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Prono réservé aux membres VIP</span>
                        </span>
                      </button>
                    </div>
                  ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* Clean refresh prompt when pack is empty without negative unavailable text */}
      {isVip && !loading && (!filteredPack || !hasVisibleMatches) && (
        <div className="rounded-2xl border border-blue-100 dark:border-blue-500/20 bg-[#F4F8FF] dark:bg-[#071124] p-6 text-center space-y-3">
          <Star className="w-6 h-6 text-blue-600 dark:text-sky-400 mx-auto" aria-hidden="true" />
          <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Sélections Top (14h–23h &amp; FIFA à venir)
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Cliquez sur Actualiser pour charger les nouvelles sélections du jour.
          </p>
          <button
            type="button"
            onClick={isAdmin ? onAdminRefresh : onReload}
            disabled={refreshing || loading}
            className="min-h-[40px] px-4 py-2 text-xs font-bold rounded-xl bg-blue-600 hover:bg-blue-500 text-white transition-colors inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${refreshing || loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{refreshing || loading ? 'Analyse IA…' : 'Actualiser'}</span>
          </button>
        </div>
      )}

      {/* Unlocked VIP Pack Content */}
      {isVip && filteredPack && hasVisibleMatches && (
        <div className="space-y-6">
              {/* Mask & Screenshot Mode Controls */}
              <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#F4F8FF] dark:bg-[#071124] border border-blue-100 dark:border-blue-500/20 p-2.5">
                <button
                  type="button"
                  onClick={handleMaskAlternate}
                  className="min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-[#0B172E] border border-blue-200 dark:border-blue-500/25 text-slate-700 dark:text-slate-200 hover:border-blue-500/60 inline-flex items-center gap-1.5 transition-colors"
                >
                  <EyeOff className="w-3.5 h-3.5 text-blue-600 dark:text-sky-400" aria-hidden="true" />
                  <span>1 visible / 1 masqué</span>
                </button>
                <button
                  type="button"
                  onClick={handleMaskAllPredictions}
                  className="min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-[#0B172E] border border-blue-200 dark:border-blue-500/25 text-slate-700 dark:text-slate-200 hover:border-blue-500/60 inline-flex items-center gap-1.5 transition-colors"
                >
                  <Lock className="w-3.5 h-3.5 text-blue-600 dark:text-sky-400" aria-hidden="true" />
                  <span>Masquer prédictions</span>
                </button>
                <button
                  type="button"
                  onClick={handleMaskAllMatches}
                  className="min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-[#0B172E] border border-blue-200 dark:border-blue-500/25 text-slate-700 dark:text-slate-200 hover:border-blue-500/60 inline-flex items-center gap-1.5 transition-colors"
                >
                  <EyeOff className="w-3.5 h-3.5 text-blue-600 dark:text-sky-400" aria-hidden="true" />
                  <span>Masquer tout</span>
                </button>
                {hasAnyMask && (
                  <button
                    type="button"
                    onClick={handleShowAll}
                    className="min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 dark:bg-blue-500 text-white hover:bg-blue-500 dark:hover:bg-blue-400 inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Tout afficher</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCaptureCleanMode((prev) => !prev)}
                  className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg border inline-flex items-center gap-1.5 transition-colors sm:ml-auto ${
                    captureCleanMode
                      ? 'bg-blue-600 dark:bg-blue-500 border-blue-600 text-white'
                      : 'bg-white dark:bg-[#0B172E] border-blue-200 dark:border-blue-500/25 text-slate-700 dark:text-slate-200 hover:border-blue-500/60'
                  }`}
                >
                  <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{captureCleanMode ? 'Mode capture actif' : 'Modèle capture'}</span>
                </button>
              </div>

              {/* Interactive Section Switcher */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {(
                  [
                    { id: 'all', label: 'Tout voir' },
                    ...(filteredPack.safePick
                      ? [{ id: 'safe' as const, label: 'Safe ⭐️ (1)' }]
                      : []),
                    ...(filteredPack.exactScoreMatches.length > 0
                      ? [
                          {
                            id: 'exact' as const,
                            label: `Scores Exacts (${filteredPack.exactScoreMatches.length})`,
                          },
                        ]
                      : []),
                    ...(filteredPack.firstHalfExactMatches.length > 0
                      ? [
                          {
                            id: 'first_half' as const,
                            label: `1ère MT 0-0 (${filteredPack.firstHalfExactMatches.length})`,
                          },
                        ]
                      : []),
                    ...(filteredPack.topFiveMatches.length > 0
                      ? [
                          {
                            id: 'top5' as const,
                            label: `Top ${filteredPack.topFiveMatches.length} (1 Option)`,
                          },
                        ]
                      : []),
                    ...(filteredPack.fifaUpcomingMatches.length > 0
                      ? [
                          {
                            id: 'fifa' as const,
                            label: `FIFA à venir (${filteredPack.fifaUpcomingMatches.length})`,
                          },
                        ]
                      : []),
                  ] as Array<{ id: PackSectionFilter; label: string }>
                ).map((tab) => {
                  const active = sectionFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setSectionFilter(tab.id)}
                      className={`min-h-[40px] px-3.5 py-1.5 text-xs font-semibold rounded-xl whitespace-nowrap shrink-0 transition-colors ${
                        active
                          ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                          : 'bg-[#EFF5FF] dark:bg-[#071124] border border-blue-200 dark:border-blue-500/20 text-slate-700 dark:text-slate-300 hover:border-blue-500/50'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* SAFE ⭐️ — 1 Match Ultra-Réfléchi (Cote Min >= 1.50) */}
              {showSafe && filteredPack.safePick && (() => {
                const safe = filteredPack.safePick;
                const cardKey = `safe_${safe.matchId}`;
                const isMatchMasked = Boolean(maskedMatchKeys[cardKey]);
                const isPredMasked = Boolean(maskedPredictionKeys[cardKey]);
                return (
                  <div className="relative rounded-2xl border border-blue-300 dark:border-blue-500/40 bg-gradient-to-br from-[#EFF5FF] to-white dark:from-[#0F203D] dark:to-[#071124] p-5 space-y-3 overflow-hidden">
                    <div className={isMatchMasked ? 'blur-[8px] select-none pointer-events-none opacity-60 space-y-3' : 'space-y-3'}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-mono font-bold text-blue-700 dark:text-sky-300">
                          <Star
                            className="w-4 h-4 fill-blue-600 text-blue-600 dark:fill-sky-400 dark:text-sky-400 shrink-0"
                            aria-hidden="true"
                          />
                          <span>SAFE ⭐️ DU JOUR · COTE MINIMUM 1.50</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="text-xs font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                            Confiance {safe.confidence}%
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                        <div className="space-y-2 min-w-0">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {safe.league} · {formatKickoff(safe.kickoffUnix)}
                          </div>
                          <div className="flex flex-wrap items-center gap-2.5 text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                            <span className="inline-flex items-center gap-1.5">
                              <TeamBadge name={safe.homeTeam} logo={safe.homeLogo} />
                              <span>{safe.homeTeam}</span>
                            </span>
                            <span className="text-slate-400 font-normal">vs</span>
                            <span className="inline-flex items-center gap-1.5">
                              <TeamBadge name={safe.awayTeam} logo={safe.awayLogo} />
                              <span>{safe.awayTeam}</span>
                            </span>
                          </div>
                        </div>

                        <div className="relative flex items-center gap-4 bg-white dark:bg-[#0B172E] border border-blue-200 dark:border-blue-500/35 rounded-xl px-4 py-3 shrink-0 overflow-hidden">
                          <div className={`flex items-center gap-4 ${isPredMasked ? 'blur-[7px] select-none pointer-events-none opacity-65' : ''}`}>
                            <div className="space-y-0.5">
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {safe.marketCategory}
                              </div>
                              <div className="text-sm font-bold text-blue-700 dark:text-sky-400">
                                {safe.selection}
                              </div>
                            </div>
                            <div className="text-right pl-3 border-l border-blue-100 dark:border-white/10">
                              <div className="text-[10px] text-slate-500 dark:text-slate-400">Cote</div>
                              <div className="font-mono text-lg font-bold tabular-nums text-blue-700 dark:text-sky-300">
                                {safe.odds.toFixed(2)}
                              </div>
                            </div>
                          </div>

                          {isPredMasked && (
                            <div className="absolute inset-0 flex items-center justify-center gap-2 bg-white/60 dark:bg-[#0B172E]/60 px-2">
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[11px] font-bold shadow-xs">
                                <Lock className="w-3 h-3" aria-hidden="true" />
                                <span>Masqué</span>
                              </span>
                              {!captureCleanMode && (
                                <button
                                  type="button"
                                  onClick={() => togglePredictionMask(cardKey)}
                                  className="px-2 py-1 rounded-lg bg-white dark:bg-[#0F203D] border border-blue-200 dark:border-blue-500/35 text-[11px] font-semibold text-blue-700 dark:text-sky-300"
                                >
                                  Afficher
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {isMatchMasked && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-white/55 dark:bg-[#0B172E]/55 p-4">
                        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold shadow-sm">
                          <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Match masqué · Top</span>
                        </span>
                        {!captureCleanMode && (
                          <button
                            type="button"
                            onClick={() => toggleMatchMask(cardKey)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-[#0F203D] border border-blue-200 dark:border-blue-500/35 text-xs font-semibold text-blue-700 dark:text-sky-300 shadow-xs"
                          >
                            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Afficher le match</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* 01. 3 Matchs Football — Score Exact (2 Scores par match) */}
              {showExact && filteredPack.exactScoreMatches.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Target
                        className="w-4 h-4 text-blue-600 dark:text-sky-400"
                        aria-hidden="true"
                      />
                      <span>01. 3 Matchs Football · Score Exact (14h–23h)</span>
                    </h3>
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      2 scores / match
                    </span>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    {filteredPack.exactScoreMatches.map((m) => {
                      const cardKey = `exact_${m.matchId}`;
                      const isMatchMasked = Boolean(maskedMatchKeys[cardKey]);
                      const isPredMasked = Boolean(maskedPredictionKeys[cardKey]);
                      return (
                        <div
                          key={cardKey}
                          className="relative rounded-2xl border border-blue-100 dark:border-blue-500/20 bg-[#F4F8FF] dark:bg-[#071124] p-4 flex flex-col justify-between space-y-3 overflow-hidden"
                        >
                          <div className={isMatchMasked ? 'blur-[8px] select-none pointer-events-none opacity-60 space-y-3' : 'space-y-3'}>
                            <div className="space-y-2">
                              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                <span className="truncate">
                                  {m.league} · {formatKickoff(m.kickoffUnix)}
                                </span>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <span className="font-mono font-semibold tabular-nums text-blue-700 dark:text-sky-400">
                                    {m.overallConfidence}%
                                  </span>
                                </div>
                              </div>

                              <div className="space-y-1.5 pt-0.5">
                                <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                                  <TeamBadge name={m.homeTeam} logo={m.homeLogo} />
                                  <span className="truncate">{m.homeTeam}</span>
                                </div>
                                <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                                  <TeamBadge name={m.awayTeam} logo={m.awayLogo} />
                                  <span className="truncate">{m.awayTeam}</span>
                                </div>
                              </div>
                            </div>

                            <div className="relative rounded-xl overflow-hidden">
                              <div className={`grid grid-cols-2 gap-2.5 ${isPredMasked ? 'blur-[7px] select-none pointer-events-none opacity-65' : ''}`}>
                                <div className="p-2.5 rounded-xl bg-white dark:bg-[#0B172E] border border-blue-200 dark:border-blue-500/35">
                                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                    Score Exact 1
                                  </div>
                                  <div className="font-mono text-lg font-bold tabular-nums text-blue-700 dark:text-sky-400">
                                    {m.primaryScore}
                                  </div>
                                  <div className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                                    Cote {m.primaryOdds.toFixed(2)} · {m.primaryConfidence}%
                                  </div>
                                </div>
                                <div className="p-2.5 rounded-xl bg-white dark:bg-[#0B172E] border border-sky-200 dark:border-sky-500/35">
                                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                    Score Exact 2
                                  </div>
                                  <div className="font-mono text-lg font-bold tabular-nums text-sky-700 dark:text-blue-300">
                                    {m.secondaryScore}
                                  </div>
                                  <div className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                                    Cote {m.secondaryOdds.toFixed(2)} · {m.secondaryConfidence}%
                                  </div>
                                </div>
                              </div>

                              {isPredMasked && (
                                <div className="absolute inset-0 flex items-center justify-center gap-2 bg-white/55 dark:bg-[#0B172E]/55">
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[11px] font-bold">
                                    <Lock className="w-3 h-3" aria-hidden="true" />
                                    <span>Masqué</span>
                                  </span>
                                  {!captureCleanMode && (
                                    <button
                                      type="button"
                                      onClick={() => togglePredictionMask(cardKey)}
                                      className="px-2 py-1 rounded-lg bg-white dark:bg-[#0F203D] border border-blue-200 dark:border-blue-500/35 text-[11px] font-semibold text-blue-700 dark:text-sky-300"
                                    >
                                      Afficher
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>

                          {isMatchMasked && (
                            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-white/55 dark:bg-[#0B172E]/55 p-4">
                              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold shadow-sm">
                                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Match masqué</span>
                              </span>
                              {!captureCleanMode && (
                                <button
                                  type="button"
                                  onClick={() => toggleMatchMask(cardKey)}
                                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-white dark:bg-[#0F203D] border border-blue-200 dark:border-blue-500/35 text-xs font-semibold text-blue-700 dark:text-sky-300"
                                >
                                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Afficher</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 02. 2 Matchs — 1ère Mi-temps Score Exact */}
              {showFirstHalf && filteredPack.firstHalfExactMatches.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Clock
                        className="w-4 h-4 text-blue-600 dark:text-sky-400"
                        aria-hidden="true"
                      />
                      <span>02. 2 Matchs · 1ère Mi-temps Score Exact (0-0 &amp; Score HT)</span>
                    </h3>
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      14h–23h · 45 min
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {filteredPack.firstHalfExactMatches.map((m) => {
                      const cardKey = `ht_${m.matchId}`;
                      const isMatchMasked = Boolean(maskedMatchKeys[cardKey]);
                      const isPredMasked = Boolean(maskedPredictionKeys[cardKey]);
                      return (
                        <div
                          key={cardKey}
                          className="relative rounded-2xl border border-blue-100 dark:border-blue-500/20 bg-[#F4F8FF] dark:bg-[#071124] p-4 space-y-3 overflow-hidden"
                        >
                          <div className={isMatchMasked ? 'blur-[8px] select-none pointer-events-none opacity-60 space-y-3' : 'space-y-3'}>
                            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                              <span className="truncate">
                                {m.league} · {formatKickoff(m.kickoffUnix)}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="font-mono font-semibold tabular-nums text-blue-700 dark:text-sky-400">
                                  Confiance {m.confidence}%
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-3">
                              <div className="space-y-1 min-w-0">
                                <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                                  <TeamBadge name={m.homeTeam} logo={m.homeLogo} />
                                  <span className="truncate">{m.homeTeam}</span>
                                </div>
                                <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                                  <TeamBadge name={m.awayTeam} logo={m.awayLogo} />
                                  <span className="truncate">{m.awayTeam}</span>
                                </div>
                              </div>

                              <div className="relative text-right bg-white dark:bg-[#0B172E] border border-blue-200 dark:border-blue-500/35 rounded-xl px-3.5 py-2 shrink-0 overflow-hidden">
                                <div className={isPredMasked ? 'blur-[7px] select-none pointer-events-none opacity-65' : ''}>
                                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                    Score 1ère MT
                                  </div>
                                  <div className="font-mono text-xl font-bold tabular-nums text-blue-700 dark:text-sky-400">
                                    {m.exactScore}
                                  </div>
                                  <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                    Cote {m.odds.toFixed(2)}
                                  </div>
                                </div>

                                {isPredMasked && (
                                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-white/60 dark:bg-[#0B172E]/60 px-2">
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-600 text-white text-[10px] font-bold">
                                      <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                                      <span>Masqué</span>
                                    </span>
                                    {!captureCleanMode && (
                                      <button
                                        type="button"
                                        onClick={() => togglePredictionMask(cardKey)}
                                        className="text-[10px] font-semibold text-blue-700 dark:text-sky-300 underline"
                                      >
                                        Afficher
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>

                          {isMatchMasked && (
                            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-white/55 dark:bg-[#0B172E]/55 p-4">
                              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold shadow-sm">
                                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Match masqué</span>
                              </span>
                              {!captureCleanMode && (
                                <button
                                  type="button"
                                  onClick={() => toggleMatchMask(cardKey)}
                                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-white dark:bg-[#0F203D] border border-blue-200 dark:border-blue-500/35 text-xs font-semibold text-blue-700 dark:text-sky-300"
                                >
                                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Afficher</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 03. Top 5 Matchs VIP — 1 Option Unique par Match */}
              {showTop5 && filteredPack.topFiveMatches.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Sparkles
                        className="w-4 h-4 text-blue-600 dark:text-sky-400"
                        aria-hidden="true"
                      />
                      <span>03. Top 5 Matchs VIP · 1 Option Ciblée par Match</span>
                    </h3>
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      14h–23h uniquement
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {filteredPack.topFiveMatches.map((m, idx) => {
                      const cardKey = `top5_${m.matchId}`;
                      const isMatchMasked = Boolean(maskedMatchKeys[cardKey]);
                      const isPredMasked = Boolean(maskedPredictionKeys[cardKey]);
                      return (
                        <div
                          key={cardKey}
                          className="relative rounded-2xl border border-blue-100 dark:border-blue-500/20 bg-[#F4F8FF] dark:bg-[#071124] p-4 space-y-3 flex flex-col justify-between overflow-hidden"
                        >
                          <div className={isMatchMasked ? 'blur-[8px] select-none pointer-events-none opacity-60 space-y-3' : 'space-y-3'}>
                            <div className="space-y-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                                  Match #{idx + 1} · {m.league} · {formatKickoff(m.kickoffUnix)}
                                </span>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <span className="inline-flex items-center gap-1 text-xs font-mono font-bold tabular-nums text-blue-700 dark:text-sky-400">
                                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>{m.confidence}%</span>
                                  </span>
                                </div>
                              </div>

                              <div className="space-y-1.5">
                                <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                                  <TeamBadge name={m.homeTeam} logo={m.homeLogo} />
                                  <span className="truncate">{m.homeTeam}</span>
                                </div>
                                <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                                  <TeamBadge name={m.awayTeam} logo={m.awayLogo} />
                                  <span className="truncate">{m.awayTeam}</span>
                                </div>
                              </div>
                            </div>

                            {/* Single Focused Prediction Option */}
                            <div className="relative flex items-center justify-between gap-3 p-3 rounded-xl bg-white dark:bg-[#0B172E] border border-blue-200 dark:border-blue-500/35 overflow-hidden">
                              <div className={`flex-1 flex items-center justify-between gap-3 min-w-0 ${isPredMasked ? 'blur-[7px] select-none pointer-events-none opacity-65' : ''}`}>
                                <div className="min-w-0 space-y-0.5">
                                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                    {m.marketCategory}
                                  </div>
                                  <div className="text-xs sm:text-sm font-bold text-blue-700 dark:text-sky-400">
                                    {m.selection}
                                  </div>
                                </div>
                                <div className="text-right pl-3 border-l border-blue-100 dark:border-white/10 shrink-0">
                                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Cote</div>
                                  <div className="font-mono text-base font-bold tabular-nums text-blue-700 dark:text-sky-300">
                                    {m.odds.toFixed(2)}
                                  </div>
                                </div>
                              </div>

                              {isPredMasked && (
                                <div className="absolute inset-0 flex items-center justify-center gap-2 bg-white/60 dark:bg-[#0B172E]/60 px-2">
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[11px] font-bold shadow-xs">
                                    <Lock className="w-3 h-3" aria-hidden="true" />
                                    <span>Option masquée</span>
                                  </span>
                                  {!captureCleanMode && (
                                    <button
                                      type="button"
                                      onClick={() => togglePredictionMask(cardKey)}
                                      className="px-2 py-1 rounded-lg bg-white dark:bg-[#0F203D] border border-blue-200 dark:border-blue-500/35 text-[11px] font-semibold text-blue-700 dark:text-sky-300"
                                    >
                                      Afficher
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>

                          {isMatchMasked && (
                            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-white/55 dark:bg-[#0B172E]/55 p-4">
                              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold shadow-sm">
                                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Match masqué</span>
                              </span>
                              {!captureCleanMode && (
                                <button
                                  type="button"
                                  onClick={() => toggleMatchMask(cardKey)}
                                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-white dark:bg-[#0F203D] border border-blue-200 dark:border-blue-500/35 text-xs font-semibold text-blue-700 dark:text-sky-300"
                                >
                                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Afficher</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 04. FIFA Virtuel · Matchs à venir */}
              {showFifa && filteredPack.fifaUpcomingMatches.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Gamepad2
                        className="w-4 h-4 text-blue-600 dark:text-sky-400"
                        aria-hidden="true"
                      />
                      <span>04. FIFA Virtuel · Matchs à venir</span>
                    </h3>
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      Pré-match FIFA
                    </span>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    {filteredPack.fifaUpcomingMatches.map((m) => {
                      const cardKey = `fifa_${m.matchId}`;
                      const isMatchMasked = Boolean(maskedMatchKeys[cardKey]);
                      const isPredMasked = Boolean(maskedPredictionKeys[cardKey]);
                      return (
                        <div
                          key={cardKey}
                          className="relative rounded-2xl border border-blue-100 dark:border-blue-500/20 bg-[#F4F8FF] dark:bg-[#071124] p-4 space-y-3 flex flex-col justify-between overflow-hidden"
                        >
                          <div className={isMatchMasked ? 'blur-[8px] select-none pointer-events-none opacity-60 space-y-3' : 'space-y-3'}>
                            <div className="space-y-2">
                              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                <span className="truncate">
                                  {m.league} · {formatKickoff(m.kickoffUnix)}
                                </span>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <span className="font-mono font-semibold tabular-nums text-blue-700 dark:text-sky-400">
                                    {m.confidence}%
                                  </span>
                                </div>
                              </div>

                              <div className="space-y-1.5">
                                <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                                  <TeamBadge name={m.homeTeam} logo={m.homeLogo} />
                                  <span className="truncate">{m.homeTeam}</span>
                                </div>
                                <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                                  <TeamBadge name={m.awayTeam} logo={m.awayLogo} />
                                  <span className="truncate">{m.awayTeam}</span>
                                </div>
                              </div>
                            </div>

                            <div className="relative p-3 rounded-xl bg-white dark:bg-[#0B172E] border border-blue-200 dark:border-blue-500/35 flex items-center justify-between gap-3 overflow-hidden">
                              <div className={`flex-1 flex items-center justify-between gap-3 min-w-0 ${isPredMasked ? 'blur-[7px] select-none pointer-events-none opacity-65' : ''}`}>
                                <div className="min-w-0 space-y-0.5">
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                    {m.marketCategory} · Score {m.exactScore}
                                  </div>
                                  <div className="text-xs sm:text-sm font-bold text-blue-700 dark:text-sky-400">
                                    {m.selection}
                                  </div>
                                </div>
                                <div className="text-right pl-2 border-l border-blue-100 dark:border-white/10 shrink-0">
                                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Cote</div>
                                  <div className="font-mono text-base font-bold tabular-nums text-blue-700 dark:text-sky-300">
                                    {m.odds.toFixed(2)}
                                  </div>
                                </div>
                              </div>

                              {isPredMasked && (
                                <div className="absolute inset-0 flex items-center justify-center gap-2 bg-white/60 dark:bg-[#0B172E]/60 px-2">
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[11px] font-bold shadow-xs">
                                    <Lock className="w-3 h-3" aria-hidden="true" />
                                    <span>Masqué</span>
                                  </span>
                                  {!captureCleanMode && (
                                    <button
                                      type="button"
                                      onClick={() => togglePredictionMask(cardKey)}
                                      className="px-2 py-1 rounded-lg bg-white dark:bg-[#0F203D] border border-blue-200 dark:border-blue-500/35 text-[11px] font-semibold text-blue-700 dark:text-sky-300"
                                    >
                                      Afficher
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>

                          {isMatchMasked && (
                            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-white/55 dark:bg-[#0B172E]/55 p-4">
                              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold shadow-sm">
                                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Match masqué</span>
                              </span>
                              {!captureCleanMode && (
                                <button
                                  type="button"
                                  onClick={() => toggleMatchMask(cardKey)}
                                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-white dark:bg-[#0F203D] border border-blue-200 dark:border-blue-500/35 text-xs font-semibold text-blue-700 dark:text-sky-300"
                                >
                                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Afficher</span>
                                </button>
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
      )}
        </>
      )}
    </section>
  );
}
