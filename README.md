# StudySync — Smart Exam & Revision Planner

A full-stack study scheduling, syllabus mastery, and Pomodoro focus-tracking web application built for **college students managing multiple exams and deadlines**.

## Problem Solved
Students often waste study hours guessing what to revise next or cramming low-priority chapters. **StudySync** converts course syllabi into an automated daily study queue ranked by **exam proximity, topic weightage, difficulty, mastery confidence, and spaced-repetition decay**, paired with a Pomodoro timer that persists study sessions straight to SQLite.

## Tech Stack
- **Frontend:** HTML5, CSS3, Modular Vanilla JavaScript
- **Backend:** Node.js (v26+), Express 5 REST API
- **Database:** SQLite (`node:sqlite`) with foreign keys, check constraints, and transactions
- **Auth & Security:** Salted `scrypt` password hashing + HMAC-SHA256 JWT tokens (`node:crypto`)
- **Testing:** Node.js built-in test runner (`node --test`)

## Key Features
- **Smart Daily Study Plan Generator:** Allocates study blocks within your chosen daily time budget based on priority scores.
- **Interactive Pomodoro Focus Timer:** Load any recommended block directly into the timer and save completed or partial sessions to the database.
- **Syllabus Confidence Tracker:** Toggle topic mastery (`Not Started`, `Learning`, `Confident`, `Mastered`) to recalculate subject readiness and priority scores live.
- **Streak & 7-Day Study Analytics:** Tracks consecutive study days, daily goal progress, and 7-day study bar chart.

## Database Schema
- `users` — student accounts, password hashes, and daily focus goal
- `subjects` — exam dates, course codes, color tags, and target study hours
- `topics` — syllabus chapters with difficulty, weightage, confidence, and `last_studied_at`
- `study_sessions` — logged Focus, Revision, and Mock Test sessions

## Getting Started
```bash
npm install
npm test
npm start
```
Open `http://localhost:3002` in your browser and click **Launch Demo Student Workspace** or create your own account.

## API Overview
- `POST /api/auth/register` | `POST /api/auth/login` | `POST /api/auth/demo` | `GET /api/auth/me`
- `GET /api/dashboard?minutes=180` | `PATCH /api/preferences`
- `POST /api/subjects` | `DELETE /api/subjects/:id`
- `POST /api/subjects/:id/topics` | `PATCH /api/topics/:id` | `DELETE /api/topics/:id`
- `POST /api/sessions` | `DELETE /api/sessions/:id`
