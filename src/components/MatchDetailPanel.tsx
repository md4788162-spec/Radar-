import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  BookmarkPlus,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Crown,
  Download,
  History,
  Loader2,
  Lock,
  Radio,
  RefreshCw,
  Share2,
  Sparkles,
  Star,
  Target,
  TrendingUp,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import {
  extractMarkets,
  formatKickoffTime,
  getMatchClock,
  getMatchScore,
  getMatchStats,
  type LiveMatchRaw,
} from '../types/liveFeed';
import type {
  AiEngineId,
  AiEngineInfo,
  FlashscoreMatchIntel,
  MatchAiAnalysis,
  MatchIntelPayload,
} from '../types/radarMatch';
import {
  fetchWithProxyRecovery,
  parseJsonSafe,
  parseResponseTextSafe,
} from '../lib/safeFetchJson';
import { LeagueBadge, parseLeagueMeta } from './LeagueHeader';
import { LeagueStandingsView } from './LeagueStandingsView';
import { MatchLineupsView } from './MatchLineupsView';
import { PredictionGoldSection } from './PredictionGoldSection';
import { RiskAssessmentSection } from './RiskAssessmentSection';
import { TeamLogo } from './TeamLogo';
import { saveAnalysisSnapshot } from '../lib/analysisVerification';

interface MatchDetailPanelProps {
  match: LiveMatchRaw | null;
  mode: 'live' | 'upcoming';
  autoAnalyze?: boolean;
  isVip: boolean;
  lang: string;
  authToken: string | null;
  adminToken?: string | null;
  vipToken: string | null;
  phoneToken?: string | null;
  accountPhone?: string | null;
  clientId: string;
  onSaveToHistory?: (match: LiveMatchRaw, analysis: MatchAiAnalysis) => Promise<void>;
  onQuotaUpdated?: () => void;
  isFavorite?: boolean;
  onToggleFavorite?: (matchId: number) => void;
  onRequireVip: () => void;
  onClose: () => void;
}

interface MatchAccessQuota {
  footballRemaining: number;
  footballLimit: number;
  basketballRemaining: number;
  basketballLimit: number;
  remaining: number;
}

function parseStatVal(val: string): number {
  const num = Number.parseFloat(val.replace('%', '').trim());
  return Number.isFinite(num) ? num : 0;
}

function clampPct(n: number, min = 0, max = 100): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function computeMatchProbabilities(
  match: LiveMatchRaw,
  analysis: MatchAiAnalysis | null
): { p1: number; px: number; p2: number; hasData: boolean } {
  if (
    analysis &&
    typeof analysis.homeWinProb === 'number' &&
    typeof analysis.awayWinProb === 'number'
  ) {
    const h = Math.max(1, analysis.homeWinProb);
    const d = Math.max(0, analysis.drawProb ?? 0);
    const a = Math.max(1, analysis.awayWinProb);
    const sum = h + d + a;
    const p1 = Math.round((h / sum) * 100);
    const px = Math.round((d / sum) * 100);
    const p2 = Math.max(0, 100 - p1 - px);
    return { p1, px, p2, hasData: true };
  }

  const wp = match.WP;
  if (wp && (wp.P1 !== undefined || wp.P2 !== undefined)) {
    const h = Math.max(0, wp.P1 ?? 0);
    const d = Math.max(0, wp.PX ?? 0);
    const a = Math.max(0, wp.P2 ?? 0);
    const sum = h + d + a;
    if (sum > 0) {
      const p1 = Math.round((h / sum) * 100);
      const px = Math.round((d / sum) * 100);
      const p2 = Math.max(0, 100 - p1 - px);
      return { p1, px, p2, hasData: true };
    }
  }

  const markets = extractMarkets(match);
  const c1 = markets.oneXTwo.home?.C;
  const cx = markets.oneXTwo.draw?.C;
  const c2 = markets.oneXTwo.away?.C;
  if (c1 && c2 && c1 > 1 && c2 > 1) {
    const r1 = 1 / c1;
    const rx = cx && cx > 1 ? 1 / cx : 0;
    const r2 = 1 / c2;
    const sum = r1 + rx + r2;
    if (sum > 0) {
      const p1 = Math.round((r1 / sum) * 100);
      const px = Math.round((rx / sum) * 100);
      const p2 = Math.max(0, 100 - p1 - px);
      return { p1, px, p2, hasData: true };
    }
  }

  return { p1: 50, px: 0, p2: 50, hasData: false };
}

export function MatchDetailPanel({
  match,
  mode,
  isVip,
  lang,
  authToken,
  adminToken,
  vipToken,
  phoneToken,
  accountPhone,
  clientId,
  onSaveToHistory,
  onQuotaUpdated,
  isFavorite,
  onToggleFavorite,
  onRequireVip,
  onClose,
}: MatchDetailPanelProps) {
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [accessState, setAccessState] = useState<'checking' | 'allowed' | 'locked'>(
    isVip ? 'allowed' : 'checking'
  );
  const [lockReason, setLockReason] = useState<string | null>(null);
  const [accessQuota, setAccessQuota] = useState<MatchAccessQuota | null>(null);
  const [analysis, setAnalysis] = useState<MatchAiAnalysis | null>(null);
  const [savedOk, setSavedOk] = useState(false);
  const [sharedOk, setSharedOk] = useState(false);
  const [showDetailsInfo, setShowDetailsInfo] = useState(false);

  const [detailTab, setDetailTab] = useState<'summary' | 'compos' | 'standings'>('summary');
  const [intel, setIntel] = useState<MatchIntelPayload | null>(null);
  const [intelLoading, setIntelLoading] = useState(false);
  const [intelError, setIntelError] = useState<string | null>(null);
  const [flashscore, setFlashscore] = useState<FlashscoreMatchIntel | null>(null);
  const [flashscoreLoading, setFlashscoreLoading] = useState(false);
  const [formCount, setFormCount] = useState<5 | 10>(5);
  const [fifaStatsSide, setFifaStatsSide] = useState<'home' | 'away'>('home');
  const [selectedEngine, setSelectedEngine] = useState<AiEngineId>(() => {
    try {
      const saved = window.localStorage.getItem('radar_match_ai_engine_v1');
      if (saved === 'gemini' || saved === 'claude' || saved === 'chatgpt' || saved === 'auto') {
        return saved;
      }
    } catch {
      // ignore storage read error
    }
    return 'auto';
  });
  const [aiEngines, setAiEngines] = useState<AiEngineInfo[]>([
    {
      id: 'auto',
      label: 'IA Gratuit (Multi-moteur)',
      shortLabel: 'IA Gratuit',
      configured: true,
      isFreeTier: true,
      modelLabel: 'Gemini',
      description: 'Sélection automatique du moteur IA le plus rapide disponible',
    },
    {
      id: 'gemini',
      label: 'Gemini',
      shortLabel: 'Gemini',
      configured: true,
      isFreeTier: true,
      modelLabel: 'Gemini Helium / Flash Lite',
      description: 'Analyse rapide Google Gemini (parallélisée anti-délai)',
    },
    {
      id: 'claude',
      label: 'Claude',
      shortLabel: 'Claude',
      configured: false,
      isFreeTier: false,
      modelLabel: 'claude-sonnet-4',
      description: 'Ajoutez ANTHROPIC_API_KEY dans Paramètres > Secrets',
    },
    {
      id: 'chatgpt',
      label: 'ChatGPT',
      shortLabel: 'ChatGPT',
      configured: false,
      isFreeTier: false,
      modelLabel: 'gpt-4o-mini',
      description: 'Ajoutez OPENAI_API_KEY dans Paramètres > Secrets',
    },
  ]);

  useEffect(() => {
    let active = true;
    let appliedInitialFallback = false;

    const refreshEngines = () => {
      fetch('/api/ai/engines', { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .then((json: { engines?: AiEngineInfo[] } | null) => {
          if (!active || !Array.isArray(json?.engines) || json.engines.length === 0) return;
          const engines = json.engines;
          setAiEngines(engines);
          if (!appliedInitialFallback) {
            appliedInitialFallback = true;
            setSelectedEngine((current) => {
              const currentInfo = engines.find((e) => e.id === current);
              if (currentInfo && currentInfo.configured) return current;
              const fallback = engines.find((e) => e.id === 'auto' && e.configured)
                ?? engines.find((e) => e.configured);
              if (fallback && fallback.id !== current) {
                try {
                  window.localStorage.setItem('radar_match_ai_engine_v1', fallback.id);
                } catch {
                  // ignore storage write error
                }
                return fallback.id;
              }
              return current;
            });
          }
        })
        .catch(() => {
          // non-blocking fallback to defaults
        });
    };

    refreshEngines();
    const onFocus = () => refreshEngines();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshEngines();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const handleSelectEngine = useCallback((next: AiEngineId) => {
    setSelectedEngine(next);
    setAiError(null);
    try {
      window.localStorage.setItem('radar_match_ai_engine_v1', next);
    } catch {
      // ignore storage write error
    }
  }, []);

  const activeEngineInfo = aiEngines.find((e) => e.id === selectedEngine) ?? aiEngines[0];

  const matchRef = useRef<LiveMatchRaw | null>(match);
  matchRef.current = match;
  const onQuotaUpdatedRef = useRef(onQuotaUpdated);
  onQuotaUpdatedRef.current = onQuotaUpdated;

  const runAiAnalysis = useCallback(async (fresh = false) => {
    const currentMatch = matchRef.current;
    if (!currentMatch) return;
    setAiLoading(true);
    setAiError(null);
    setQuotaExceeded(false);
    setSavedOk(false);

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-client-id': clientId,
      };
      if (authToken) headers['x-auth-token'] = authToken;
      if (adminToken) headers['x-admin-token'] = adminToken;
      if (vipToken) headers['x-vip-token'] = vipToken;
      if (phoneToken) headers['x-phone-token'] = phoneToken;
      if (accountPhone) headers['x-phone-account'] = accountPhone;

      const compactMatch = {
        I: currentMatch.I,
        O1: currentMatch.O1,
        O2: currentMatch.O2,
        O1E: currentMatch.O1E,
        O2E: currentMatch.O2E,
        SN: currentMatch.SN,
        SI: currentMatch.SI,
        L: currentMatch.L,
        LI: currentMatch.LI,
        S: currentMatch.S,
        SC: currentMatch.SC,
        WP: currentMatch.WP,
        ST: currentMatch.ST,
        E: Array.isArray(currentMatch.E) ? currentMatch.E.slice(0, 60) : [],
      };

      const postAnalysis = async () => {
        const { res, rawText } = await fetchWithProxyRecovery('/api/ai/analyze', {
          method: 'POST',
          credentials: 'same-origin',
          headers,
          body: JSON.stringify({ match: compactMatch, mode, lang, fresh, engine: selectedEngine }),
        });
        const json = await parseResponseTextSafe<{
          quotaExceeded?: boolean;
          error?: string;
          quota?: MatchAccessQuota;
          analysis?: MatchAiAnalysis;
        }>(res, rawText);
        return { res, json };
      };

      const result = await postAnalysis().catch(async (err) => {
        const msg = err instanceof Error ? err.message : '';
        if (/redémarre|HTTP 200|invalide/i.test(msg)) {
          await new Promise((r) => setTimeout(r, 700));
          return postAnalysis();
        }
        throw err;
      });

      const { res, json } = result;
      if (!res.ok) {
        if (json?.quotaExceeded) {
          setQuotaExceeded(true);
          setAccessState('locked');
          if (json?.error) setLockReason(json.error);
          if (json?.quota) setAccessQuota(json.quota);
          onQuotaUpdatedRef.current?.();
        }
        throw new Error(json?.error || `HTTP ${res.status}`);
      }
      if (!json.analysis) {
        throw new Error('Réponse d’analyse IA incomplète.');
      }
      if (matchRef.current?.I === currentMatch.I) {
        setAnalysis(json.analysis);
        saveAnalysisSnapshot(currentMatch, mode, json.analysis);
        if (json.analysis.flashscore) {
          setFlashscore((prev) => prev ?? json.analysis!.flashscore ?? null);
        }
        onQuotaUpdatedRef.current?.();
      }
    } catch (err) {
      if (matchRef.current?.I === currentMatch.I) {
        setAiError(err instanceof Error ? err.message : 'Erreur lors de l’analyse IA.');
      }
    } finally {
      setAiLoading(false);
    }
  }, [mode, lang, selectedEngine, authToken, adminToken, vipToken, phoneToken, accountPhone, clientId]);

  const fetchMatchIntel = useCallback(async (fresh = false) => {
    const currentMatch = matchRef.current;
    if (!currentMatch) return;
    setIntelLoading(true);
    setIntelError(null);
    try {
      const meta = parseLeagueMeta({
        rawLeague: currentMatch.L,
        countryName: typeof currentMatch.CN === 'string' ? currentMatch.CN : undefined,
        countryEnglish: typeof currentMatch.CE === 'string' ? currentMatch.CE : undefined,
        sportName: currentMatch.SN,
        sportId: typeof currentMatch.SI === 'number' ? currentMatch.SI : undefined,
      });
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-client-id': clientId,
      };
      if (authToken) headers['x-auth-token'] = authToken;
      if (adminToken) headers['x-admin-token'] = adminToken;
      if (vipToken) headers['x-vip-token'] = vipToken;
      if (phoneToken) headers['x-phone-token'] = phoneToken;
      if (accountPhone) headers['x-phone-account'] = accountPhone;

      const res = await fetch('/api/match/intel', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          matchId: currentMatch.I,
          league: meta.title || currentMatch.L || 'Championnat',
          leagueId: typeof currentMatch.LI === 'number' ? currentMatch.LI : undefined,
          country: meta.country,
          sport: currentMatch.SN?.trim() || 'Football',
          sportId: typeof currentMatch.SI === 'number' ? currentMatch.SI : undefined,
          homeTeam: currentMatch.O1 || '',
          awayTeam: currentMatch.O2 || '',
          homeTeamEn: currentMatch.O1E || undefined,
          awayTeamEn: currentMatch.O2E || undefined,
          kickoffUnix: typeof currentMatch.S === 'number' ? currentMatch.S : undefined,
          lang,
          fresh,
        }),
      });
      const json = await parseJsonSafe<{
        ok?: boolean;
        quotaExceeded?: boolean;
        quota?: MatchAccessQuota;
        intel?: MatchIntelPayload;
        error?: string;
      }>(res);
      if (!res.ok || !json.intel) {
        if (json?.quotaExceeded) {
          setQuotaExceeded(true);
          setAccessState('locked');
          if (json?.error) setLockReason(json.error);
          if (json?.quota) setAccessQuota(json.quota);
          onQuotaUpdatedRef.current?.();
        }
        throw new Error(json?.error || `HTTP ${res.status}`);
      }
      if (matchRef.current?.I === currentMatch.I) {
        setIntel(json.intel);
        if (json.intel.flashscore) {
          setFlashscore((prev) => prev ?? json.intel!.flashscore ?? null);
        }
      }
    } catch (err) {
      if (matchRef.current?.I === currentMatch.I) {
        setIntelError(
          err instanceof Error ? err.message : 'Erreur lors du chargement des classements et compositions.'
        );
      }
    } finally {
      setIntelLoading(false);
    }
  }, [lang, authToken, vipToken, phoneToken, accountPhone, clientId]);

  const fetchFlashscoreLive = useCallback(async () => {
    const currentMatch = matchRef.current;
    if (!currentMatch) return;
    setFlashscoreLoading(true);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-client-id': clientId,
      };
      if (authToken) headers['x-auth-token'] = authToken;
      if (adminToken) headers['x-admin-token'] = adminToken;
      if (vipToken) headers['x-vip-token'] = vipToken;
      if (phoneToken) headers['x-phone-token'] = phoneToken;
      if (accountPhone) headers['x-phone-account'] = accountPhone;

      const meta = parseLeagueMeta({
        rawLeague: currentMatch.L,
        countryName: typeof currentMatch.CN === 'string' ? currentMatch.CN : undefined,
        countryEnglish: typeof currentMatch.CE === 'string' ? currentMatch.CE : undefined,
        sportName: currentMatch.SN,
        sportId: typeof currentMatch.SI === 'number' ? currentMatch.SI : undefined,
      });

      const res = await fetch('/api/match/flashscore', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          matchId: currentMatch.I,
          league: meta.title || currentMatch.L || undefined,
          leagueId: typeof currentMatch.LI === 'number' ? currentMatch.LI : undefined,
          sport: currentMatch.SN?.trim() || 'Football',
          sportId: typeof currentMatch.SI === 'number' ? currentMatch.SI : undefined,
          homeTeam: currentMatch.O1 || '',
          awayTeam: currentMatch.O2 || '',
          homeTeamEn: currentMatch.O1E || undefined,
          awayTeamEn: currentMatch.O2E || undefined,
          kickoffUnix: typeof currentMatch.S === 'number' ? currentMatch.S : undefined,
        }),
      });
      const json = await parseJsonSafe<{
        ok?: boolean;
        quotaExceeded?: boolean;
        quota?: MatchAccessQuota;
        flashscore?: FlashscoreMatchIntel | null;
        error?: string;
      }>(res);
      if (!res.ok) {
        if (json?.quotaExceeded) {
          setQuotaExceeded(true);
          setAccessState('locked');
          if (json?.error) setLockReason(json.error);
          if (json?.quota) setAccessQuota(json.quota);
          onQuotaUpdatedRef.current?.();
        }
        return;
      }
      if (matchRef.current?.I === currentMatch.I && json?.flashscore) {
        setFlashscore(json.flashscore);
      }
    } catch {
      // Non-blocking live Flashscore enrichment
    } finally {
      if (matchRef.current?.I === currentMatch.I) {
        setFlashscoreLoading(false);
      }
    }
  }, [authToken, adminToken, vipToken, phoneToken, accountPhone, clientId]);

  const fetchMatchIntelRef = useRef(fetchMatchIntel);
  fetchMatchIntelRef.current = fetchMatchIntel;

  const fetchFlashscoreLiveRef = useRef(fetchFlashscoreLive);
  fetchFlashscoreLiveRef.current = fetchFlashscoreLive;

  const activeMatchId = match?.I ?? null;

  useEffect(() => {
    setAnalysis(null);
    setAiError(null);
    setQuotaExceeded(false);
    setSavedOk(false);
    setSharedOk(false);
    setDetailTab('summary');
    setIntel(null);
    setIntelError(null);
    setFlashscore(null);
    setFlashscoreLoading(false);
    setFormCount(5);
    setFifaStatsSide('home');
    setLockReason(null);

    if (activeMatchId === null) {
      setAccessState('checking');
      return;
    }

    if (isVip) {
      setAccessState('allowed');
      return;
    }

    let cancelled = false;
    setAccessState('checking');
    const currentMatch = matchRef.current;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-client-id': clientId,
    };
    if (authToken) headers['x-auth-token'] = authToken;
    if (adminToken) headers['x-admin-token'] = adminToken;
    if (vipToken) headers['x-vip-token'] = vipToken;
    if (phoneToken) headers['x-phone-token'] = phoneToken;
    if (accountPhone) headers['x-phone-account'] = accountPhone;

    fetch('/api/match/access', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        matchId: activeMatchId,
        sportId: typeof currentMatch?.SI === 'number' ? currentMatch.SI : undefined,
        sportName: currentMatch?.SN?.trim() || '',
      }),
    })
      .then((res) =>
        parseJsonSafe<{
          allowed?: boolean;
          locked?: boolean;
          reason?: string | null;
          quota?: MatchAccessQuota;
        }>(res)
      )
      .then((json) => {
        if (cancelled) return;
        if (json?.quota) setAccessQuota(json.quota);
        if (json?.locked || json?.allowed === false) {
          setAccessState('locked');
          setQuotaExceeded(true);
          setLockReason(
            json?.reason ||
              'Quota gratuit du jour atteint (2 matchs Football + 1 match Basket par jour). Passez à l’Abonnement VIP Premium.'
          );
        } else {
          setAccessState('allowed');
        }
        onQuotaUpdatedRef.current?.();
      })
      .catch(() => {
        if (!cancelled) {
          setAccessState('allowed');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeMatchId, isVip, authToken, adminToken, vipToken, phoneToken, accountPhone, clientId]);

  useEffect(() => {
    if (activeMatchId !== null && accessState === 'allowed') {
      void fetchFlashscoreLiveRef.current();
    }
  }, [activeMatchId, accessState]);

  useEffect(() => {
    if (flashscore?.isFifaVirtual) {
      setFormCount(10);
    }
  }, [flashscore?.isFifaVirtual]);

  useEffect(() => {
    if (
      activeMatchId !== null &&
      accessState === 'allowed' &&
      (detailTab === 'compos' || detailTab === 'standings') &&
      !intel &&
      !intelLoading &&
      !intelError
    ) {
      void fetchMatchIntelRef.current();
    }
  }, [activeMatchId, accessState, detailTab, intel, intelLoading, intelError]);

  useEffect(() => {
    if (
      activeMatchId === null ||
      accessState !== 'allowed' ||
      detailTab !== 'compos' ||
      mode !== 'live'
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      void fetchMatchIntelRef.current(true);
    }, 25_000);
    return () => window.clearInterval(timer);
  }, [activeMatchId, accessState, detailTab, mode]);

  useEffect(() => {
    if (activeMatchId === null) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [activeMatchId, onClose]);

  if (!match) return null;

  const isUpcoming = mode === 'upcoming';
  const { s1, s2 } = getMatchScore(match);
  const clock = getMatchClock(match);
  const kickoff = formatKickoffTime(match.S);
  const stats = getMatchStats(match);
  const periods = Array.isArray(match.SC?.PS) ? match.SC.PS : [];
  const leagueMeta = parseLeagueMeta({
    rawLeague: match.L,
    countryName: typeof match.CN === 'string' ? match.CN : undefined,
    countryEnglish: typeof match.CE === 'string' ? match.CE : undefined,
    sportName: match.SN,
    sportId: typeof match.SI === 'number' ? match.SI : undefined,
  });

  const resolvedIso = leagueMeta.flagUrl
    ? leagueMeta.flagUrl.split('/').pop()?.replace('.png', '').toUpperCase() || ''
    : '';
  const probs = computeMatchProbabilities(match, analysis);
  const liveFlashscore = flashscore ?? intel?.flashscore ?? analysis?.flashscore ?? null;
  const resolvedH2HLast5 =
    liveFlashscore && liveFlashscore.headToHead.length > 0
      ? liveFlashscore.headToHead.slice(0, 5).map((h) => ({
          date: h.date,
          homeTeam: h.homeTeam,
          awayTeam: h.awayTeam,
          score: h.score,
          winner: h.winner,
          note: h.competition || h.note || 'Confrontation directe Flashscore',
        }))
      : analysis?.headToHeadLast5 || [];

  const formattedClockDetail = isUpcoming
    ? `${kickoff.dateLabel} · ${kickoff.timeLabel}`
    : clock.seconds > 0
      ? `${Math.floor(clock.seconds / 60)}:${String(clock.seconds % 60).padStart(2, '0')}`
      : clock.minuteText;

  const territoryHome = clampPct(analysis?.homeTerritoryControl ?? probs.p1, 22, 78);
  const territoryAway = 100 - territoryHome;

  const strengthRows =
    Array.isArray(analysis?.strengthComparison) && analysis.strengthComparison.length > 0
      ? analysis.strengthComparison
      : [
          { label: 'Attaque', home: clampPct(probs.p1 + 12, 25, 95), away: clampPct(probs.p2 + 12, 25, 95) },
          { label: 'Défense', home: clampPct(100 - probs.p2, 25, 92), away: clampPct(100 - probs.p1, 25, 92) },
          { label: 'Contrôle', home: territoryHome, away: territoryAway },
          { label: 'Efficacité', home: clampPct(probs.p1 + 8, 25, 94), away: clampPct(probs.p2 + 8, 25, 94) },
          { label: 'Pression', home: clampPct(probs.p1 + 5, 25, 92), away: clampPct(probs.p2 + 5, 25, 92) },
        ];

  const timingBuckets =
    Array.isArray(analysis?.goalTiming) && analysis.goalTiming.length > 0
      ? analysis.goalTiming
      : [
          { interval: "0-15'", homeProb: 24, awayProb: 16 },
          { interval: "15-30'", homeProb: 34, awayProb: 22 },
          { interval: "30-45'", homeProb: 42, awayProb: 28 },
          { interval: "45-60'", homeProb: 48, awayProb: 32 },
          { interval: "60-75'", homeProb: 56, awayProb: 36 },
          { interval: "75-90'", homeProb: 62, awayProb: 40 },
        ];

  const goalTypesList =
    Array.isArray(analysis?.goalTypes) && analysis.goalTypes.length > 0
      ? analysis.goalTypes
      : [
          { label: 'Jeu ouvert', pct: 64 },
          { label: 'Coups de pied arrêté', pct: 24 },
          { label: 'Transition / Penalty', pct: 12 },
        ];

  const handleShare = async () => {
    const summaryText = [
      `RADAR MATCH · ${leagueMeta.title}`,
      `${match.O1 || 'Équipe 1'} vs ${match.O2 || 'Équipe 2'}`,
      analysis
        ? `Scénario #1: ${analysis.finalExactScore} (MT ${analysis.firstHalfExactScore}) · 1X2: ${analysis.oneXTwoPick} · Confiance ${analysis.confidence}%`
        : `${formattedClockDetail}`,
    ].join('\n');

    try {
      if (navigator.share) {
        await navigator.share({
          title: `${match.O1} vs ${match.O2}`,
          text: summaryText,
        });
        setSharedOk(true);
        window.setTimeout(() => setSharedOk(false), 2200);
        return;
      }
      await navigator.clipboard.writeText(summaryText);
      setSharedOk(true);
      window.setTimeout(() => setSharedOk(false), 2200);
    } catch {
      // Fallback ignored if user cancels share sheet
    }
  };

  const handleDownloadCard = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 680;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const grad = ctx.createLinearGradient(0, 0, 1080, 680);
    grad.addColorStop(0, '#0F2A5C');
    grad.addColorStop(0.55, '#1E40AF');
    grad.addColorStop(1, '#1D4ED8');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1080, 680);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 3;
    ctx.strokeRect(24, 24, 1032, 632);

    ctx.fillStyle = '#38BDF8';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText(`RADAR MATCH  ·  ${leagueMeta.title.toUpperCase()}`, 56, 78);

    ctx.fillStyle = '#DBEAFE';
    ctx.font = '600 20px sans-serif';
    ctx.fillText(`${formattedClockDetail.toUpperCase()}  ·  ID #${match.I}`, 56, 114);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 40px sans-serif';
    ctx.fillText((match.O1 || 'ÉQUIPE 1').toUpperCase().slice(0, 24), 56, 200);
    ctx.fillStyle = '#93C5FD';
    ctx.fillText('VS', 56, 255);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText((match.O2 || 'ÉQUIPE 2').toUpperCase().slice(0, 24), 56, 310);

    if (analysis) {
      ctx.fillStyle = 'rgba(6, 14, 30, 0.85)';
      ctx.fillRect(56, 390, 968, 210);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
      ctx.lineWidth = 2;
      ctx.strokeRect(56, 390, 968, 210);

      ctx.fillStyle = '#FCD34D';
      ctx.font = 'bold 24px sans-serif';
      ctx.fillText(
        `SCÉNARIO #1: ${analysis.finalExactScore}  (MT ${analysis.firstHalfExactScore})  ·  CONFIANCE ${analysis.confidence}%`,
        84,
        455
      );

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '600 24px sans-serif';
      ctx.fillText(`1X2: ${analysis.oneXTwoPick}  ·  TOTAL: ${analysis.totalGoalsPick}`.toUpperCase(), 84, 510);
      ctx.fillStyle = '#BAE6FD';
      ctx.font = '500 20px sans-serif';
      ctx.fillText(analysis.summary.slice(0, 88), 84, 560);
    }

    const link = document.createElement('a');
    link.download = `radar-match-${match.I}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/70 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Détails du match ${match.O1} contre ${match.O2}`}
    >
      <div
        className="w-full max-w-2xl bg-[#F4F8FF] dark:bg-[#060E1E] h-full border-l border-blue-200 dark:border-blue-500/20 flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div className="px-5 py-3.5 border-b border-blue-100 dark:border-blue-500/20 bg-white dark:bg-[#0B172E] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <LeagueBadge
              flagUrl={leagueMeta.flagUrl}
              badgeKind={leagueMeta.badgeKind}
              label={leagueMeta.country || leagueMeta.title}
            />
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-blue-600 dark:text-sky-400 truncate">
                {leagueMeta.title}
                {leagueMeta.country ? ` · ${leagueMeta.country}` : ''}
              </p>
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 truncate">
                {match.O1 || 'Équipe 1'} vs {match.O2 || 'Équipe 2'}
              </h2>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onToggleFavorite && (
              <button
                type="button"
                onClick={() => onToggleFavorite(match.I)}
                aria-label={isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                aria-pressed={Boolean(isFavorite)}
                title={isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                className={`p-2 rounded-lg border transition-colors ${
                  isFavorite
                    ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-400/50 text-amber-500'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-500/15'
                }`}
              >
                <Star
                  className={`w-4 h-4 ${isFavorite ? 'fill-amber-400 text-amber-500' : ''}`}
                  aria-hidden="true"
                />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer le panneau"
              className="p-2 text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-sky-400 hover:bg-blue-50 dark:hover:bg-blue-500/15 rounded-lg transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Flashscore-style Match Tabs: Résumé · IA | Compos | Classements */}
        <div className="px-4 sm:px-5 border-b border-blue-100 dark:border-blue-500/20 bg-white dark:bg-[#091326] flex items-center gap-1 overflow-x-auto">
          {(
            [
              { id: 'summary', label: 'RÉSUMÉ · IA' },
              { id: 'compos', label: 'COMPOS' },
              { id: 'standings', label: 'CLASSEMENTS' },
            ] as const
          ).map((tItem) => (
            <button
              key={tItem.id}
              type="button"
              onClick={() => setDetailTab(tItem.id)}
              className={`px-4 py-3 text-xs font-bold tracking-wide border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                detailTab === tItem.id
                  ? 'border-blue-600 dark:border-sky-400 text-blue-700 dark:text-sky-400'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {tItem.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
          {!isVip && accessState === 'checking' && (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-xs text-slate-600 dark:text-slate-300">
              <Loader2 className="w-6 h-6 animate-spin text-blue-600 dark:text-sky-400" aria-hidden="true" />
              <span>Vérification de votre accès gratuit du jour…</span>
            </div>
          )}

          {!isVip && accessState === 'locked' && (
            <div className="relative min-h-[540px] flex flex-col justify-between gap-4">
              {/* Blurred visual preview of match details */}
              <div
                aria-hidden="true"
                className="blur-[10px] select-none pointer-events-none opacity-80 space-y-4"
              >
                <div className="rounded-2xl border border-blue-200 dark:border-blue-500/20 bg-white dark:bg-[#0B172E] p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span className="text-blue-600 dark:text-sky-400">Analyse &amp; Scénarios</span>
                    <span>VIP</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="h-14 rounded-xl bg-amber-500/20 border border-amber-400/30" />
                    <div className="h-14 rounded-xl bg-blue-500/20 border border-blue-400/30" />
                    <div className="h-14 rounded-xl bg-sky-500/20 border border-sky-400/30" />
                  </div>
                </div>

                <div className="rounded-2xl border border-amber-500/30 bg-amber-50/70 dark:bg-[#1B1508] p-4 space-y-3">
                  <div className="h-4 w-44 rounded bg-amber-400/40" />
                  <div className="space-y-2">
                    <div className="h-2.5 w-full rounded-full bg-amber-400/50" />
                    <div className="h-2.5 w-4/5 rounded-full bg-amber-400/40" />
                    <div className="h-2.5 w-3/5 rounded-full bg-amber-400/35" />
                  </div>
                </div>

                <div className="rounded-2xl overflow-hidden border border-blue-200 dark:border-white/10">
                  <div className="h-32 bg-blue-600/80" />
                  <div className="h-32 bg-sky-600/80" />
                </div>

                <div className="rounded-2xl border border-amber-500/25 bg-[#121008]/90 p-4 space-y-2.5">
                  <div className="h-4 w-40 rounded bg-amber-300/35" />
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="h-10 rounded-lg bg-amber-400/35" />
                    <div className="h-10 rounded-lg bg-amber-400/35" />
                  </div>
                </div>
              </div>

              {/* Centered VIP Paywall Overlay */}
              <div className="absolute inset-0 flex items-center justify-center p-4">
                <div className="w-full max-w-md rounded-2xl border border-amber-400/60 dark:border-amber-500/40 bg-white/95 dark:bg-[#0B172E]/95 backdrop-blur-md p-6 shadow-2xl text-center space-y-4">
                  <div className="mx-auto w-12 h-12 rounded-2xl bg-amber-400/20 border border-amber-400/50 flex items-center justify-center text-amber-600 dark:text-amber-300">
                    <Crown className="w-6 h-6" aria-hidden="true" />
                  </div>

                  <div className="space-y-1.5">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                      <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Abonnement VIP Premium requis</span>
                    </div>
                    <h3 className="font-display text-lg font-bold text-slate-950 dark:text-white text-balance">
                      Détails du match masqués
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {lockReason ||
                        'Votre accès gratuit du jour est utilisé. Gratuit ouvert : 2 matchs Football + 1 match Basket chaque jour.'}
                    </p>
                  </div>

                  {accessQuota && (
                    <div className="rounded-xl bg-[#F4F8FF] dark:bg-[#071124] border border-blue-100 dark:border-blue-500/20 px-3.5 py-2.5 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200 flex items-center justify-center gap-3">
                      <span>
                        Football :{' '}
                        <strong className="text-blue-600 dark:text-sky-400">
                          {accessQuota.footballRemaining}/{accessQuota.footballLimit}
                        </strong>
                      </span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span>
                        Basket :{' '}
                        <strong className="text-sky-600 dark:text-sky-400">
                          {accessQuota.basketballRemaining}/{accessQuota.basketballLimit}
                        </strong>
                      </span>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={onRequireVip}
                    className="w-full min-h-[46px] px-5 py-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#120E04] text-sm font-bold flex items-center justify-center gap-2 transition-colors shadow-lg shadow-amber-500/20"
                  >
                    <Crown className="w-4 h-4" aria-hidden="true" />
                    <span>Passer à l&apos;Abonnement VIP Premium</span>
                  </button>

                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    15 000 FCFA / 30 jours · Analyse IA, Compos, Classements &amp; Stats illimités
                  </p>
                </div>
              </div>
            </div>
          )}

          {(isVip || accessState === 'allowed') && detailTab === 'compos' && (
            <MatchLineupsView
              homeTeam={match.O1 || 'Équipe 1'}
              awayTeam={match.O2 || 'Équipe 2'}
              intel={intel}
              loading={intelLoading}
              error={intelError}
              onRetry={() => void fetchMatchIntel(true)}
            />
          )}

          {(isVip || accessState === 'allowed') && detailTab === 'standings' && (
            <LeagueStandingsView
              intel={intel}
              loading={intelLoading}
              error={intelError}
              onRetry={(fresh) => void fetchMatchIntel(fresh)}
            />
          )}

          {(isVip || accessState === 'allowed') && detailTab === 'summary' && (
            <>
          {/* Quick Share & Export Action Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => void handleShare()}
              className="px-4 py-2.5 rounded-xl bg-blue-600 dark:bg-blue-500 hover:bg-blue-500 dark:hover:bg-blue-400 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors"
            >
              {sharedOk ? <Check className="w-4 h-4" aria-hidden="true" /> : <Share2 className="w-4 h-4" aria-hidden="true" />}
              <span>{sharedOk ? 'Copié / Partagé' : 'Partager'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadCard}
              className="px-4 py-2.5 rounded-xl bg-white dark:bg-[#0B172E] border border-blue-200 dark:border-blue-500/25 hover:border-blue-500/50 text-slate-900 dark:text-slate-100 text-xs font-bold flex items-center justify-center gap-2 transition-colors"
            >
              <Download className="w-4 h-4 text-blue-600 dark:text-sky-400" aria-hidden="true" />
              <span>Télécharger l&apos;image</span>
            </button>
          </div>

          {/* Match Overview Card */}
          <section className="border border-blue-100 dark:border-blue-500/20 rounded-2xl p-4 sm:p-5 bg-white dark:bg-[#0B172E] space-y-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-slate-600 dark:text-slate-400 font-semibold">
                <span>{match.SN?.trim() || 'Football'}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">ID #{match.I}</span>
              </div>
              <span className="font-mono tabular-nums font-bold text-blue-600 dark:text-sky-400">
                {formattedClockDetail}
                {!isUpcoming && clock.periodLabel ? ` · ${clock.periodLabel}` : ''}
                {isUpcoming && kickoff.relativeLabel ? ` · ${kickoff.relativeLabel}` : ''}
              </span>
            </div>

            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 sm:gap-5 pt-1">
              <div className="flex flex-col items-center gap-2 text-center min-w-0">
                <TeamLogo name={match.O1 || 'Équipe 1'} images={match.O1IMG} size="lg" />
                <div className="text-sm font-bold text-slate-900 dark:text-slate-100 leading-tight line-clamp-2">
                  {match.O1 || 'Équipe 1'}
                </div>
                {resolvedIso && (
                  <span className="text-[11px] font-mono text-blue-600 dark:text-sky-400 font-semibold">
                    {resolvedIso}
                  </span>
                )}
              </div>

              <div className="flex flex-col items-center gap-1.5 shrink-0">
                <div className="font-mono text-2xl sm:text-3xl font-bold tabular-nums text-slate-950 dark:text-white px-4 py-2 bg-[#F4F8FF] dark:bg-[#0F203D] border border-blue-200 dark:border-blue-500/25 rounded-xl">
                  {isUpcoming ? 'VS' : `${s1} – ${s2}`}
                </div>
              </div>

              <div className="flex flex-col items-center gap-2 text-center min-w-0">
                <TeamLogo name={match.O2 || 'Équipe 2'} images={match.O2IMG} size="lg" />
                <div className="text-sm font-bold text-slate-900 dark:text-slate-100 leading-tight line-clamp-2">
                  {match.O2 || 'Équipe 2'}
                </div>
                {resolvedIso && (
                  <span className="text-[11px] font-mono text-sky-600 dark:text-sky-400 font-semibold">
                    {resolvedIso}
                  </span>
                )}
              </div>
            </div>

            {!isUpcoming && periods.length > 0 && (
              <div className="pt-3 border-t border-blue-100 dark:border-blue-500/15 flex flex-wrap items-center justify-center gap-4 text-xs text-slate-600 dark:text-slate-300">
                {periods.map((p, pIdx) => (
                  <span key={`${p.Key}-${pIdx}`} className="font-mono tabular-nums">
                    {p.Value?.NF || `P${p.Key}`}: {p.Value?.S1 ?? 0} – {p.Value?.S2 ?? 0}
                  </span>
                ))}
              </div>
            )}

          </section>

          {/* Real-time Flashscore Form, Active Streaks & Head-to-Head */}
          {(flashscoreLoading || liveFlashscore) && (
            <section className="space-y-4">
              {flashscoreLoading && !liveFlashscore ? (
                <div className="border border-blue-100 dark:border-blue-500/20 rounded-2xl p-4 bg-white dark:bg-[#0B172E] space-y-3 animate-pulse">
                  <div className="h-3.5 w-48 rounded bg-blue-100 dark:bg-white/10" />
                  <div className="grid grid-cols-2 gap-3">
                    <div className="h-24 rounded-xl bg-[#F4F8FF] dark:bg-[#071124]" />
                    <div className="h-24 rounded-xl bg-[#F4F8FF] dark:bg-[#071124]" />
                  </div>
                </div>
              ) : (
                liveFlashscore && (
                  <>
                    {/* Stats des équipes FIFA Virtuel (1xBet & MelBet) */}
                    {liveFlashscore.fifaTeamStats &&
                      (liveFlashscore.fifaTeamStats.home || liveFlashscore.fifaTeamStats.away) && (() => {
                        const homeStat = liveFlashscore.fifaTeamStats.home;
                        const awayStat = liveFlashscore.fifaTeamStats.away;
                        const activeStat =
                          fifaStatsSide === 'home' ? (homeStat ?? awayStat) : (awayStat ?? homeStat);
                        if (!activeStat) return null;
                        const totalMatches = Math.max(1, activeStat.mj);
                        const winPct = Math.round((activeStat.wins / totalMatches) * 100);
                        const drawPct = Math.round((activeStat.draws / totalMatches) * 100);
                        const lossPct = Math.max(0, 100 - winPct - drawPct);

                        return (
                          <div className="border border-blue-100 dark:border-blue-500/20 rounded-2xl p-4 bg-white dark:bg-[#0B172E] space-y-3.5 shadow-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100 flex items-center gap-2">
                                <Trophy className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" aria-hidden="true" />
                                <span>Stats des équipes FIFA · 1xBet &amp; MelBet</span>
                              </h3>
                              <button
                                type="button"
                                onClick={() => setDetailTab('standings')}
                                className="text-[11px] font-bold text-blue-600 dark:text-sky-400 hover:underline"
                              >
                                Classement &amp; Matrice →
                              </button>
                            </div>

                            <div className="grid grid-cols-2 gap-2">
                              {[
                                { side: 'home' as const, stat: homeStat, fallback: match.O1 || liveFlashscore.homeTeam },
                                { side: 'away' as const, stat: awayStat, fallback: match.O2 || liveFlashscore.awayTeam },
                              ].map(({ side, stat, fallback }) => (
                                <button
                                  key={side}
                                  type="button"
                                  disabled={!stat}
                                  onClick={() => setFifaStatsSide(side)}
                                  className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 transition-colors ${
                                    fifaStatsSide === side
                                      ? 'border-blue-600 bg-blue-600/10 text-blue-700 dark:border-sky-400 dark:bg-blue-500/15 dark:text-sky-300'
                                      : 'border-blue-100 dark:border-white/10 bg-[#F4F8FF] dark:bg-[#071124] text-slate-700 dark:text-slate-300'
                                  }`}
                                >
                                  <span className="truncate">{stat?.team || fallback}</span>
                                  {stat && stat.rank > 0 && (
                                    <span className="font-mono text-[10px] opacity-80 shrink-0">
                                      #{stat.rank}
                                    </span>
                                  )}
                                </button>
                              ))}
                            </div>

                            <div className="rounded-xl p-3.5 bg-[#F4F8FF] dark:bg-[#071124] border border-blue-100 dark:border-blue-500/15 space-y-3">
                              <div className="h-2.5 rounded-full overflow-hidden flex bg-blue-100 dark:bg-[#0F203D]">
                                <div className="bg-blue-600 dark:bg-sky-400 h-full" style={{ width: `${winPct}%` }} />
                                <div className="bg-amber-400 h-full" style={{ width: `${drawPct}%` }} />
                                <div className="bg-rose-500 h-full" style={{ width: `${lossPct}%` }} />
                              </div>

                              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center font-mono tabular-nums">
                                <div className="p-2 rounded-lg bg-white dark:bg-[#0B172E] border border-blue-100 dark:border-white/10">
                                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Jeux</div>
                                  <div className="text-sm font-bold text-slate-950 dark:text-white">{activeStat.mj}</div>
                                </div>
                                <div className="p-2 rounded-lg bg-white dark:bg-[#0B172E] border border-blue-500/25">
                                  <div className="text-[10px] text-blue-600 dark:text-sky-400">Victoires</div>
                                  <div className="text-sm font-bold text-blue-700 dark:text-sky-400">{activeStat.wins}</div>
                                </div>
                                <div className="p-2 rounded-lg bg-white dark:bg-[#0B172E] border border-amber-400/25">
                                  <div className="text-[10px] text-amber-600 dark:text-amber-400">Nuls</div>
                                  <div className="text-sm font-bold text-amber-600 dark:text-amber-300">{activeStat.draws}</div>
                                </div>
                                <div className="p-2 rounded-lg bg-white dark:bg-[#0B172E] border border-rose-500/25">
                                  <div className="text-[10px] text-rose-600 dark:text-rose-400">Défaites</div>
                                  <div className="text-sm font-bold text-rose-600 dark:text-rose-400">{activeStat.losses}</div>
                                </div>
                                <div className="p-2 rounded-lg bg-white dark:bg-[#0B172E] border border-blue-100 dark:border-white/10">
                                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Points</div>
                                  <div className="text-sm font-bold text-slate-950 dark:text-white">{activeStat.pts}</div>
                                </div>
                                <div className="p-2 rounded-lg bg-white dark:bg-[#0B172E] border border-blue-100 dark:border-white/10">
                                  <div className="text-[10px] text-slate-500 dark:text-slate-400">DB</div>
                                  <div className="text-sm font-bold text-slate-950 dark:text-white">
                                    {activeStat.goalsFor}-{activeStat.goalsAgainst}
                                  </div>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                                <span>Taux victoire : <strong className="text-blue-700 dark:text-sky-400">{activeStat.winRatePct}%</strong></span>
                                <span>Moy. buts : <strong>{activeStat.avgGoalsFor}</strong> pour · <strong>{activeStat.avgGoalsAgainst}</strong> contre</span>
                              </div>
                            </div>
                          </div>
                        );
                      })()}

                    {/* Forme en temps réel & 5 / 10 derniers matchs par équipe */}
                    {(liveFlashscore.homeRecentMatches.length > 0 ||
                      liveFlashscore.awayRecentMatches.length > 0 ||
                      liveFlashscore.homeForm5 ||
                      liveFlashscore.awayForm5) && (
                      <div className="border border-blue-100 dark:border-blue-500/20 rounded-2xl p-4 bg-white dark:bg-[#0B172E] space-y-3 shadow-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100 flex items-center gap-2">
                            <TrendingUp className="w-3.5 h-3.5 text-blue-600 dark:text-sky-400" aria-hidden="true" />
                            <span>
                              {liveFlashscore.isFifaVirtual
                                ? 'Forme FIFA Temps Réel · 1xBet & MelBet'
                                : 'Forme en temps réel · Flashscore'}
                            </span>
                          </h3>
                          <div className="flex items-center gap-2">
                            <div className="inline-flex rounded-lg border border-blue-100 dark:border-white/10 bg-[#F4F8FF] dark:bg-[#071124] p-0.5">
                              {([5, 10] as const).map((cnt) => (
                                <button
                                  key={cnt}
                                  type="button"
                                  onClick={() => setFormCount(cnt)}
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold transition-colors ${
                                    formCount === cnt
                                      ? 'bg-blue-600 dark:bg-blue-500 text-white'
                                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                                  }`}
                                >
                                  {cnt}M
                                </button>
                              ))}
                            </div>
                            {liveFlashscore.leagueName && (
                              <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[160px]">
                                {liveFlashscore.leagueName}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {[
                            {
                              side: 'home' as const,
                              name: match.O1 || liveFlashscore.homeTeam,
                              formStr:
                                (formCount === 10 ? liveFlashscore.homeForm10 : liveFlashscore.homeForm5) ||
                                liveFlashscore.homeForm5,
                              recent: liveFlashscore.homeRecentMatches.slice(0, formCount),
                              snap: liveFlashscore.homeSnapshot,
                              pts10: liveFlashscore.homeForm10Pts,
                              accent: 'text-blue-700 dark:text-sky-400',
                            },
                            {
                              side: 'away' as const,
                              name: match.O2 || liveFlashscore.awayTeam,
                              formStr:
                                (formCount === 10 ? liveFlashscore.awayForm10 : liveFlashscore.awayForm5) ||
                                liveFlashscore.awayForm5,
                              recent: liveFlashscore.awayRecentMatches.slice(0, formCount),
                              snap: liveFlashscore.awaySnapshot,
                              pts10: liveFlashscore.awayForm10Pts,
                              accent: 'text-sky-700 dark:text-sky-300',
                            },
                          ].map(({ side, name, formStr, recent, snap, pts10, accent }) => {
                            const tokens = formStr
                              .toUpperCase()
                              .replace(/[^VNDWDL]/g, '')
                              .slice(0, formCount)
                              .split('');
                            return (
                              <div
                                key={side}
                                className="rounded-xl p-3 bg-[#F4F8FF] dark:bg-[#071124] border border-blue-100 dark:border-blue-500/15 space-y-2.5"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className={`text-xs font-bold truncate ${accent}`}>{name}</span>
                                  {snap && snap.rank > 0 ? (
                                    <span className="font-mono text-[11px] font-bold tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                                      #{snap.rank} · {snap.pts} pts
                                    </span>
                                  ) : (
                                    <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                                      {pts10} pts / 10J
                                    </span>
                                  )}
                                </div>

                                {tokens.length > 0 && (
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-1">
                                      {tokens.map((ch, idx) => {
                                        const mapped = ch === 'W' ? 'V' : ch === 'L' ? 'D' : ch === 'V' || ch === 'N' || ch === 'D' ? ch : 'N';
                                        const tone =
                                          mapped === 'V'
                                            ? 'bg-blue-600 text-white'
                                            : mapped === 'D'
                                              ? 'bg-rose-600 text-white'
                                              : 'bg-amber-500 text-slate-950';
                                        return (
                                          <span
                                            key={idx}
                                            className="w-[18px] h-[18px] rounded-[4px] inline-flex items-center justify-center font-mono text-[9px] font-bold leading-none shrink-0"
                                            style={undefined}
                                          >
                                            <span className={`w-full h-full rounded-[4px] inline-flex items-center justify-center ${tone}`}>
                                              {mapped}
                                            </span>
                                          </span>
                                        );
                                      })}
                                    </div>
                                    {snap && snap.mj > 0 && (
                                      <span className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                                        {snap.mj} MJ · {snap.goalsFor}:{snap.goalsAgainst}
                                      </span>
                                    )}
                                  </div>
                                )}

                                {recent.length > 0 && (
                                  <div className="divide-y divide-blue-100/80 dark:divide-white/5 pt-1">
                                    {recent.map((rm, idx) => {
                                      const opponent = rm.isHome ? rm.awayTeam : rm.homeTeam;
                                      const badgeTone =
                                        rm.outcome === 'V'
                                          ? 'bg-blue-600 text-white'
                                          : rm.outcome === 'D'
                                            ? 'bg-rose-600 text-white'
                                            : 'bg-slate-400 dark:bg-slate-600 text-white';
                                      return (
                                        <div
                                          key={`${rm.date}-${idx}`}
                                          className="py-1.5 flex items-center justify-between gap-2 text-[11px]"
                                        >
                                          <span className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                                            {rm.shortDate}
                                          </span>
                                          <span className="text-slate-700 dark:text-slate-200 truncate flex-1">
                                            {rm.isHome ? 'vs' : '@'} {opponent}
                                          </span>
                                          <div className="flex items-center gap-1.5 shrink-0">
                                            <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                                              {rm.score.replace(/\s+/g, '')}
                                            </span>
                                            <span
                                              className={`w-4 h-4 rounded-[4px] inline-flex items-center justify-center font-mono text-[9px] font-bold ${badgeTone}`}
                                            >
                                              {rm.outcome}
                                            </span>
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Séries en cours */}
                    {liveFlashscore.activeStreaks.length > 0 && (
                      <div className="border border-blue-100 dark:border-blue-500/20 rounded-2xl bg-white dark:bg-[#0B172E] divide-y divide-blue-100 dark:divide-white/10 overflow-hidden shadow-xs">
                        {liveFlashscore.activeStreaks.map((st, idx) => {
                          const boxTone =
                            st.tone === 'h2h'
                              ? 'text-amber-600 dark:text-amber-400 border-amber-400/40 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10'
                              : st.tone === 'home'
                                ? 'text-sky-600 dark:text-sky-400 border-sky-400/40 dark:border-sky-500/30 bg-sky-50 dark:bg-sky-500/10'
                                : 'text-blue-600 dark:text-sky-400 border-blue-400/40 dark:border-blue-500/30 bg-blue-50 dark:bg-blue-500/10';
                          return (
                            <div key={idx} className="px-4 py-3 flex items-center gap-3.5">
                              <div
                                className={`w-9 h-9 rounded-xl border font-mono text-sm font-bold italic tabular-nums flex items-center justify-center shrink-0 ${boxTone}`}
                              >
                                {st.value}
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="text-xs sm:text-[13px] font-bold text-slate-900 dark:text-slate-100 leading-snug">
                                  {st.title}
                                </p>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                  {st.subtitle}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Séries Corners & Cartons jaunes (format séries Sofascore · source réelle Flashscore) */}
                    {liveFlashscore.cornersCardsAnalysis && (
                      <div className="border border-blue-100 dark:border-blue-500/20 rounded-2xl bg-white dark:bg-[#0B172E] p-4 space-y-3.5 shadow-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-xs font-extrabold italic uppercase tracking-wider text-slate-900 dark:text-white">
                            Séries Corners &amp; Cartons jaunes
                          </h3>
                          <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {liveFlashscore.cornersCardsAnalysis.source} · {liveFlashscore.cornersCardsAnalysis.homeSample}/{liveFlashscore.cornersCardsAnalysis.awaySample}M
                          </span>
                        </div>

                        {/* Séries d'équipe */}
                        {(liveFlashscore.cornersCardsAnalysis.homeStreaks.length > 0 ||
                          liveFlashscore.cornersCardsAnalysis.awayStreaks.length > 0) && (
                          <div className="space-y-1.5">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              Séries d&apos;équipe
                            </div>
                            <div className="divide-y divide-blue-100 dark:divide-white/10 rounded-xl border border-blue-100 dark:border-white/10 bg-[#F4F8FF] dark:bg-[#071124] overflow-hidden">
                              {[
                                ...liveFlashscore.cornersCardsAnalysis.homeStreaks,
                                ...liveFlashscore.cornersCardsAnalysis.awayStreaks,
                              ].map((st, idx) => (
                                <div
                                  key={`team-cc-${idx}`}
                                  className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                                >
                                  <span className="font-semibold text-slate-700 dark:text-slate-300 truncate max-w-[38%]">
                                    {st.teamLabel}
                                  </span>
                                  <span className="font-bold text-slate-900 dark:text-white text-center flex-1">
                                    {st.label}
                                  </span>
                                  <span className="font-mono font-bold tabular-nums text-blue-700 dark:text-sky-400 shrink-0">
                                    {st.hits}/{st.total}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Séries de face à face */}
                        {liveFlashscore.cornersCardsAnalysis.h2hStreaks.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              Séries de face à face
                            </div>
                            <div className="divide-y divide-amber-200/70 dark:divide-amber-500/20 rounded-xl border border-amber-200/80 dark:border-amber-500/25 bg-amber-50/50 dark:bg-amber-500/5 overflow-hidden">
                              {liveFlashscore.cornersCardsAnalysis.h2hStreaks.map((st, idx) => (
                                <div
                                  key={`h2h-cc-${idx}`}
                                  className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                                >
                                  <span className="font-semibold text-amber-800 dark:text-amber-300 shrink-0">
                                    H2H
                                  </span>
                                  <span className="font-bold text-slate-900 dark:text-white text-center flex-1">
                                    {st.label}
                                  </span>
                                  <span className="font-mono font-bold tabular-nums text-amber-700 dark:text-amber-300 shrink-0">
                                    {st.hits}/{st.total}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Moyennes réelles par match */}
                        <div className="grid grid-cols-3 gap-2 pt-0.5 text-center">
                          <div className="rounded-xl border border-blue-100 dark:border-white/10 bg-[#F4F8FF] dark:bg-[#071124] p-2">
                            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 truncate">
                              {liveFlashscore.homeTeam}
                            </div>
                            <div className="font-mono text-[11px] font-bold tabular-nums text-slate-900 dark:text-white mt-1">
                              {liveFlashscore.cornersCardsAnalysis.homeAvg.avgTotalCorners} crn
                            </div>
                            <div className="font-mono text-[10px] tabular-nums text-amber-700 dark:text-amber-400">
                              {liveFlashscore.cornersCardsAnalysis.homeAvg.avgTotalYellowCards} cj · {liveFlashscore.cornersCardsAnalysis.homeAvg.avgTotalFouls} fts
                            </div>
                          </div>
                          <div className="rounded-xl border border-blue-100 dark:border-white/10 bg-[#F4F8FF] dark:bg-[#071124] p-2">
                            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 truncate">
                              H2H ({liveFlashscore.cornersCardsAnalysis.h2hSample}M)
                            </div>
                            <div className="font-mono text-[11px] font-bold tabular-nums text-slate-900 dark:text-white mt-1">
                              {liveFlashscore.cornersCardsAnalysis.h2hAvg.avgTotalCorners > 0
                                ? `${liveFlashscore.cornersCardsAnalysis.h2hAvg.avgTotalCorners} crn`
                                : '—'}
                            </div>
                            <div className="font-mono text-[10px] tabular-nums text-amber-700 dark:text-amber-400">
                              {liveFlashscore.cornersCardsAnalysis.h2hAvg.avgTotalYellowCards > 0
                                ? `${liveFlashscore.cornersCardsAnalysis.h2hAvg.avgTotalYellowCards} cj`
                                : '—'}
                              {liveFlashscore.cornersCardsAnalysis.h2hAvg.avgTotalFouls > 0
                                ? ` · ${liveFlashscore.cornersCardsAnalysis.h2hAvg.avgTotalFouls} fts`
                                : ''}
                            </div>
                          </div>
                          <div className="rounded-xl border border-blue-100 dark:border-white/10 bg-[#F4F8FF] dark:bg-[#071124] p-2">
                            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 truncate">
                              {liveFlashscore.awayTeam}
                            </div>
                            <div className="font-mono text-[11px] font-bold tabular-nums text-slate-900 dark:text-white mt-1">
                              {liveFlashscore.cornersCardsAnalysis.awayAvg.avgTotalCorners} crn
                            </div>
                            <div className="font-mono text-[10px] tabular-nums text-amber-700 dark:text-amber-400">
                              {liveFlashscore.cornersCardsAnalysis.awayAvg.avgTotalYellowCards} cj · {liveFlashscore.cornersCardsAnalysis.awayAvg.avgTotalFouls} fts
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* TÊTES-À-TÊTES */}
                    {liveFlashscore.headToHead.length > 0 && (
                      <div className="border border-blue-100 dark:border-blue-500/20 rounded-2xl p-4 bg-white dark:bg-[#0B172E] space-y-3 shadow-xs">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-xs font-extrabold italic uppercase tracking-wider text-slate-900 dark:text-white">
                            Têtes-à-Têtes
                          </h3>
                          <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {liveFlashscore.isFifaVirtual ? '1xBet · MelBet FIFA' : 'Flashscore'} · {liveFlashscore.h2hTotals.total} matchs
                          </span>
                        </div>

                        <div className="divide-y divide-blue-100 dark:divide-white/10">
                          {liveFlashscore.headToHead.slice(0, 5).map((h, idx) => {
                            const badgeStyle =
                              h.badgeForHome === 'V'
                                ? 'text-blue-700 dark:text-sky-400 border-blue-500/40 bg-blue-500/10'
                                : h.badgeForHome === 'D'
                                  ? 'text-rose-700 dark:text-rose-400 border-rose-500/40 bg-rose-500/10'
                                  : 'text-slate-700 dark:text-slate-300 border-slate-300 dark:border-white/15 bg-slate-100 dark:bg-white/5';
                            return (
                              <div
                                key={`${h.date}-${idx}`}
                                className="py-2.5 flex items-center justify-between gap-2 text-xs"
                              >
                                <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 w-16 shrink-0 truncate">
                                  {h.shortDate}
                                </span>
                                <span className="font-semibold text-slate-900 dark:text-slate-100 truncate flex-1">
                                  {h.homeTeam} — {h.awayTeam}
                                </span>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="font-mono font-bold tabular-nums text-slate-950 dark:text-white">
                                    {h.score.replace(/\s+/g, '')}
                                  </span>
                                  <span
                                    className={`w-6 h-5 rounded-md border font-mono text-[10px] font-bold italic inline-flex items-center justify-center ${badgeStyle}`}
                                  >
                                    {h.badgeForHome}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        <div className="grid grid-cols-3 gap-2 pt-1">
                          <div className="rounded-xl border border-blue-100 dark:border-white/10 bg-[#F4F8FF] dark:bg-[#071124] py-2.5 px-2 text-center">
                            <div className="font-mono text-base font-extrabold italic tabular-nums text-blue-600 dark:text-sky-400">
                              {liveFlashscore.h2hTotals.homeWins}
                            </div>
                            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400 truncate mt-0.5">
                              {match.O1 || liveFlashscore.homeTeam}
                            </div>
                          </div>
                          <div className="rounded-xl border border-blue-100 dark:border-white/10 bg-[#F4F8FF] dark:bg-[#071124] py-2.5 px-2 text-center">
                            <div className="font-mono text-base font-extrabold italic tabular-nums text-slate-900 dark:text-slate-100">
                              {liveFlashscore.h2hTotals.draws}
                            </div>
                            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400 mt-0.5">
                              Nuls
                            </div>
                          </div>
                          <div className="rounded-xl border border-blue-100 dark:border-white/10 bg-[#F4F8FF] dark:bg-[#071124] py-2.5 px-2 text-center">
                            <div className="font-mono text-base font-extrabold italic tabular-nums text-slate-900 dark:text-slate-100">
                              {liveFlashscore.h2hTotals.awayWins}
                            </div>
                            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400 truncate mt-0.5">
                              {match.O2 || liveFlashscore.awayTeam}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                )
              )}
            </section>
          )}

          {/* AI Analysis Trigger & Scenarios */}
          <section className="border border-blue-100 dark:border-blue-500/20 rounded-2xl p-4 sm:p-5 bg-white dark:bg-[#0B172E] space-y-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-500 dark:text-amber-400 shrink-0" aria-hidden="true" />
                  <span>
                    {mode === 'live'
                      ? 'Prédiction Gold · Live Analyse'
                      : 'Prédiction Gold · Prédire ce match'}
                  </span>
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  {mode === 'live'
                    ? 'Live Analyse temps réel (minute, score, élan, prochain but & confiance par marché)'
                    : isVip
                      ? 'GOLD actif : buteurs, passeurs, Sigma radar, momentum, zones, absences et météo IA'
                      : 'Scénarios tactiques, scores estimés et stats avancées en quelques secondes'}
                </p>
              </div>
              {!aiLoading && (
                <button
                  type="button"
                  onClick={() => void runAiAnalysis(Boolean(analysis && mode === 'live'))}
                  className="px-4 py-2 text-xs font-bold rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors whitespace-nowrap shrink-0"
                >
                  {analysis
                    ? mode === 'live'
                      ? 'Actualiser Live Analyse'
                      : 'Actualiser la prédiction'
                    : mode === 'live'
                      ? 'Lancer Live Analyse'
                      : 'Lancer la prédiction'}
                </button>
              )}
            </div>

            {/* Multi-engine AI selector (IA Gratuit / Gemini / Claude / ChatGPT) */}
            <div className="space-y-1.5">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {aiEngines.map((eng) => {
                  const isActive = selectedEngine === eng.id;
                  return (
                    <button
                      key={eng.id}
                      type="button"
                      onClick={() => handleSelectEngine(eng.id)}
                      className={`px-2.5 py-2 rounded-xl border text-left transition-colors ${
                        isActive
                          ? 'bg-blue-600/10 dark:bg-blue-500/20 border-blue-500/70 dark:border-sky-400/70 text-blue-700 dark:text-sky-200'
                          : 'bg-[#F4F8FF] dark:bg-[#071124] border-blue-100 dark:border-white/10 text-slate-700 dark:text-slate-300 hover:border-blue-300 dark:hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-[11px] font-bold truncate">{eng.shortLabel}</span>
                        <span
                          className={`text-[9px] font-semibold uppercase tracking-wide shrink-0 ${
                            eng.configured
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {eng.configured ? 'Actif' : 'Clé'}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {eng.isFreeTier ? 'Gratuit' : eng.configured ? eng.modelLabel : 'Non activé'}
                      </div>
                    </button>
                  );
                })}
              </div>
              {activeEngineInfo && !activeEngineInfo.configured && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 pt-0.5">
                  <p className="text-[11px] text-amber-700 dark:text-amber-300/90">
                    {activeEngineInfo.description}
                  </p>
                  {activeEngineInfo.id !== 'auto' &&
                    aiEngines.some((e) => e.id === 'auto' && e.configured) && (
                      <button
                        type="button"
                        onClick={() => handleSelectEngine('auto')}
                        className="text-[11px] font-semibold text-blue-600 dark:text-sky-400 hover:underline whitespace-nowrap"
                      >
                        Utiliser IA Gratuit (Actif)
                      </button>
                    )}
                </div>
              )}
            </div>

            {aiLoading && (
              <div className="py-8 flex flex-col items-center justify-center gap-2.5 text-xs text-slate-600 dark:text-slate-300 text-center">
                <Loader2 className="w-5 h-5 animate-spin text-amber-500 dark:text-amber-400" aria-hidden="true" />
                <span>
                  Analyse {activeEngineInfo?.shortLabel || 'IA'} en cours : Prédiction Gold, Sigma Radar, buteurs, H2H et Value…
                </span>
              </div>
            )}

            {aiError && (
              <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 space-y-2.5">
                <p>{aiError}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void runAiAnalysis()}
                    className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 dark:bg-blue-500 text-white hover:bg-blue-500 dark:hover:bg-blue-400"
                  >
                    Réessayer l&apos;analyse
                  </button>
                  {quotaExceeded && (
                    <button
                      type="button"
                      onClick={onRequireVip}
                      className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-amber-400 text-[#120E04] hover:bg-amber-300"
                    >
                      Passer à VIP Premium
                    </button>
                  )}
                </div>
              </div>
            )}

            {!analysis && !aiLoading && !aiError && (
              <div className="p-4 rounded-xl bg-[#F4F8FF] dark:bg-[#071124] border border-amber-400/35 dark:border-amber-500/25 space-y-3">
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  Aucune analyse lancée automatiquement. Choisissez votre moteur IA puis cliquez sur{' '}
                  <strong className="text-slate-900 dark:text-slate-100">
                    {mode === 'live' ? 'Lancer Live Analyse' : 'Lancer la prédiction'}
                  </strong>
                  .
                </p>
                <button
                  type="button"
                  onClick={() => setShowDetailsInfo((v) => !v)}
                  className="w-full flex items-center justify-between gap-2 text-xs font-bold text-slate-900 dark:text-amber-200"
                >
                  <span>Voir la Prédiction Gold · Ce que contient le modèle (15 modules)</span>
                  {showDetailsInfo ? (
                    <ChevronUp className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                  )}
                </button>
                {showDetailsInfo && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-[11px] text-slate-600 dark:text-slate-300">
                    <div><strong className="text-slate-900 dark:text-slate-100">Buteurs estimés :</strong> Joueurs susceptibles de marquer.</div>
                    <div><strong className="text-slate-900 dark:text-slate-100">Passeurs estimés :</strong> Délivreurs de passes décisives.</div>
                    <div><strong className="text-slate-900 dark:text-slate-100">Score à la mi-temps :</strong> Meneur et score estimé à la pause.</div>
                    <div><strong className="text-slate-900 dark:text-slate-100">Tirs &amp; tirs cadrés :</strong> Volume estimé par équipe.</div>
                    <div><strong className="text-slate-900 dark:text-slate-100">But tête &amp; coup franc :</strong> Probabilité aérienne et CPA.</div>
                    <div><strong className="text-slate-900 dark:text-slate-100">Projection des buts :</strong> Over 0.5 → 3.5 et BTTS.</div>
                    <div><strong className="text-slate-900 dark:text-slate-100">Sigma Radar &amp; forces :</strong> Radar 6 axes &amp; notes IA.</div>
                    <div><strong className="text-slate-900 dark:text-slate-100">Scores alternatifs :</strong> 2 scénarios avec probabilité.</div>
                    <div><strong className="text-slate-900 dark:text-slate-100">Courbe de momentum :</strong> Domination minute par minute.</div>
                    <div><strong className="text-slate-900 dark:text-slate-100">Zones d&apos;action :</strong> Danger ailes vs axe par équipe.</div>
                    <div><strong className="text-slate-900 dark:text-slate-100">Duel clé &amp; facteurs X :</strong> Face-à-face décisif.</div>
                    <div><strong className="text-slate-900 dark:text-slate-100">Impact des absences :</strong> Blessés et suspendus.</div>
                    <div><strong className="text-slate-900 dark:text-slate-100">Style &amp; tempo :</strong> Pressing et jeu direct.</div>
                    <div><strong className="text-slate-900 dark:text-slate-100">Angle parieur &amp; météo IA :</strong> Value, confiance &amp; conditions.</div>
                  </div>
                )}
              </div>
            )}

            {analysis && !aiLoading && (
              <div className="space-y-5 pt-1">
                {/* Scénario #1 Card (Bronze-Gold VIP Styling) */}
                <div className="rounded-2xl border border-amber-400/50 dark:border-amber-500/35 bg-amber-50/70 dark:bg-gradient-to-br dark:from-[#211A0A] dark:to-[#110E07] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-amber-700 dark:text-amber-300">
                      <Target className="w-4 h-4" aria-hidden="true" />
                      <span>Scénario #1 · Le plus estimé</span>
                    </div>
                    <div className="flex items-center gap-2.5 flex-wrap justify-end">
                      {analysis.aiEngineLabel && (
                        <span className="text-[10px] font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                          {analysis.aiEngineLabel}
                          {typeof analysis.aiLatencyMs === 'number' && analysis.aiLatencyMs > 0
                            ? ` · ${(analysis.aiLatencyMs / 1000).toFixed(1)}s`
                            : ''}
                        </span>
                      )}
                      <span className="font-mono text-xs font-bold tabular-nums text-amber-700 dark:text-amber-200">
                        {analysis.oneXTwoPick}
                      </span>
                    </div>
                  </div>

                  {analysis.scenarioTitle && (
                    <div className="text-sm font-bold text-slate-950 dark:text-white">
                      {analysis.scenarioTitle}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="p-2.5 rounded-xl bg-white dark:bg-[#0B172E] border border-amber-300/60 dark:border-amber-500/20">
                      <div className="text-[10px] text-amber-700 dark:text-amber-400 font-semibold uppercase tracking-wide">
                        Score Final
                      </div>
                      <div className="font-mono text-lg font-bold tabular-nums text-slate-950 dark:text-white mt-0.5">
                        {analysis.finalExactScore}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-white dark:bg-[#0B172E] border border-blue-400/40 dark:border-blue-500/25">
                      <div className="text-[10px] text-blue-600 dark:text-sky-400 font-semibold uppercase tracking-wide">
                        1ère Mi-temps
                      </div>
                      <div className="font-mono text-lg font-bold tabular-nums text-slate-950 dark:text-white mt-0.5">
                        {analysis.firstHalfExactScore}
                      </div>
                    </div>
                  </div>
                </div>

                {/* 2 Scores Possibles & MT-FIN 1 Possible */}
                {(Array.isArray(analysis.possibleScores) && analysis.possibleScores.length > 0 || analysis.mtFinPossible) && (
                  <div className="space-y-3">
                    {Array.isArray(analysis.possibleScores) && analysis.possibleScores.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {analysis.possibleScores.slice(0, 2).map((item, idx) => {
                          const conf = clampPct(item.confidence, 0, 100);
                          return (
                            <div
                              key={`${item.score}-${idx}`}
                              className="p-3.5 rounded-xl bg-[#F4F8FF] dark:bg-[#071124] border border-blue-100 dark:border-blue-500/15 space-y-2.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                                  Score Possible #{idx + 1} · {item.score}
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-blue-500/15 font-mono text-xs font-bold tabular-nums text-blue-700 dark:text-sky-400 shrink-0">
                                  {conf} %
                                </span>
                              </div>
                              <div className="h-2 rounded-full bg-blue-100 dark:bg-[#0F203D] overflow-hidden">
                                <div
                                  className="h-full bg-blue-600 dark:bg-sky-400 rounded-full transition-all duration-500"
                                  style={{ width: `${conf}%` }}
                                />
                              </div>
                              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                <span className="truncate">{item.note || 'Confiance modèle exact'}</span>
                                <span className="font-mono font-bold text-slate-900 dark:text-white shrink-0">
                                  {item.score}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {analysis.mtFinPossible && (
                      <div className="p-3.5 rounded-xl bg-[#F4F8FF] dark:bg-[#071124] border border-amber-400/35 dark:border-amber-500/25 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                            MT-FIN 1 Possible · {analysis.mtFinPossible.pick}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-blue-500/15 font-mono text-xs font-bold tabular-nums text-blue-700 dark:text-sky-400 shrink-0">
                            {clampPct(analysis.mtFinPossible.confidence, 0, 100)} %
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-blue-100 dark:bg-[#0F203D] overflow-hidden">
                          <div
                            className="h-full bg-blue-600 dark:bg-sky-400 rounded-full transition-all duration-500"
                            style={{ width: `${clampPct(analysis.mtFinPossible.confidence, 0, 100)}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span>Confiance Mi-Temps / Fin de match</span>
                          <span className="font-mono font-bold tabular-nums text-amber-700 dark:text-amber-300 shrink-0">
                            {analysis.mtFinPossible.scorePair}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Narrative Analysis & AI Confidence Bar */}
                <div className="space-y-3">
                  <p className="text-xs sm:text-[13px] leading-relaxed text-slate-900 dark:text-slate-100">
                    {analysis.summary}
                  </p>

                  {Array.isArray(analysis.keyFactors) && analysis.keyFactors.length > 0 && (
                    <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 list-disc pl-4">
                      {analysis.keyFactors.map((factor, i) => (
                        <li key={i}>{factor}</li>
                      ))}
                    </ul>
                  )}

                  <div className="p-3.5 rounded-xl bg-[#F4F8FF] dark:bg-[#071124] border border-blue-100 dark:border-blue-500/15 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                        Confiance de l&apos;IA · {analysis.riskLevel}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-blue-500/15 font-mono font-bold tabular-nums text-blue-700 dark:text-sky-400">
                        {clampPct(analysis.confidence, 0, 100)} %
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-blue-100 dark:bg-[#0F203D] overflow-hidden">
                      <div
                        className="h-full bg-blue-600 dark:bg-sky-400 rounded-full transition-all duration-500"
                        style={{ width: `${clampPct(analysis.confidence, 0, 100)}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Niveau de confiance basé sur la qualité des données disponibles</span>
                      {onSaveToHistory && (
                        <button
                          type="button"
                          disabled={savedOk}
                          onClick={() => {
                            void onSaveToHistory(match, analysis).then(() => setSavedOk(true));
                          }}
                          className="inline-flex items-center gap-1 font-bold text-blue-600 dark:text-sky-400 hover:underline disabled:opacity-60 shrink-0"
                        >
                          {savedOk ? (
                            <>
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Suivi actif</span>
                            </>
                          ) : (
                            <>
                              <BookmarkPlus className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Suivre</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Live Analyse Temps Réel */}
                {mode === 'live' && (() => {
                  const liveInfo = analysis.liveAnalysis;
                  const liveMin = liveInfo?.matchMinute || formattedClockDetail || 'En direct';
                  const liveScore = liveInfo?.currentScore || `${s1} - ${s2}`;
                  const liveLeader =
                    liveInfo?.momentumLeader ||
                    (probs.p1 >= probs.p2 ? match.O1 || 'Équipe 1' : match.O2 || 'Équipe 2');
                  const nextGoalConf = clampPct(
                    liveInfo?.nextGoalConfidence ?? Math.max(52, analysis.confidence),
                    40,
                    96
                  );
                  const highlights =
                    liveInfo?.liveStatsHighlights && liveInfo.liveStatsHighlights.length > 0
                      ? liveInfo.liveStatsHighlights
                      : stats
                          .filter((s) => !/xg|expected\s*goals|possession/i.test(s.N || ''))
                          .slice(0, 4)
                          .map((s) => `${s.N} : ${s.S1} – ${s.S2}`);

                  return (
                    <div className="rounded-2xl border border-blue-500/40 dark:border-sky-400/35 bg-blue-50/70 dark:bg-gradient-to-br dark:from-[#0B1D3D] dark:to-[#071124] p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-bold text-blue-700 dark:text-sky-400">
                          <span className="relative flex h-2.5 w-2.5">
                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-500 opacity-75" />
                            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-blue-600 dark:bg-sky-400" />
                          </span>
                          <Radio className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>LIVE ANALYSE · TEMPS RÉEL</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded-md bg-white dark:bg-[#0B172E] border border-blue-400/30 font-mono text-[11px] font-bold tabular-nums text-slate-900 dark:text-white">
                            {liveMin} · {liveScore}
                          </span>
                          <button
                            type="button"
                            onClick={() => void runAiAnalysis(true)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 dark:bg-blue-500 text-white text-[11px] font-bold hover:opacity-90 transition-opacity"
                          >
                            <RefreshCw className="w-3 h-3" aria-hidden="true" />
                            <span>Actualiser</span>
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div className="p-3 rounded-xl bg-white dark:bg-[#0B172E] border border-blue-100 dark:border-blue-500/20 space-y-1">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            Dynamique / Élan Live
                          </div>
                          <div className="text-xs font-bold text-blue-700 dark:text-sky-400">
                            {liveLeader}
                          </div>
                          <p className="text-[11px] text-slate-700 dark:text-slate-300 leading-snug">
                            {liveInfo?.liveVerdict || analysis.summary}
                          </p>
                        </div>

                        <div className="p-3 rounded-xl bg-white dark:bg-[#0B172E] border border-blue-100 dark:border-blue-500/20 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              Prochain But / Période Clé
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-blue-500/15 font-mono text-[11px] font-bold tabular-nums text-blue-700 dark:text-sky-400">
                              {nextGoalConf}%
                            </span>
                          </div>
                          <div className="text-xs font-bold text-slate-950 dark:text-white">
                            {liveInfo?.nextGoalTiming || 'Fenêtre offensive en cours'}
                          </div>
                          <div className="h-2 rounded-full bg-blue-100 dark:bg-[#0F203D] overflow-hidden">
                            <div
                              className="h-full bg-blue-600 dark:bg-sky-400 rounded-full transition-all duration-500"
                              style={{ width: `${nextGoalConf}%` }}
                            />
                          </div>
                        </div>
                      </div>

                      <div className="p-3 rounded-xl bg-white dark:bg-[#0B172E] border border-amber-400/35 dark:border-amber-500/25 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-600 dark:text-slate-300">
                          Lecture Live recommandée :
                        </span>
                        <span className="font-bold text-blue-700 dark:text-sky-400">
                          {liveInfo?.liveActionAdvice || `${analysis.oneXTwoPick} · ${analysis.totalGoalsPick}`}
                        </span>
                      </div>

                      {highlights.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {highlights.map((hl, i) => (
                            <span
                              key={i}
                              className="px-2.5 py-1 rounded-lg bg-white/90 dark:bg-[#0B172E] border border-blue-100 dark:border-blue-500/20 text-[11px] font-mono text-slate-700 dark:text-slate-200"
                            >
                              {hl}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Analyse factuelle et nuancée + Évaluation complète des risques */}
                <RiskAssessmentSection
                  analysis={analysis}
                  hasLiveStats={stats.length > 0}
                  hasFlashscore={Boolean(liveFlashscore)}
                />

                {/* Module 1: Team Offensive Projections & Half-Time Split */}
                <div className="space-y-2.5 pt-2 border-t border-blue-100 dark:border-blue-500/15">
                  <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <TrendingUp className="w-3.5 h-3.5 text-blue-600 dark:text-sky-400" aria-hidden="true" />
                    <span>Projection des Buts &amp; Occasions</span>
                  </h4>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-3 rounded-xl bg-[#F4F8FF] dark:bg-[#071124] border border-blue-300/70 dark:border-blue-500/30 space-y-2">
                      <div className="text-xs font-bold text-blue-700 dark:text-sky-400 truncate">
                        {match.O1 || 'Équipe 1'}
                      </div>
                      <div className="flex items-baseline justify-between text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        <span>Tirs / Occasions</span>
                        <span className="font-semibold">
                          {analysis.homeShotsEst ?? Math.max(5, Math.round(probs.p1 / 4))} /{' '}
                          {analysis.homeBigChancesEst ?? Math.max(1, Math.round(probs.p1 / 22))}
                        </span>
                      </div>
                      <div className="space-y-1">
                        <div className="flex justify-between text-[10px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          <span>1ère MT / 2ème MT</span>
                          <span>
                            {clampPct(analysis.homeFirstHalfGoalProb ?? probs.p1 * 0.75)}% /{' '}
                            {clampPct(analysis.homeSecondHalfGoalProb ?? probs.p1 * 0.9)}%
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-blue-100 dark:bg-[#0F203D] overflow-hidden">
                          <div
                            className="h-full bg-blue-600 dark:bg-blue-500 rounded-full"
                            style={{
                              width: `${clampPct(analysis.homeSecondHalfGoalProb ?? probs.p1 * 0.9)}%`,
                            }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-[#F4F8FF] dark:bg-[#071124] border border-sky-300/70 dark:border-sky-500/30 space-y-2">
                      <div className="text-xs font-bold text-sky-600 dark:text-sky-400 truncate">
                        {match.O2 || 'Équipe 2'}
                      </div>
                      <div className="flex items-baseline justify-between text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        <span>Tirs / Occasions</span>
                        <span className="font-semibold">
                          {analysis.awayShotsEst ?? Math.max(4, Math.round(probs.p2 / 4))} /{' '}
                          {analysis.awayBigChancesEst ?? Math.max(1, Math.round(probs.p2 / 22))}
                        </span>
                      </div>
                      <div className="space-y-1">
                        <div className="flex justify-between text-[10px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          <span>1ère MT / 2ème MT</span>
                          <span>
                            {clampPct(analysis.awayFirstHalfGoalProb ?? probs.p2 * 0.75)}% /{' '}
                            {clampPct(analysis.awaySecondHalfGoalProb ?? probs.p2 * 0.9)}%
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-blue-100 dark:bg-[#0F203D] overflow-hidden">
                          <div
                            className="h-full bg-sky-500 rounded-full"
                            style={{
                              width: `${clampPct(analysis.awaySecondHalfGoalProb ?? probs.p2 * 0.9)}%`,
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Module 2: Team Strengths Comparison */}
                <div className="space-y-3 pt-2 border-t border-blue-100 dark:border-blue-500/15">
                  <div className="flex items-center justify-between text-xs">
                    <h4 className="font-bold text-slate-900 dark:text-slate-100">
                      Comparaison des Forces
                    </h4>
                    <div className="flex items-center gap-3 text-[11px] font-semibold">
                      <span className="text-blue-700 dark:text-sky-400">
                        {(match.O1 || 'Dom').slice(0, 10)}
                      </span>
                      <span className="text-sky-600 dark:text-sky-300">
                        {(match.O2 || 'Ext').slice(0, 10)}
                      </span>
                    </div>
                  </div>
                  <div className="space-y-2.5">
                    {strengthRows.map((row, rowIdx) => {
                      const hVal = clampPct(row.home, 10, 100);
                      const aVal = clampPct(row.away, 10, 100);
                      const sum = hVal + aVal || 1;
                      const hPct = Math.round((hVal / sum) * 100);
                      return (
                        <div key={`${row.label}-${rowIdx}`} className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-mono tabular-nums font-bold text-blue-700 dark:text-sky-400 w-10">
                              {hVal}
                            </span>
                            <span className="text-slate-900 dark:text-slate-100 font-semibold text-center flex-1">
                              {row.label}
                            </span>
                            <span className="font-mono tabular-nums font-bold text-sky-600 dark:text-sky-300 w-10 text-right">
                              {aVal}
                            </span>
                          </div>
                          <div className="h-2 rounded-full overflow-hidden flex bg-blue-100 dark:bg-[#0F203D]">
                            <div className="bg-blue-600 dark:bg-blue-500 h-full" style={{ width: `${hPct}%` }} />
                            <div className="bg-sky-400 h-full" style={{ width: `${100 - hPct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Module 4: 15-Minute Goal Timing Curve */}
                <div className="space-y-2.5 pt-2 border-t border-blue-100 dark:border-blue-500/15">
                  <div className="flex items-center justify-between text-xs">
                    <h4 className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                      <Activity className="w-3.5 h-3.5 text-blue-600 dark:text-sky-400" aria-hidden="true" />
                      <span>Courbe de Danger par Période (15 min)</span>
                    </h4>
                  </div>
                  <div className="p-3 rounded-xl bg-[#F4F8FF] dark:bg-[#071124] border border-blue-100 dark:border-blue-500/15">
                    <div className="grid grid-cols-6 gap-2 items-end h-28 pt-2">
                      {timingBuckets.slice(0, 6).map((b, bIdx) => {
                        const hBar = clampPct(b.homeProb, 8, 100);
                        const aBar = clampPct(b.awayProb, 8, 100);
                        return (
                          <div key={`${b.interval}-${bIdx}`} className="flex flex-col items-center gap-1.5 h-full justify-end">
                            <div className="flex items-end gap-1 w-full justify-center flex-1">
                              <div
                                className="w-2.5 sm:w-3 rounded-t bg-blue-600 dark:bg-blue-500 transition-all"
                                style={{ height: `${hBar}%` }}
                                title={`${match.O1}: ${hBar}%`}
                              />
                              <div
                                className="w-2.5 sm:w-3 rounded-t bg-sky-400 transition-all"
                                style={{ height: `${aBar}%` }}
                                title={`${match.O2}: ${aBar}%`}
                              />
                            </div>
                            <span className="font-mono text-[10px] tabular-nums text-slate-600 dark:text-slate-400">
                              {b.interval}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Module 5: Goal Origin Types + All 8 Markets (Model WA0011) */}
                <div className="space-y-3 pt-2 border-t border-blue-100 dark:border-blue-500/15">
                  <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Types d&apos;Occasions &amp; Marchés Recommandés
                  </h4>
                  <div className="space-y-2">
                    {goalTypesList.map((gt, gtIdx) => {
                      const pct = clampPct(gt.pct, 5, 100);
                      return (
                        <div key={`${gt.label}-${gtIdx}`} className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-slate-700 dark:text-slate-200 font-medium">
                              {gt.label}
                            </span>
                            <span className="font-mono tabular-nums font-bold text-blue-700 dark:text-sky-400">
                              {pct}%
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-blue-100 dark:bg-[#0F203D] overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-r from-blue-600 to-sky-400 rounded-full"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {(() => {
                    const formattedOneXTwo = /\b(victoire|nul|draw|empate|vence|gana|match nul|x)\b/i.test(
                      analysis.oneXTwoPick || ''
                    )
                      ? analysis.oneXTwoPick
                      : `Victoire ${analysis.oneXTwoPick}`;
                    const baseConf = clampPct(analysis.confidence, 42, 95);
                    const mc = analysis.marketConfidences;
                    const detailedMarkets = [
                      {
                        label: '1X2',
                        pick: formattedOneXTwo,
                        conf: clampPct(
                          mc?.oneXTwoConfidence ?? Math.max(probs.p1, probs.px, probs.p2, baseConf),
                          40,
                          96
                        ),
                      },
                      {
                        label: '1X / 12 / 2X',
                        pick: analysis.doubleChancePick,
                        conf: clampPct(
                          mc?.doubleChanceConfidence ??
                            (/(^|\b)12(\b|\s|$)/i.test(analysis.doubleChancePick || '')
                              ? Math.max(62, 100 - probs.px)
                              : Math.min(92, Math.max(probs.p1, probs.p2) + probs.px)),
                          42,
                          96
                        ),
                      },
                      {
                        label: '1ère Mi-temps',
                        pick: analysis.firstHalfTotalGoals || `MT ${analysis.firstHalfExactScore}`,
                        conf: clampPct(
                          mc?.firstHalfConfidence ??
                            Math.round((baseConf + clampPct(analysis.homeFirstHalfGoalProb ?? 56, 40, 90)) / 2),
                          40,
                          95
                        ),
                      },
                      {
                        label: 'Total Buts (+/-)',
                        pick: analysis.totalGoalsPick,
                        conf: clampPct(
                          mc?.totalGoalsConfidence ?? (analysis.goalProjection?.over15 ?? baseConf),
                          40,
                          95
                        ),
                      },
                      {
                        label: 'Deux équipes marquent',
                        pick: analysis.bttsPick,
                        conf: clampPct(
                          mc?.bttsConfidence ?? (analysis.goalProjection?.bttsYes ?? baseConf - 4),
                          40,
                          95
                        ),
                      },
                      {
                        label: 'Handicap',
                        pick: analysis.handicapPick,
                        conf: clampPct(mc?.handicapConfidence ?? baseConf - 3, 40, 95),
                      },
                      {
                        label: 'Corners (+/-)',
                        pick: analysis.cornersPick,
                        conf: clampPct(mc?.cornersConfidence ?? baseConf - 5, 40, 94),
                        meta: liveFlashscore?.cornersCardsAnalysis
                          ? `Flashscore · Moy. ${liveFlashscore.cornersCardsAnalysis.homeAvg.avgTotalCorners}/${liveFlashscore.cornersCardsAnalysis.awayAvg.avgTotalCorners}${
                              liveFlashscore.cornersCardsAnalysis.h2hStreaks.find((s) => s.market === 'corners')
                                ? ` · H2H ${liveFlashscore.cornersCardsAnalysis.h2hStreaks.find((s) => s.market === 'corners')!.hits}/${liveFlashscore.cornersCardsAnalysis.h2hStreaks.find((s) => s.market === 'corners')!.total}`
                                : ''
                            }`
                          : undefined,
                      },
                      {
                        label: 'Cartons jaunes (+/-)',
                        pick: analysis.yellowCardsPick,
                        conf: clampPct(mc?.yellowCardsConfidence ?? baseConf - 6, 40, 94),
                        meta: liveFlashscore?.cornersCardsAnalysis
                          ? `Flashscore · Moy. ${liveFlashscore.cornersCardsAnalysis.homeAvg.avgTotalYellowCards}/${liveFlashscore.cornersCardsAnalysis.awayAvg.avgTotalYellowCards}${
                              liveFlashscore.cornersCardsAnalysis.h2hStreaks.find((s) => s.market === 'yellowCards')
                                ? ` · H2H ${liveFlashscore.cornersCardsAnalysis.h2hStreaks.find((s) => s.market === 'yellowCards')!.hits}/${liveFlashscore.cornersCardsAnalysis.h2hStreaks.find((s) => s.market === 'yellowCards')!.total}`
                                : ''
                            }`
                          : undefined,
                      },
                      {
                        label: 'Fautes (+/-)',
                        pick: analysis.foulsPick,
                        conf: clampPct(mc?.foulsConfidence ?? baseConf - 7, 40, 94),
                        meta: liveFlashscore?.cornersCardsAnalysis
                          ? `Flashscore · Moy. ${liveFlashscore.cornersCardsAnalysis.homeAvg.avgTotalFouls}/${liveFlashscore.cornersCardsAnalysis.awayAvg.avgTotalFouls} fautes`
                          : undefined,
                      },
                    ];

                    return (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs pt-1">
                        {detailedMarkets.map((mkt: { label: string; pick: string; conf: number; meta?: string }, mktIdx: number) => (
                          <div
                            key={`${mkt.label}-${mktIdx}`}
                            className="p-3 rounded-xl bg-[#F4F8FF] dark:bg-[#071124] border border-blue-100 dark:border-blue-500/15 space-y-2"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-slate-500 dark:text-slate-400 font-medium shrink-0">
                                {mkt.label}
                              </span>
                              <span className="font-bold text-blue-700 dark:text-sky-400 text-right">
                                {mkt.pick}
                              </span>
                            </div>
                            {mkt.meta && (
                              <div className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                {mkt.meta}
                              </div>
                            )}
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 shrink-0">
                                Confiance
                              </span>
                              <div className="h-1.5 flex-1 rounded-full bg-blue-100 dark:bg-[#0F203D] overflow-hidden">
                                <div
                                  className="h-full bg-blue-600 dark:bg-sky-400 rounded-full transition-all duration-500"
                                  style={{ width: `${mkt.conf}%` }}
                                />
                              </div>
                              <span className="px-1.5 py-0.5 rounded bg-blue-600/10 dark:bg-blue-500/15 font-mono text-[11px] font-bold tabular-nums text-blue-700 dark:text-sky-400 shrink-0">
                                {mkt.conf}%
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>

                {/* Module 6: Analyse IA Value */}
                {analysis.aiValueAnalysis && (
                  <div className="space-y-3 pt-2 border-t border-blue-100 dark:border-blue-500/15">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                        <Zap className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" aria-hidden="true" />
                        <span>Analyse IA Value · Edge Bookmaker</span>
                      </h4>
                      <span
                        className={`px-2.5 py-0.5 rounded-md font-mono text-[11px] font-bold tabular-nums ${
                          analysis.aiValueAnalysis.edgePercentage > 0
                            ? 'bg-blue-600/10 dark:bg-blue-500/15 text-blue-700 dark:text-sky-400 border border-blue-500/30'
                            : 'bg-blue-50 dark:bg-[#0F203D] text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {analysis.aiValueAnalysis.valueRating} ·{' '}
                        {analysis.aiValueAnalysis.edgePercentage >= 0 ? '+' : ''}
                        {Number(analysis.aiValueAnalysis.edgePercentage).toFixed(1)}%
                      </span>
                    </div>

                    <div className="rounded-xl p-3.5 bg-amber-50/60 dark:bg-gradient-to-br dark:from-[#211A0A] dark:to-[#110E07] border border-amber-400/40 dark:border-amber-500/30 space-y-3">
                      <div className="grid grid-cols-3 gap-2 text-xs">
                        <div className="p-2.5 rounded-lg bg-white dark:bg-[#0B172E] border border-blue-100 dark:border-blue-500/20">
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 uppercase font-semibold">
                            Prob. Modèle IA
                          </div>
                          <div className="font-mono text-sm font-bold tabular-nums text-blue-700 dark:text-sky-400 mt-0.5">
                            {clampPct(analysis.aiValueAnalysis.impliedProbability)}%
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-white dark:bg-[#0B172E] border border-blue-100 dark:border-blue-500/15">
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 uppercase font-semibold">
                            Prob. Bookmaker
                          </div>
                          <div className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                            {clampPct(analysis.aiValueAnalysis.bookmakerProbability)}%
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-white dark:bg-[#0B172E] border border-amber-300/60 dark:border-amber-500/25">
                          <div className="text-[10px] text-amber-700 dark:text-amber-400 uppercase font-semibold">
                            Mise Conseillée
                          </div>
                          <div className="font-mono text-xs sm:text-sm font-bold tabular-nums text-amber-700 dark:text-amber-300 mt-0.5 truncate">
                            {analysis.aiValueAnalysis.recommendedStake}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex justify-between text-[10px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          <span>Modèle IA ({clampPct(analysis.aiValueAnalysis.impliedProbability)}%)</span>
                          <span>Bookmaker ({clampPct(analysis.aiValueAnalysis.bookmakerProbability)}%)</span>
                        </div>
                        <div className="h-2 rounded-full bg-blue-100 dark:bg-[#0F203D] overflow-hidden relative">
                          <div
                            className="h-full bg-blue-600 dark:bg-sky-400 rounded-full"
                            style={{ width: `${clampPct(analysis.aiValueAnalysis.impliedProbability)}%` }}
                          />
                        </div>
                      </div>

                      <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                        {analysis.aiValueAnalysis.valueComment}
                      </p>
                    </div>
                  </div>
                )}

                {/* Module 7: Analyse IA des 10 derniers matchs (H2H & Forme) */}
                {analysis.h2hSummary && (
                  <div className="space-y-2.5 pt-2 border-t border-blue-100 dark:border-blue-500/15">
                    <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                      <History className="w-3.5 h-3.5 text-blue-600 dark:text-sky-400" aria-hidden="true" />
                      <span>10 derniers matchs · Analyse IA H2H &amp; Forme</span>
                    </h4>
                    <div className="p-3.5 rounded-xl bg-[#F4F8FF] dark:bg-[#071124] border border-blue-100 dark:border-blue-500/15">
                      <p className="text-xs sm:text-[13px] leading-relaxed text-slate-800 dark:text-slate-200">
                        {analysis.h2hSummary}
                      </p>
                    </div>
                  </div>
                )}

                {/* Module 8: 5 derniers Face à Face (Head-to-Head) */}
                {resolvedH2HLast5.length > 0 && (
                  <div className="space-y-2.5 pt-2 border-t border-blue-100 dark:border-blue-500/15">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                        <Calendar className="w-3.5 h-3.5 text-blue-600 dark:text-sky-400" aria-hidden="true" />
                        <span>5 derniers Face à Face (Head-to-Head)</span>
                      </h4>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {resolvedH2HLast5.slice(0, 5).length} matchs
                      </span>
                    </div>
                    <div className="divide-y divide-blue-100 dark:divide-white/10 rounded-xl border border-blue-100 dark:border-blue-500/15 bg-[#F4F8FF] dark:bg-[#071124] overflow-hidden">
                      {resolvedH2HLast5.slice(0, 5).map((h2h, idx) => {
                        const winKey = (h2h.winner || '').toLowerCase();
                        const badgeClass =
                          winKey === 'home'
                            ? 'text-blue-700 dark:text-sky-400 bg-blue-600/10 dark:bg-blue-500/15 border-blue-500/30'
                            : winKey === 'away'
                              ? 'text-sky-700 dark:text-sky-300 bg-sky-500/15 border-sky-500/30'
                              : 'text-slate-700 dark:text-slate-300 bg-blue-50 dark:bg-[#0F203D] border-blue-200 dark:border-white/10';
                        return (
                          <div key={`${h2h.date}-${idx}`} className="p-3 space-y-1">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                                {h2h.date}
                              </span>
                              <div className="flex items-center gap-2 min-w-0 flex-1 justify-center text-center">
                                <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                  {h2h.homeTeam}
                                </span>
                                <span className={`px-2 py-0.5 rounded-md border font-mono text-[11px] font-bold tabular-nums shrink-0 ${badgeClass}`}>
                                  {h2h.score}
                                </span>
                                <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                  {h2h.awayTeam}
                                </span>
                              </div>
                            </div>
                            {h2h.note && (
                              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                                {h2h.note}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Module 9: Classement, Forme, Points & Buts (Analyse IA) */}
                {analysis.standingsFormAnalysis && (
                  <div className="space-y-3 pt-2 border-t border-blue-100 dark:border-blue-500/15">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                        <Trophy className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" aria-hidden="true" />
                        <span>Classement, Forme, Points &amp; Buts (Analyse IA)</span>
                      </h4>
                      <button
                        type="button"
                        onClick={() => setDetailTab('standings')}
                        className="text-[11px] font-bold text-blue-700 dark:text-sky-400 hover:underline"
                      >
                        Voir classement complet →
                      </button>
                    </div>

                    <div className="rounded-xl border border-blue-100 dark:border-blue-500/15 bg-[#F4F8FF] dark:bg-[#071124] overflow-hidden">
                      <div className="grid grid-cols-2 divide-x divide-blue-100 dark:divide-white/10">
                        {[
                          {
                            side: 'home' as const,
                            data: analysis.standingsFormAnalysis.home,
                            accent: 'text-blue-700 dark:text-sky-400',
                          },
                          {
                            side: 'away' as const,
                            data: analysis.standingsFormAnalysis.away,
                            accent: 'text-sky-700 dark:text-sky-300',
                          },
                        ].map(({ side, data, accent }) => (
                          <div key={side} className="p-3 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className={`text-xs font-bold truncate ${accent}`}>
                                {data.team}
                              </span>
                              <span className="font-mono text-xs font-bold tabular-nums text-slate-950 dark:text-white shrink-0">
                                #{data.rank}
                              </span>
                            </div>
                            <div className="grid grid-cols-3 gap-1.5 text-center font-mono tabular-nums">
                              <div className="p-1.5 rounded-lg bg-white dark:bg-[#0B172E] border border-blue-100 dark:border-blue-500/15">
                                <div className="text-[10px] text-slate-500 dark:text-slate-400">MJ</div>
                                <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                                  {data.matchesPlayed}
                                </div>
                              </div>
                              <div className="p-1.5 rounded-lg bg-white dark:bg-[#0B172E] border border-blue-100 dark:border-blue-500/15">
                                <div className="text-[10px] text-slate-500 dark:text-slate-400">PTS</div>
                                <div className={`text-xs font-bold ${accent}`}>{data.points}</div>
                              </div>
                              <div className="p-1.5 rounded-lg bg-white dark:bg-[#0B172E] border border-blue-100 dark:border-blue-500/15">
                                <div className="text-[10px] text-slate-500 dark:text-slate-400">Buts</div>
                                <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                                  {data.goalsFor}:{data.goalsAgainst}
                                </div>
                              </div>
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-300 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="text-slate-500 dark:text-slate-400 mr-0.5">Forme 5 :</span>
                                {data.form5
                                  .toUpperCase()
                                  .replace(/[^VNDWDL]/g, '')
                                  .slice(0, 5)
                                  .split('')
                                  .map((ch, idx) => {
                                    const mapped = ch === 'W' ? 'V' : ch === 'L' ? 'D' : ch === 'V' || ch === 'N' || ch === 'D' ? ch : 'N';
                                    const tone =
                                      mapped === 'V'
                                        ? 'bg-blue-600 text-white'
                                        : mapped === 'D'
                                          ? 'bg-rose-600 text-white'
                                          : 'bg-amber-500 text-slate-950';
                                    return (
                                      <span
                                        key={idx}
                                        className={`w-4 h-4 rounded-[4px] inline-flex items-center justify-center text-[9px] font-bold leading-none ${tone}`}
                                      >
                                        {mapped}
                                      </span>
                                    );
                                  })}
                              </div>
                              <div className="text-slate-500 dark:text-slate-400">
                                Pts 10J: {data.form10Pts} · Pts 15J: {data.form15Pts}
                              </div>
                            </div>
                            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                              {data.homeOrAwayNote}
                            </p>
                          </div>
                        ))}
                      </div>
                      <div className="px-3.5 py-2.5 border-t border-blue-100 dark:border-white/10 text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                        {analysis.standingsFormAnalysis.verdict}
                      </div>
                    </div>
                  </div>
                )}

                <PredictionGoldSection
                  homeTeam={match.O1 || 'Équipe 1'}
                  awayTeam={match.O2 || 'Équipe 2'}
                  analysis={analysis}
                  probs={probs}
                />
              </div>
            )}
          </section>

          {/* Live Match Stats (ST) */}
          {!isUpcoming && (() => {
            const visibleStats = stats.filter(
              (s) => !/xg|expected\s*goals|possession/i.test(s.N || '')
            );
            return (
            <section>
              <h3 className="text-xs font-bold text-blue-700 dark:text-sky-400 tracking-wide mb-2.5">
                Statistiques du match en direct
              </h3>
              {visibleStats.length === 0 ? (
                <p className="text-xs text-slate-600 dark:text-slate-400 border border-blue-100 dark:border-blue-500/15 rounded-2xl p-4 bg-white dark:bg-[#0B172E]">
                  Aucune statistique détaillée remontée pour ce match.
                </p>
              ) : (
                <div className="border border-blue-100 dark:border-blue-500/15 rounded-2xl p-4 space-y-3 bg-white dark:bg-[#0B172E]">
                  {visibleStats.map((stat, statIdx) => {
                    const v1 = parseStatVal(stat.S1);
                    const v2 = parseStatVal(stat.S2);
                    const total = v1 + v2;
                    const p1 = total > 0 ? Math.round((v1 / total) * 100) : 50;

                    return (
                      <div key={`${stat.ID}-${statIdx}`}>
                        <div className="flex items-center justify-between text-xs mb-1">
                          <span className="font-mono tabular-nums font-bold text-blue-700 dark:text-sky-400 w-14">
                            {stat.S1}
                          </span>
                          <span className="text-slate-900 dark:text-slate-100 font-medium text-center flex-1 truncate px-2">
                            {stat.N}
                          </span>
                          <span className="font-mono tabular-nums font-bold text-sky-600 dark:text-sky-300 w-14 text-right">
                            {stat.S2}
                          </span>
                        </div>
                        <div className="h-1.5 bg-blue-100 dark:bg-[#0F203D] rounded-full overflow-hidden flex">
                          <div className="bg-blue-600 dark:bg-blue-500 h-full" style={{ width: `${p1}%` }} />
                          <div className="bg-sky-400 h-full" style={{ width: `${100 - p1}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
            );
          })()}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
