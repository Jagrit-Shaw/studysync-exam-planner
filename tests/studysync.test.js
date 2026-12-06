import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createDatabase } from '../src/db/database.js';
import { createApp } from '../src/app.js';
import {
  calculateTopicPriority,
  generateDailyPlan,
  calculateStudyMetrics,
} from '../src/services/plannerEngine.js';

function startTestServer() {
  const db = createDatabase(':memory:');
  const app = createApp({ db });
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        db,
        server,
        baseUrl: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((res) => {
            server.close(() => {
              db.close();
              res();
            });
          }),
      });
    });
  });
}

test('calculateTopicPriority ranks imminent unstarted topics above distant mastered ones', () => {
  const urgent = calculateTopicPriority(
    { difficulty: 4, weightage: 25, confidence: 'Not Started', last_studied_at: null },
    '2026-12-09',
    '2026-12-06'
  );
  const relaxed = calculateTopicPriority(
    { difficulty: 2, weightage: 10, confidence: 'Mastered', last_studied_at: '2026-12-05' },
    '2026-12-25',
    '2026-12-06'
  );
  assert.ok(urgent.priorityScore > relaxed.priorityScore);
  assert.equal(urgent.daysLeft, 3);
});

test('generateDailyPlan stays within available time budget and orders highest priority first', () => {
  const plan = generateDailyPlan({
    availableMinutes: 90,
    referenceDate: '2026-12-06',
    topics: [
      {
        id: 1,
        subject_id: 1,
        subject_name: 'OS',
        subject_color: '#10b981',
        title: 'Virtual Memory',
        difficulty: 5,
        weightage: 25,
        estimated_minutes: 50,
        confidence: 'Not Started',
        exam_date: '2026-12-08',
        last_studied_at: null,
      },
      {
        id: 2,
        subject_id: 2,
        subject_name: 'CN',
        subject_color: '#f59e0b',
        title: 'Routing',
        difficulty: 2,
        weightage: 15,
        estimated_minutes: 45,
        confidence: 'Confident',
        exam_date: '2026-12-20',
        last_studied_at: '2026-12-05',
      },
    ],
  });

  assert.ok(plan.totalPlannedMinutes <= 90);
  assert.equal(plan.blocks[0].topicTitle, 'Virtual Memory');
});

test('calculateStudyMetrics computes consecutive streak and 7-day totals', () => {
  const metrics = calculateStudyMetrics(
    [
      { studied_on: '2026-12-06', duration_minutes: 45 },
      { studied_on: '2026-12-05', duration_minutes: 60 },
      { studied_on: '2026-12-04', duration_minutes: 30 },
      { studied_on: '2026-12-02', duration_minutes: 50 },
    ],
    '2026-12-06'
  );
  assert.equal(metrics.streakDays, 3);
  assert.equal(metrics.todayMinutes, 45);
  assert.equal(metrics.last7Days.length, 7);
});

test('Full-stack API lifecycle: auth, subjects, topics, study session logging, confidence update', async () => {
  const ctx = await startTestServer();
  try {
    const reg = await fetch(`${ctx.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Jagrit Shaw', email: 'jagrit@study.edu', password: 'Password123' }),
    });
    assert.equal(reg.status, 201);
    const { token } = await reg.json();
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

    // Create subject
    const subRes = await fetch(`${ctx.baseUrl}/api/subjects`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'System Design',
        code: 'CS401',
        color: '#4f46e5',
        examDate: '2026-12-15',
        targetHours: 12,
      }),
    });
    assert.equal(subRes.status, 201);
    const { subjectId } = await subRes.json();

    // Add topic
    const topRes = await fetch(`${ctx.baseUrl}/api/subjects/${subjectId}/topics`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: 'Consistent Hashing & Sharding',
        difficulty: 4,
        weightage: 30,
        estimatedMinutes: 45,
        confidence: 'Not Started',
      }),
    });
    assert.equal(topRes.status, 201);
    const { topicId } = await topRes.json();

    // Log study session
    const sesRes = await fetch(`${ctx.baseUrl}/api/sessions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        subjectId,
        topicId,
        durationMinutes: 40,
        sessionType: 'Focus',
        notes: 'Reviewed ring partitioning',
      }),
    });
    assert.equal(sesRes.status, 201);
    const sesBody = await sesRes.json();
    assert.equal(sesBody.dashboard.metrics.todayMinutes, 40);
    assert.equal(sesBody.dashboard.subjects[0].loggedMinutes, 40);

    // Update topic confidence to Mastered
    const patchRes = await fetch(`${ctx.baseUrl}/api/topics/${topicId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ confidence: 'Mastered' }),
    });
    assert.equal(patchRes.status, 200);
    const patchBody = await patchRes.json();
    assert.equal(patchBody.dashboard.subjects[0].readinessPct, 100);
  } finally {
    await ctx.close();
  }
});
