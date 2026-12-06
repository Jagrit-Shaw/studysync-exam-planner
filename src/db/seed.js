import { createDatabase, withTransaction } from './database.js';
import { hashPassword } from '../utils/auth.js';

function isoDaysFromNow(offset) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

export function seedDemoData(db) {
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get('demo@studysync.app');
  if (existing) {
    return existing.id;
  }

  return withTransaction(db, () => {
    const userRes = db
      .prepare('INSERT INTO users (name, email, password_hash, daily_goal_minutes) VALUES (?, ?, ?, ?)')
      .run('Aarav Sharma', 'demo@studysync.app', hashPassword('Demo@1234'), 180);
    const userId = Number(userRes.lastInsertRowid);

    const insertSubject = db.prepare(
      'INSERT INTO subjects (user_id, name, code, color, exam_date, target_hours) VALUES (?, ?, ?, ?, ?, ?)'
    );
    const insertTopic = db.prepare(
      `INSERT INTO topics (subject_id, user_id, title, difficulty, weightage, estimated_minutes, confidence, last_studied_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertSession = db.prepare(
      `INSERT INTO study_sessions (user_id, subject_id, topic_id, duration_minutes, session_type, notes, studied_on)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

    const s1 = Number(
      insertSubject.run(userId, 'Data Structures & Algorithms', 'CS201', '#4f46e5', isoDaysFromNow(5), 24).lastInsertRowid
    );
    const s2 = Number(
      insertSubject.run(userId, 'Database Management Systems', 'CS204', '#0ea5e9', isoDaysFromNow(9), 18).lastInsertRowid
    );
    const s3 = Number(
      insertSubject.run(userId, 'Operating Systems', 'CS301', '#10b981', isoDaysFromNow(14), 20).lastInsertRowid
    );
    const s4 = Number(
      insertSubject.run(userId, 'Computer Networks', 'CS305', '#f59e0b', isoDaysFromNow(19), 16).lastInsertRowid
    );

    const t1 = Number(
      insertTopic.run(s1, userId, 'Dynamic Programming & Memoization', 5, 25, 60, 'Learning', isoDaysFromNow(-3)).lastInsertRowid
    );
    const t2 = Number(
      insertTopic.run(s1, userId, 'Graph Traversals & Shortest Paths', 4, 22, 50, 'Not Started', null).lastInsertRowid
    );
    const t3 = Number(
      insertTopic.run(s1, userId, 'Trees, Heaps & Tries', 3, 18, 45, 'Confident', isoDaysFromNow(-1)).lastInsertRowid
    );

    const t4 = Number(
      insertTopic.run(s2, userId, 'Normalization & Functional Dependencies', 3, 20, 45, 'Learning', isoDaysFromNow(-2)).lastInsertRowid
    );
    const t5 = Number(
      insertTopic.run(s2, userId, 'ACID Transactions & Concurrency Control', 4, 25, 60, 'Not Started', null).lastInsertRowid
    );
    insertTopic.run(s2, userId, 'SQL Indexing & B+ Trees', 3, 15, 40, 'Mastered', isoDaysFromNow(-1));

    const t7 = Number(
      insertTopic.run(s3, userId, 'CPU Scheduling & Deadlocks', 4, 22, 50, 'Confident', isoDaysFromNow(-2)).lastInsertRowid
    );
    insertTopic.run(s3, userId, 'Virtual Memory & Page Replacement', 5, 24, 60, 'Not Started', null);

    insertTopic.run(s4, userId, 'TCP Congestion Control & Flow', 4, 20, 50, 'Learning', isoDaysFromNow(-4));
    insertTopic.run(s4, userId, 'Subnetting & Routing Protocols', 3, 18, 45, 'Confident', isoDaysFromNow(-1));

    // Seed 5-day streak + today's progress
    insertSession.run(userId, s1, t1, 50, 'Focus', 'Solved knapsack & LCS variants', isoDaysFromNow(-4));
    insertSession.run(userId, s2, t4, 45, 'Revision', 'BCNF decomposition drills', isoDaysFromNow(-3));
    insertSession.run(userId, s3, t7, 60, 'Focus', 'Banker algorithm edge cases', isoDaysFromNow(-2));
    insertSession.run(userId, s1, t3, 75, 'Mock Test', 'Timed tree & heap practice', isoDaysFromNow(-1));
    insertSession.run(userId, s2, t5, 25, 'Focus', '2PC & serializability intro', isoDaysFromNow(0));
    insertSession.run(userId, s1, t2, 35, 'Focus', 'BFS/DFS template review', isoDaysFromNow(0));

    return userId;
  });
}

const isDirectRun = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'));
if (isDirectRun) {
  const db = createDatabase();
  const id = seedDemoData(db);
  console.log(`Seeded StudySync demo data (userId=${id}).`);
  db.close();
}
