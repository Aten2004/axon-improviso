export interface DailyMetricPoint {
  date: string;
  label: string;
  newUsers: number;
  songs: number;
  sessions: number;
  events: number;
}

export interface PercentileStats {
  avg: number;
  median: number;
  p75: number;
  p90: number;
  max: number;
  distribution: number[];
}

export interface AdminUserItem {
  email: string;
  source: 'env' | 'db';
  addedBy: string | null;
  note: string | null;
  createdAt: string | null;
}

export interface AdminOverviewPayload {
  meta: {
    generatedAt: string;
    days: string;
    excludeDemo: boolean;
    adminEmail: string;
    isSuperAdmin: boolean;
    eventsTableReady: boolean;
    adminUsersTableReady: boolean;
    demoBandIds: string[];
  };
  kpis: {
    totalUsers: number;
    newUsersInRange: number;
    newUsersToday: number;
    activeUsers24h: number;
    activeUsers7d: number;
    activeUsers30d: number;
    returningUsersCount: number;
    returningRatePct: number;
    totalBands: number;
    totalSongs: number;
    songsInRange: number;
    totalSessions: number;
    sessionsInRange: number;
    totalHighlights: number;
    avgAccuracy: number;
    avgBpmStability: number;
    totalPracticeMinutes: number;
  };
  authProviders: {
    google: number;
    email: number;
    other: number;
  };
  dailySeries: DailyMetricPoint[];
  featureBreakdown: {
    mediaTypes: { audio: number; video: number };
    sessionScopes: { band: number; personal: number };
    analysisModes: { referenceCompare: number; soloFree: number };
    highlightTypes: { Tempo: number; Precision: number; Key: number };
    instruments: Array<{ label: string; count: number }>;
    roles: { managers: number; members: number; soloNoBand: number };
    planTiers: { free: number; pro: number; band: number };
    events: {
      pageViewsByPath: Array<{ path: string; count: number }>;
      featureClicks: Array<{ event: string; count: number }>;
      totalEventsInRange: number;
    };
  };
  pricingIntel: {
    songsPerBand: PercentileStats;
    sessionsPerActiveUser30d: PercentileStats;
    membersPerBand: Omit<PercentileStats, 'p90'>;
    avgClipDurationSec: number;
    estimatedMonthlyInfra: {
      ec2Usd: number;
      s3StorageUsd: number;
      s3EgressUsd: number;
      totalUsd: number;
      totalThb: number;
      estimatedGbStored: number;
      costPerActiveUserThb: number;
    };
    recommendations: string[];
  };
  queueHealth: {
    songs: {
      separated: number;
      processing: number;
      pending_separation: number;
      failed: number;
      other: number;
    };
    sessions: {
      completed: number;
      processing: number;
      pending_analysis: number;
      failed: number;
      other: number;
    };
    storage: {
      songsS3: number;
      songsSupabase: number;
      sessionsS3: number;
      sessionsSupabase: number;
    };
    failedSongs: Array<{
      id: string;
      title: string;
      bandName: string;
      created_at: string;
      reference_audio_url: string | null;
    }>;
    failedSessions: Array<{
      id: string;
      title: string;
      userName: string;
      bandName: string;
      created_at: string;
      error: string;
    }>;
  };
  topBands: Array<{
    id: string;
    name: string;
    inviteCode: string;
    isDemo: boolean;
    membersCount: number;
    songsCount: number;
    sessionsCount: number;
    lastActivityAt: string | null;
    createdAt: string;
  }>;
  admins: AdminUserItem[];
  users: Array<{
    id: string;
    email: string;
    fullName: string;
    provider: string;
    role: string;
    instrument: string;
    planTier: 'free' | 'pro' | 'band';
    bandsCount: number;
    songsCount: number;
    sessionsCount: number;
    sessions30d: number;
    createdAt: string;
    lastSignInAt: string | null;
  }>;
  recentActivity: Array<{
    kind: 'song' | 'session';
    id: string;
    title: string;
    userName: string;
    bandName: string;
    status: string;
    score: number | null;
    storage: 's3' | 'supabase' | 'none';
    createdAt: string;
  }>;
}
