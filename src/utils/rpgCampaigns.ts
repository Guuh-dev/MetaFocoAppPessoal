export type CampaignCategory = 'saas' | 'career' | 'github' | 'study' | 'finance' | 'health';

export interface CampaignMilestone {
  id: string;
  title: string;
  /** Evidence or verifiable acceptance criteria */
  evidenceRequired: string;
  completedAtIso?: string;
  weight: number;
}

export interface RpgCampaign {
  id: string;
  title: string;
  category: CampaignCategory;
  targetDateIso?: string;
  milestones: CampaignMilestone[];
  archived?: boolean;
}

export interface CampaignProgress {
  campaignId: string;
  completedCount: number;
  totalCount: number;
  weightedPercent: number;
  completed: boolean;
}

export function computeCampaignProgress(campaign: RpgCampaign): CampaignProgress {
  const milestones = campaign.milestones || [];
  if (milestones.length === 0) {
    return {
      campaignId: campaign.id,
      completedCount: 0,
      totalCount: 0,
      weightedPercent: 0,
      completed: false,
    };
  }
  let totalWeight = 0;
  let completedWeight = 0;
  let completedCount = 0;
  for (const m of milestones) {
    const w = Math.max(1, m.weight || 1);
    totalWeight += w;
    if (m.completedAtIso) {
      completedWeight += w;
      completedCount += 1;
    }
  }
  const weightedPercent = Math.round((completedWeight / totalWeight) * 100);
  return {
    campaignId: campaign.id,
    completedCount,
    totalCount: milestones.length,
    weightedPercent,
    completed: completedCount === milestones.length,
  };
}

/**
 * Calculates a sustainable streak that preserves progress across planned rest
 * days or emergency recovery days without rewarding artificial micro-tasks.
 */
export function computeProtectedStreak(params: {
  completedDates: readonly string[];
  restOrShieldDates: readonly string[];
  todayIso: string;
}): { streakDays: number; shieldsUsed: number } {
  const doneSet = new Set(params.completedDates);
  const shieldSet = new Set(params.restOrShieldDates);
  const cursor = new Date(`${params.todayIso}T12:00:00.000Z`);
  if (Number.isNaN(cursor.getTime())) {
    return { streakDays: 0, shieldsUsed: 0 };
  }

  let streakDays = 0;
  let shieldsUsed = 0;

  for (let i = 0; i < 366; i++) {
    const key = cursor.toISOString().slice(0, 10);
    if (doneSet.has(key)) {
      streakDays += 1;
    } else if (shieldSet.has(key)) {
      shieldsUsed += 1;
      // Preserve streak continuity without inflating completed day count
    } else if (i === 0) {
      // Allow today to still be in progress
    } else {
      break;
    }
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }

  return { streakDays, shieldsUsed };
}
