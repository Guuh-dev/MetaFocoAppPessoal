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
import { AtomicJsonStore } from '../persistence/jsonFileStore';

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

export function createStudyRouter(dataDir?: string): express.Router {
  const router = express.Router();
  const store = new AtomicJsonStore<{
    subjects: StudySubject[];
    flashcards: Flashcard[];
    sessions: StudySessionBlock[];
  }>('meta-study.json', () => ({ subjects: [], flashcards: [], sessions: [] }), dataDir);

  router.get('/dashboard', (req, res) => {
    const accountId = typeof req.query.accountId === 'string' ? req.query.accountId : 'owner';
    const state = store.read();
    res.json({
      ok: true,
      subjects: state.subjects.filter((s) => s.accountId === accountId),
      flashcards: state.flashcards.filter((f) => f.accountId === accountId),
      retention: computeRetentionStats(state.flashcards, accountId),
      completedMinutes: state.sessions
        .filter((s) => s.accountId === accountId && s.completed)
        .reduce((acc, s) => acc + Math.max(0, s.endMinute - s.startMinute), 0),
    });
  });

  router.post('/subjects', (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) return res.status(400).json({ ok: false, error: 'name is required' });
    const subject: StudySubject = {
      id: `subj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      accountId: typeof req.body?.accountId === 'string' ? req.body.accountId : 'owner',
      name: name.slice(0, 100),
      course: typeof req.body?.course === 'string' ? req.body.course.slice(0, 100) : undefined,
      term: typeof req.body?.term === 'string' ? req.body.term.slice(0, 20) : undefined,
      gradePolicy:
        req.body?.gradePolicy === 'arithmetic_average' || req.body?.gradePolicy === 'sum_points'
          ? req.body.gradePolicy
          : 'weighted_average',
      passingGrade: Number(req.body?.passingGrade ?? 6),
      weeklyMinutesGoal: Math.max(30, Number(req.body?.weeklyMinutesGoal ?? 180)),
    };
    store.update((d) => { d.subjects.push(subject); });
    return res.status(201).json({ ok: true, subject });
  });

  router.post('/flashcards', (req, res) => {
    const front = typeof req.body?.front === 'string' ? req.body.front.trim() : '';
    const back = typeof req.body?.back === 'string' ? req.body.back.trim() : '';
    if (!front || !back) return res.status(400).json({ ok: false, error: 'front and back are required' });
    const card: Flashcard = {
      id: `fc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      accountId: typeof req.body?.accountId === 'string' ? req.body.accountId : 'owner',
      subjectId: typeof req.body?.subjectId === 'string' ? req.body.subjectId : 'general',
      deck: typeof req.body?.deck === 'string' ? req.body.deck.slice(0, 60) : 'Geral',
      front: front.slice(0, 300),
      back: back.slice(0, 500),
      intervalDays: 0,
      easeFactor: 2.5,
      repetitions: 0,
      lapses: 0,
      nextReviewAt: new Date().toISOString(),
    };
    store.update((d) => { d.flashcards.push(card); });
    return res.status(201).json({ ok: true, card });
  });

  router.post('/grades/average', (req, res) => {
    const entries = Array.isArray(req.body?.entries) ? (req.body.entries as GradeEntry[]) : [];
    const policy: GradePolicy =
      req.body?.policy === 'arithmetic_average' || req.body?.policy === 'sum_points'
        ? req.body.policy
        : 'weighted_average';
    const passingGrade = Number(req.body?.passingGrade ?? 6);
    res.json({ ok: true, result: computeSubjectGrade(entries, policy, passingGrade) });
  });

  router.post('/flashcards/review', (req, res) => {
    const card = req.body?.card as Flashcard | undefined;
    const quality = Number(req.body?.quality);
    if (!card || !Number.isFinite(quality)) {
      return res.status(400).json({ ok: false, error: 'card and quality (0..5) are required' });
    }
    const updated = reviewFlashcardSm2(card, quality as 0 | 1 | 2 | 3 | 4 | 5);
    store.update((d) => {
      const idx = d.flashcards.findIndex((f) => f.id === updated.id);
      if (idx >= 0) d.flashcards[idx] = updated;
    });
    return res.json({ ok: true, card: updated });
  });

  router.post('/sessions/check-conflict', (req, res) => {
    try {
      const candidate = req.body?.candidate;
      const existing = Array.isArray(req.body?.existing) ? req.body.existing : store.read().sessions;
      const conflicts = detectStudyConflicts(candidate, existing);
      return res.json({ ok: true, hasConflict: conflicts.length > 0, conflicts });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'invalid_schedule' });
    }
  });

  return router;
}
