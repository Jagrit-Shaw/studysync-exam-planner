const CONFIDENCE_WEIGHT = {
  'Not Started': 1.55,
  Learning: 1.25,
  Confident: 0.7,
  Mastered: 0.25,
};

function parseDateDaysDiff(fromIso, toIso) {
  const from = new Date(`${fromIso.slice(0, 10)}T00:00:00Z`);
  const to = new Date(`${toIso.slice(0, 10)}T00:00:00Z`);
  return Math.round((to - from) / (1000 * 60 * 60 * 24));
}

/**
 * Scores a syllabus topic using exam proximity, topic weightage, difficulty,
 * mastery confidence penalty, and spaced-repetition staleness.
 */
export function calculateTopicPriority(topic, examDate, referenceDate = new Date().toISOString().slice(0, 10)) {
  const daysLeft = Math.max(1, parseDateDaysDiff(referenceDate, examDate));
  const urgencyScore = Math.min(120, 160 / daysLeft);
  const weightageScore = Number(topic.weightage || 10) * 1.4;
  const difficultyScore = Number(topic.difficulty || 3) * 8;
  const confidenceMult = CONFIDENCE_WEIGHT[topic.confidence] ?? 1.0;

  let stalenessBonus = 0;
  if (!topic.last_studied_at) {
    stalenessBonus = 18;
  } else {
    const daysSinceStudy = Math.max(0, parseDateDaysDiff(topic.last_studied_at.slice(0, 10), referenceDate));
    if (daysSinceStudy >= 4) stalenessBonus = 22;
    else if (daysSinceStudy >= 2) stalenessBonus = 10;
  }

  const rawScore = (urgencyScore + weightageScore + difficultyScore + stalenessBonus) * confidenceMult;
  return {
    priorityScore: Math.round(rawScore * 10) / 10,
    daysLeft,
  };
}

/**
 * Generates an actionable prioritized daily study queue within availableMinutes.
 */
export function generateDailyPlan({ topics, availableMinutes = 180, referenceDate = new Date().toISOString().slice(0, 10) }) {
  const budget = Math.max(15, Number(availableMinutes) || 180);

  const scored = topics
    .map((t) => {
      const { priorityScore, daysLeft } = calculateTopicPriority(t, t.exam_date, referenceDate);
      return {
        ...t,
        priorityScore,
        daysLeft,
      };
    })
    .filter((t) => t.confidence !== 'Mastered' || t.daysLeft <= 3)
    .sort((a, b) => b.priorityScore - a.priorityScore);

  const blocks = [];
  let remaining = budget;

  for (const topic of scored) {
    if (remaining < 15) break;
    const desired = topic.confidence === 'Confident' ? Math.min(40, topic.estimated_minutes) : Math.min(60, topic.estimated_minutes);
    const allocatedMinutes = Math.min(remaining, Math.max(15, desired));

    let reason = 'High syllabus weightage';
    if (topic.daysLeft <= 4) reason = `Exam in ${topic.daysLeft} day(s)`;
    else if (topic.confidence === 'Not Started') reason = 'Unstarted high-impact topic';
    else if (topic.confidence === 'Learning') reason = 'Needs active recall reinforcement';

    blocks.push({
      topicId: topic.id,
      subjectId: topic.subject_id,
      subjectName: topic.subject_name,
      subjectColor: topic.subject_color,
      topicTitle: topic.title,
      confidence: topic.confidence,
      difficulty: topic.difficulty,
      weightage: topic.weightage,
      daysLeft: topic.daysLeft,
      priorityScore: topic.priorityScore,
      recommendedMinutes: allocatedMinutes,
      reason,
    });

    remaining -= allocatedMinutes;
  }

  return {
    totalPlannedMinutes: budget - remaining,
    availableMinutes: budget,
    blocks,
  };
}

/**
 * Computes consecutive study streak and 7-day daily minute totals.
 */
export function calculateStudyMetrics(sessions, referenceDate = new Date().toISOString().slice(0, 10)) {
  const byDate = new Map();
  for (const s of sessions) {
    const day = String(s.studied_on).slice(0, 10);
    byDate.set(day, (byDate.get(day) || 0) + Number(s.duration_minutes || 0));
  }

  const refTime = new Date(`${referenceDate}T00:00:00Z`).getTime();
  const oneDay = 1000 * 60 * 60 * 24;

  // Build last 7 days series
  const last7Days = [];
  for (let offset = 6; offset >= 0; offset--) {
    const iso = new Date(refTime - offset * oneDay).toISOString().slice(0, 10);
    last7Days.push({
      date: iso,
      minutes: byDate.get(iso) || 0,
    });
  }

  // Compute current streak (counting from today, or yesterday if today has 0 so far)
  let streak = 0;
  let cursorOffset = byDate.has(referenceDate) ? 0 : 1;
  while (true) {
    const iso = new Date(refTime - cursorOffset * oneDay).toISOString().slice(0, 10);
    if ((byDate.get(iso) || 0) > 0) {
      streak += 1;
      cursorOffset += 1;
    } else {
      break;
    }
  }

  return {
    streakDays: streak,
    todayMinutes: byDate.get(referenceDate) || 0,
    last7Days,
  };
}
