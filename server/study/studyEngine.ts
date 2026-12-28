/**
 * P13 — META Study Engine.
 * Designed for configurable schedules (e.g., Technical High School in CS/AI, evening study,
 * daytime work, personal dev projects) without hardcoding personal times.
 *
 * Implements:
 *   - Configurable grade calculation (weighted_average | arithmetic_average | sum_points)
 *   - Deterministic SM-2 spaced repetition algorithm for flashcards
 *   - Retention statistics computed strictly from recorded reviews (zero fabricated metrics)
 *   - Study session scheduling & conflict detection against existing calendar blocks
 */

import express from 'express';
import { resolveAuthenticatedAccountId } from '../auth/requestAccount';
import {
  createDomainStateAccessor,
  mapDomainRouteError,
  normalizeDomainRouterOptions,
  type DomainRouterInput,
} from '../persistence/v3UnifiedApiBridge';

export type GradePolicy = 'weighted_average' | 'arithmetic_average' | 'sum_points';

export interface GradeEntry {
  id: string;
  label: string;
  score: number;
  maxScore?: number;
  weight: number; // default 1
}

export interface StudySubject {
  id: string;
  accountId: string;
  name: string;
  course?: string;
  term?: string; // e.g., "2026.2"
  teacher?: string;
  gradePolicy: GradePolicy;
  passingGrade: number;
  attendancePercent?: number;
  weeklyMinutesGoal: number;
}

export interface Flashcard {
  id: string;
  accountId: string;
  subjectId: string;
  deck: string;
  front: string;
  back: string;
  intervalDays: number;
  easeFactor: number; // starts at 2.5
  repetitions: number;
  lapses: number;
  nextReviewAt: string; // ISO date
  lastReviewedAt?: string;
  lastQuality?: 0 | 1 | 2 | 3 | 4 | 5;
}

export interface StudySessionBlock {
  id: string;
  accountId: string;
  subjectId: string;
  date: string; // YYYY-MM-DD
  startMinute: number; // 0..1439
  endMinute: number;   // 0..1439
  pomodoroFocusMin?: number;
  pomodoroBreakMin?: number;
  completed: boolean;
  focusRating?: 1 | 2 | 3 | 4 | 5;
}

/** Compute subject average according to configurable evaluation policy. */
export function computeSubjectGrade(
  entries: ReadonlyArray<GradeEntry>,
  policy: GradePolicy,
  passingGrade = 6,
): { average: number | null; status: 'approved' | 'at_risk' | 'no_data'; totalWeight: number } {
  if (!entries.length) {
    return { average: null, status: 'no_data', totalWeight: 0 };
  }

  let average = 0;
  let totalWeight = 0;

  if (policy === 'arithmetic_average') {
    const sum = entries.reduce((acc, e) => acc + e.score, 0);
    average = sum / entries.length;
    totalWeight = entries.length;
  } else if (policy === 'sum_points') {
    average = entries.reduce((acc, e) => acc + e.score, 0);
    totalWeight = entries.reduce((acc, e) => acc + (e.maxScore ?? 0), 0);
  } else {
    // weighted_average
    totalWeight = entries.reduce((acc, e) => acc + Math.max(0, e.weight), 0);
    if (totalWeight <= 0) {
      return { average: null, status: 'no_data', totalWeight: 0 };
    }
    const weightedSum = entries.reduce((acc, e) => acc + e.score * Math.max(0, e.weight), 0);
    average = weightedSum / totalWeight;
  }

  const rounded = Number(average.toFixed(2));
  return {
    average: rounded,
    status: rounded >= passingGrade ? 'approved' : 'at_risk',
    totalWeight: Number(totalWeight.toFixed(2)),
  };
}

/**
 * Deterministic SM-2 spaced repetition review.
 * Quality scale: 0 (blackout) .. 5 (perfect recall).
 * Pass threshold: quality >= 3.
 */
export function reviewFlashcardSm2(
  card: Flashcard,
  quality: 0 | 1 | 2 | 3 | 4 | 5,
  nowMs: number = Date.now(),
): Flashcard {
  const q = Math.max(0, Math.min(5, Math.trunc(quality))) as 0 | 1 | 2 | 3 | 4 | 5;
  let { easeFactor, intervalDays, repetitions, lapses } = card;

  if (q < 3) {
    repetitions = 0;
    intervalDays = 1;
    lapses += 1;
  } else {
    if (repetitions === 0) intervalDays = 1;
    else if (repetitions === 1) intervalDays = 6;
    else intervalDays = Math.max(1, Math.round(intervalDays * easeFactor));
    repetitions += 1;
  }

  easeFactor = Math.max(
    1.3,
    Number((easeFactor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))).toFixed(2)),
  );

  const nextReviewAt = new Date(nowMs + intervalDays * 86_400_000).toISOString();
  return {
    ...card,
    easeFactor,
    intervalDays,
    repetitions,
    lapses,
    lastQuality: q,
    lastReviewedAt: new Date(nowMs).toISOString(),
    nextReviewAt,
  };
}

/** Honest retention metrics computed strictly from reviewed cards (returns null when no reviews exist). */
export function computeRetentionStats(
  cards: ReadonlyArray<Flashcard>,
  accountId: string,
  nowMs: number = Date.now(),
) {
  const scoped = cards.filter((c) => c.accountId === accountId);
  const reviewed = scoped.filter((c) => c.lastReviewedAt !== undefined && c.lastQuality !== undefined);
  const dueCount = scoped.filter((c) => Date.parse(c.nextReviewAt) <= nowMs).length;

  const recalledCount = reviewed.filter((c) => (c.lastQuality ?? 0) >= 3).length;
  const retentionRate = reviewed.length > 0 ? Number((recalledCount / reviewed.length).toFixed(4)) : null;

  const weakCardIds = reviewed
    .filter((c) => (c.lastQuality ?? 5) < 3 || c.lapses >= 2)
    .map((c) => c.id);

  return {
    totalCards: scoped.length,
    reviewedCards: reviewed.length,
    dueCards: dueCount,
    retentionRate, // null when no recorded reviews
    weakCardIds,
  };
}

/** Detect schedule overlaps to protect rest/sleep and prevent double-booking study blocks. */
export function detectStudyConflicts(
  candidate: { date: string; startMinute: number; endMinute: number },
  existing: ReadonlyArray<{ id: string; date: string; startMinute: number; endMinute: number }>,
): string[] {
  if (candidate.endMinute <= candidate.startMinute) {
    throw new Error('Horário final deve ser posterior ao horário inicial.');
  }
  const conflicts: string[] = [];
  for (const block of existing) {
    if (block.date !== candidate.date) continue;
    if (candidate.startMinute < block.endMinute && block.startMinute < candidate.endMinute) {
      conflicts.push(block.id);
    }
  }
  return conflicts;
}

export interface StudyStoreState {
  subjects: StudySubject[];
  flashcards: Flashcard[];
  sessions: StudySessionBlock[];
}

export function createStudyRouter(options?: DomainRouterInput): express.Router {
  const router = express.Router();
  const opts = normalizeDomainRouterOptions(options);
  const accessor = createDomainStateAccessor<StudyStoreState>(
    'study',
    'meta-study.json',
    () => ({ subjects: [], flashcards: [], sessions: [] }),
    opts,
  );

  router.get('/dashboard', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    try {
      const state = await accessor.load(accountId);
      return res.json({
        ok: true,
        subjects: state.subjects.filter((s) => s.accountId === accountId),
        flashcards: state.flashcards.filter((f) => f.accountId === accountId),
        sessions: state.sessions.filter((s) => s.accountId === accountId),
        retention: computeRetentionStats(state.flashcards, accountId),
        completedMinutes: state.sessions
          .filter((s) => s.accountId === accountId && s.completed)
          .reduce((acc, s) => acc + Math.max(0, s.endMinute - s.startMinute), 0),
      });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.post('/subjects', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) return res.status(400).json({ ok: false, error: 'name is required' });
    const subject: StudySubject = {
      id: `subj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      accountId,
      name: name.slice(0, 100),
      course: typeof req.body?.course === 'string' ? req.body.course.slice(0, 100) : undefined,
      term: typeof req.body?.term === 'string' ? req.body.term.slice(0, 20) : undefined,
      teacher: typeof req.body?.teacher === 'string' ? req.body.teacher.slice(0, 80) : undefined,
      gradePolicy:
        req.body?.gradePolicy === 'arithmetic_average' || req.body?.gradePolicy === 'sum_points'
          ? req.body.gradePolicy
          : 'weighted_average',
      passingGrade: Number(req.body?.passingGrade ?? 6),
      weeklyMinutesGoal: Math.max(30, Number(req.body?.weeklyMinutesGoal ?? 180)),
    };
    try {
      await accessor.mutate(accountId, (d) => {
        d.subjects.push(subject);
      });
      return res.status(201).json({ ok: true, subject });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.delete('/subjects/:id', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    try {
      const { result: deleted } = await accessor.mutate(accountId, (d) => {
        const before = d.subjects.length;
        d.subjects = d.subjects.filter((s) => !(s.id === req.params.id && s.accountId === accountId));
        return d.subjects.length < before;
      });
      if (!deleted) return res.status(404).json({ ok: false, error: 'subject_not_found' });
      return res.json({ ok: true, deletedId: req.params.id });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.post('/flashcards', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const front = typeof req.body?.front === 'string' ? req.body.front.trim() : '';
    const back = typeof req.body?.back === 'string' ? req.body.back.trim() : '';
    if (!front || !back) return res.status(400).json({ ok: false, error: 'front and back are required' });
    const nextReviewCandidate =
      typeof req.body?.nextReviewAt === 'string' && Number.isFinite(Date.parse(req.body.nextReviewAt))
        ? new Date(Date.parse(req.body.nextReviewAt)).toISOString()
        : new Date().toISOString();
    const card: Flashcard = {
      id: `fc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      accountId,
      subjectId: typeof req.body?.subjectId === 'string' && req.body.subjectId.trim() ? req.body.subjectId.trim() : 'general',
      deck: typeof req.body?.deck === 'string' ? req.body.deck.slice(0, 60) : 'Geral',
      front: front.slice(0, 300),
      back: back.slice(0, 500),
      intervalDays: 0,
      easeFactor: 2.5,
      repetitions: 0,
      lapses: 0,
      nextReviewAt: nextReviewCandidate,
    };
    try {
      await accessor.mutate(accountId, (d) => {
        d.flashcards.push(card);
      });
      return res.status(201).json({ ok: true, card });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.delete('/flashcards/:id', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    try {
      const { result: deleted } = await accessor.mutate(accountId, (d) => {
        const before = d.flashcards.length;
        d.flashcards = d.flashcards.filter((f) => !(f.id === req.params.id && f.accountId === accountId));
        return d.flashcards.length < before;
      });
      if (!deleted) return res.status(404).json({ ok: false, error: 'flashcard_not_found' });
      return res.json({ ok: true, deletedId: req.params.id });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.post('/grades/average', (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const entries = Array.isArray(req.body?.entries) ? (req.body.entries as GradeEntry[]) : [];
    const policy: GradePolicy =
      req.body?.policy === 'arithmetic_average' || req.body?.policy === 'sum_points'
        ? req.body.policy
        : 'weighted_average';
    const passingGrade = Number(req.body?.passingGrade ?? 6);
    return res.json({ ok: true, result: computeSubjectGrade(entries, policy, passingGrade) });
  });

  router.post('/flashcards/review', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const rawCard = req.body?.card as Flashcard | undefined;
    const cardId = typeof req.body?.cardId === 'string' ? req.body.cardId.trim() : rawCard?.id;
    const quality = Number(req.body?.quality);
    if ((!cardId && !rawCard) || !Number.isFinite(quality) || quality < 0 || quality > 5) {
      return res.status(400).json({ ok: false, error: 'card (or cardId) and quality (0..5) are required' });
    }
    try {
      const { result: updated } = await accessor.mutate(accountId, (d) => {
        if (cardId) {
          const idx = d.flashcards.findIndex((f) => f.id === cardId && f.accountId === accountId);
          if (idx >= 0) {
            const next = reviewFlashcardSm2(d.flashcards[idx], quality as 0 | 1 | 2 | 3 | 4 | 5);
            d.flashcards[idx] = next;
            return next;
          }
        }
        if (rawCard) {
          if (rawCard.accountId && rawCard.accountId !== accountId) {
            return null;
          }
          return reviewFlashcardSm2({ ...rawCard, accountId }, quality as 0 | 1 | 2 | 3 | 4 | 5);
        }
        return null;
      });
      if (!updated) return res.status(404).json({ ok: false, error: 'flashcard_not_found' });
      return res.json({ ok: true, card: updated });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.post('/sessions', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    const subjectId =
      typeof req.body?.subjectId === 'string' && req.body.subjectId.trim()
        ? req.body.subjectId.trim()
        : 'general';
    const date =
      typeof req.body?.date === 'string' && req.body.date.trim()
        ? req.body.date.trim()
        : new Date().toISOString().slice(0, 10);
    let startMinute = Number(req.body?.startMinute);
    let endMinute = Number(req.body?.endMinute);
    if (!Number.isFinite(startMinute) || !Number.isFinite(endMinute)) {
      const duration = Math.round(Number(req.body?.durationMinutes));
      if (Number.isFinite(duration) && duration > 0 && duration <= 1440) {
        startMinute = 0;
        endMinute = Math.min(1439, duration);
      } else {
        return res.status(400).json({ ok: false, error: 'startMinute and endMinute (or durationMinutes) are required' });
      }
    }
    startMinute = Math.round(startMinute);
    endMinute = Math.round(endMinute);
    if (startMinute < 0 || startMinute > 1439 || endMinute <= startMinute || endMinute > 1440) {
      return res.status(400).json({ ok: false, error: 'Horário inválido: endMinute deve ser posterior a startMinute (0..1440).' });
    }
    const session: StudySessionBlock = {
      id: `sts_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      accountId,
      subjectId,
      date,
      startMinute,
      endMinute,
      pomodoroFocusMin: Number.isFinite(Number(req.body?.pomodoroFocusMin))
        ? Math.max(1, Math.round(Number(req.body.pomodoroFocusMin)))
        : undefined,
      pomodoroBreakMin: Number.isFinite(Number(req.body?.pomodoroBreakMin))
        ? Math.max(1, Math.round(Number(req.body.pomodoroBreakMin)))
        : undefined,
      completed: typeof req.body?.completed === 'boolean' ? req.body.completed : true,
      focusRating: [1, 2, 3, 4, 5].includes(req.body?.focusRating) ? req.body.focusRating : undefined,
    };
    try {
      await accessor.mutate(accountId, (d) => {
        d.sessions.push(session);
      });
      return res.status(201).json({ ok: true, session });
    } catch (err) {
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  router.post('/sessions/check-conflict', async (req, res) => {
    const acct = resolveAuthenticatedAccountId(req);
    if (!acct.ok) return res.status(403).json({ ok: false, error: acct.error });
    const accountId = acct.accountId;
    try {
      const candidate = req.body?.candidate;
      if (!candidate || typeof candidate !== 'object') {
        return res.status(400).json({ ok: false, error: 'candidate schedule block is required' });
      }
      const existing = Array.isArray(req.body?.existing)
        ? req.body.existing
        : (await accessor.load(accountId)).sessions.filter((s) => s.accountId === accountId);
      const conflicts = detectStudyConflicts(candidate, existing);
      return res.json({ ok: true, hasConflict: conflicts.length > 0, conflicts });
    } catch (err) {
      if (err instanceof Error && err.message.includes('Horário final')) {
        return res.status(400).json({ ok: false, error: err.message });
      }
      const mapped = mapDomainRouteError(err);
      return res.status(mapped.status).json(mapped.body);
    }
  });

  return router;
}
