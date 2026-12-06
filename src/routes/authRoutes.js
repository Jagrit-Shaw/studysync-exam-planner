import { Router } from 'express';
import { hashPassword, verifyPassword, signToken, requireAuth } from '../utils/auth.js';
import { seedDemoData } from '../db/seed.js';

export function createAuthRouter(db) {
  const router = Router();

  router.post('/register', (req, res) => {
    const { name, email, password, dailyGoalMinutes = 180 } = req.body || {};
    const cleanName = String(name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();

    if (cleanName.length < 2) {
      return res.status(400).json({ error: 'Name must be at least 2 characters' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please provide a valid email address' });
    }
    if (!password || String(password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    const goal = Math.max(30, Math.min(720, Number(dailyGoalMinutes) || 180));
    const info = db
      .prepare('INSERT INTO users (name, email, password_hash, daily_goal_minutes) VALUES (?, ?, ?, ?)')
      .run(cleanName, cleanEmail, hashPassword(String(password)), goal);

    const user = db
      .prepare('SELECT id, name, email, daily_goal_minutes, created_at FROM users WHERE id = ?')
      .get(Number(info.lastInsertRowid));
    const token = signToken({ userId: user.id, email: user.email });
    res.status(201).json({ user, token });
  });

  router.post('/login', (req, res) => {
    const { email, password } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const row = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail);

    if (!row || !verifyPassword(String(password || ''), row.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const user = {
      id: row.id,
      name: row.name,
      email: row.email,
      daily_goal_minutes: row.daily_goal_minutes,
      created_at: row.created_at,
    };
    const token = signToken({ userId: user.id, email: user.email });
    res.json({ user, token });
  });

  router.post('/demo', (_req, res) => {
    const userId = seedDemoData(db);
    const user = db
      .prepare('SELECT id, name, email, daily_goal_minutes, created_at FROM users WHERE id = ?')
      .get(userId);
    const token = signToken({ userId: user.id, email: user.email });
    res.json({ user, token });
  });

  router.get('/me', requireAuth(db), (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
