import { Router } from 'express';
import { withTransaction } from '../db/database.js';
import { requireAuth } from '../utils/auth.js';
import {
  calculateTopicPriority,
  generateDailyPlan,
  calculateStudyMetrics,
} from '../services/plannerEngine.js';

const CONFIDENCE_LEVELS = new Set(['Not Started', 'Learning', 'Confident', 'Mastered']);
const SESSION_TYPES = new Set(['Focus', 'Revision', 'Mock Test']);
const CONFIDENCE_SCORE = { 'Not Started': 0, Learning: 0.4, Confident: 0.8, Mastered: 1.0 };

function buildDashboard(db, user, planMinutesOverride = null) {
  const today = new Date().toISOString().slice(0, 10);

  const subjects = db
    .prepare('SELECT * FROM subjects WHERE user_id = ? ORDER BY exam_date ASC, id ASC')
    .all(user.id);

  const topics = db
    .prepare(
      `SELECT t.*, s.name AS subject_name, s.color AS subject_color, s.exam_date
       FROM topics t
       JOIN subjects s ON s.id = t.subject_id
       WHERE t.user_id = ?
       ORDER BY s.exam_date ASC, t.id ASC`
    )
    .all(user.id);

  const sessions = db
    .prepare(
      `SELECT ss.*, s.name AS subject_name, s.color AS subject_color, t.title AS topic_title
       FROM study_sessions ss
       JOIN subjects s ON s.id = ss.subject_id
       LEFT JOIN topics t ON t.id = ss.topic_id
       WHERE ss.user_id = ?
       ORDER BY ss.studied_on DESC, ss.id DESC`
    )
    .all(user.id);

  const scoredTopics = topics.map((t) => ({
    ...t,
    ...calculateTopicPriority(t, t.exam_date, today),
  }));

  const topicsBySubject = new Map();
  for (const t of scoredTopics) {
    if (!topicsBySubject.has(t.subject_id)) topicsBySubject.set(t.subject_id, []);
    topicsBySubject.get(t.subject_id).push(t);
  }

  const minutesBySubject = new Map();
  let totalMinutesAllTime = 0;
  for (const ss of sessions) {
    minutesBySubject.set(ss.subject_id, (minutesBySubject.get(ss.subject_id) || 0) + ss.duration_minutes);
    totalMinutesAllTime += ss.duration_minutes;
  }

  const enrichedSubjects = subjects.map((s) => {
    const subTopics = topicsBySubject.get(s.id) || [];
    const loggedMinutes = minutesBySubject.get(s.id) || 0;
    const masterySum = subTopics.reduce((acc, t) => acc + (CONFIDENCE_SCORE[t.confidence] ?? 0), 0);
    const readinessPct = subTopics.length ? Math.round((masterySum / subTopics.length) * 100) : 0;
    const daysLeft = Math.max(
      0,
      Math.round((new Date(`${s.exam_date}T00:00:00Z`) - new Date(`${today}T00:00:00Z`)) / (1000 * 60 * 60 * 24))
    );

    return {
      ...s,
      topicCount: subTopics.length,
      masteredCount: subTopics.filter((t) => t.confidence === 'Mastered').length,
      loggedMinutes,
      readinessPct,
      daysLeft,
    };
  });

  const planBudget = planMinutesOverride || user.daily_goal_minutes || 180;
  const dailyPlan = generateDailyPlan({
    topics,
    availableMinutes: planBudget,
    referenceDate: today,
  });

  const metrics = calculateStudyMetrics(sessions, today);

  return {
    subjects: enrichedSubjects,
    topics: scoredTopics,
    dailyPlan,
    recentSessions: sessions.slice(0, 20),
    metrics: {
      ...metrics,
      totalMinutesAllTime,
      dailyGoalMinutes: user.daily_goal_minutes,
    },
  };
}

export function createPlannerRouter(db) {
  const router = Router();
  router.use(requireAuth(db));

  router.get('/dashboard', (req, res) => {
    const minutesParam = req.query.minutes ? Number(req.query.minutes) : null;
    const budget = minutesParam && Number.isFinite(minutesParam) && minutesParam >= 15 ? minutesParam : null;
    res.json(buildDashboard(db, req.user, budget));
  });

  router.patch('/preferences', (req, res) => {
    const goal = Number(req.body?.dailyGoalMinutes);
    if (!Number.isFinite(goal) || goal < 30 || goal > 720) {
      return res.status(400).json({ error: 'Daily goal must be between 30 and 720 minutes' });
    }
    db.prepare('UPDATE users SET daily_goal_minutes = ? WHERE id = ?').run(Math.round(goal), req.user.id);
    req.user.daily_goal_minutes = Math.round(goal);
    res.json(buildDashboard(db, req.user));
  });

  router.post('/subjects', (req, res) => {
    const { name, code = '', color = '#4f46e5', examDate, targetHours = 20 } = req.body || {};
    const cleanName = String(name || '').trim();
    if (cleanName.length < 2) {
      return res.status(400).json({ error: 'Subject name must be at least 2 characters' });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(examDate || ''))) {
      return res.status(400).json({ error: 'Valid exam date (YYYY-MM-DD) is required' });
    }
    const cleanColor = /^#[0-9a-fA-F]{6}$/.test(String(color)) ? color : '#4f46e5';
    const cleanTarget = Math.max(1, Number(targetHours) || 20);

    const info = db
      .prepare('INSERT INTO subjects (user_id, name, code, color, exam_date, target_hours) VALUES (?, ?, ?, ?, ?, ?)')
      .run(req.user.id, cleanName, String(code || '').trim(), cleanColor, examDate, cleanTarget);

    res.status(201).json({ subjectId: Number(info.lastInsertRowid), dashboard: buildDashboard(db, req.user) });
  });

  router.delete('/subjects/:id', (req, res) => {
    const info = db
      .prepare('DELETE FROM subjects WHERE id = ? AND user_id = ?')
      .run(Number(req.params.id), req.user.id);
    if (info.changes === 0) return res.status(404).json({ error: 'Subject not found' });
    res.json({ deleted: true, dashboard: buildDashboard(db, req.user) });
  });

  router.post('/subjects/:id/topics', (req, res) => {
    const subjectId = Number(req.params.id);
    const subject = db
      .prepare('SELECT id FROM subjects WHERE id = ? AND user_id = ?')
      .get(subjectId, req.user.id);
    if (!subject) return res.status(404).json({ error: 'Subject not found' });

    const { title, difficulty = 3, weightage = 15, estimatedMinutes = 45, confidence = 'Not Started' } = req.body || {};
    const cleanTitle = String(title || '').trim();
    if (cleanTitle.length < 2) {
      return res.status(400).json({ error: 'Topic title must be at least 2 characters' });
    }

    const diff = Math.max(1, Math.min(5, Math.round(Number(difficulty) || 3)));
    const weight = Math.max(1, Math.min(100, Math.round(Number(weightage) || 15)));
    const est = Math.max(15, Math.min(300, Math.round(Number(estimatedMinutes) || 45)));
    const conf = CONFIDENCE_LEVELS.has(confidence) ? confidence : 'Not Started';

    const info = db
      .prepare(
        `INSERT INTO topics (subject_id, user_id, title, difficulty, weightage, estimated_minutes, confidence)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(subjectId, req.user.id, cleanTitle, diff, weight, est, conf);

    res.status(201).json({ topicId: Number(info.lastInsertRowid), dashboard: buildDashboard(db, req.user) });
  });

  router.patch('/topics/:id', (req, res) => {
    const topicId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM topics WHERE id = ? AND user_id = ?').get(topicId, req.user.id);
    if (!existing) return res.status(404).json({ error: 'Topic not found' });

    const confidence = CONFIDENCE_LEVELS.has(req.body?.confidence) ? req.body.confidence : existing.confidence;
    const difficulty = req.body?.difficulty !== undefined ? Math.max(1, Math.min(5, Math.round(Number(req.body.difficulty)))) : existing.difficulty;
    const weightage = req.body?.weightage !== undefined ? Math.max(1, Math.min(100, Math.round(Number(req.body.weightage)))) : existing.weightage;

    db.prepare('UPDATE topics SET confidence = ?, difficulty = ?, weightage = ? WHERE id = ? AND user_id = ?').run(
      confidence,
      difficulty,
      weightage,
      topicId,
      req.user.id
    );

    res.json({ dashboard: buildDashboard(db, req.user) });
  });

  router.delete('/topics/:id', (req, res) => {
    const info = db.prepare('DELETE FROM topics WHERE id = ? AND user_id = ?').run(Number(req.params.id), req.user.id);
    if (info.changes === 0) return res.status(404).json({ error: 'Topic not found' });
    res.json({ deleted: true, dashboard: buildDashboard(db, req.user) });
  });

  router.post('/sessions', (req, res) => {
    const { subjectId, topicId = null, durationMinutes, sessionType = 'Focus', notes = '', studiedOn } = req.body || {};
    const sid = Number(subjectId);
    const subject = db.prepare('SELECT id FROM subjects WHERE id = ? AND user_id = ?').get(sid, req.user.id);
    if (!subject) return res.status(400).json({ error: 'Valid subject is required' });

    const duration = Math.round(Number(durationMinutes));
    if (!Number.isInteger(duration) || duration <= 0 || duration > 600) {
      return res.status(400).json({ error: 'Duration must be between 1 and 600 minutes' });
    }

    let validTopicId = null;
    if (topicId) {
      const topic = db
        .prepare('SELECT id FROM topics WHERE id = ? AND subject_id = ? AND user_id = ?')
        .get(Number(topicId), sid, req.user.id);
      if (!topic) return res.status(400).json({ error: 'Selected topic does not match subject' });
      validTopicId = topic.id;
    }

    const type = SESSION_TYPES.has(sessionType) ? sessionType : 'Focus';
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(studiedOn || ''))
      ? String(studiedOn)
      : new Date().toISOString().slice(0, 10);

    const sessionId = withTransaction(db, () => {
      const info = db
        .prepare(
          `INSERT INTO study_sessions (user_id, subject_id, topic_id, duration_minutes, session_type, notes, studied_on)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(req.user.id, sid, validTopicId, duration, type, String(notes || '').trim(), day);

      if (validTopicId) {
        db.prepare('UPDATE topics SET last_studied_at = ? WHERE id = ?').run(day, validTopicId);
      }
      return Number(info.lastInsertRowid);
    });

    res.status(201).json({ sessionId, dashboard: buildDashboard(db, req.user) });
  });

  router.delete('/sessions/:id', (req, res) => {
    const info = db
      .prepare('DELETE FROM study_sessions WHERE id = ? AND user_id = ?')
      .run(Number(req.params.id), req.user.id);
    if (info.changes === 0) return res.status(404).json({ error: 'Study session not found' });
    res.json({ deleted: true, dashboard: buildDashboard(db, req.user) });
  });

  return router;
}
