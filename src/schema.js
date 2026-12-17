export const SCHEMA = `
CREATE TABLE IF NOT EXISTS config (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS teachers (
  id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  salt TEXT NOT NULL, hash TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tests (
  id TEXT PRIMARY KEY, teacher_id TEXT NOT NULL, title TEXT NOT NULL,
  questions TEXT NOT NULL, time_limit_min INTEGER NOT NULL DEFAULT 0,
  shuffle INTEGER NOT NULL DEFAULT 0, max_strikes INTEGER NOT NULL DEFAULT 3,
  show_score INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tests_teacher ON tests(teacher_id);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, test_id TEXT, teacher_id TEXT NOT NULL, code TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL DEFAULT 'live', title TEXT NOT NULL, questions TEXT NOT NULL,
  time_limit_min INTEGER NOT NULL DEFAULT 0, shuffle INTEGER NOT NULL DEFAULT 0,
  max_strikes INTEGER NOT NULL DEFAULT 3, show_score INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL, ended_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_sessions_teacher ON sessions(teacher_id);
CREATE TABLE IF NOT EXISTS attempts (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL, name TEXT NOT NULL, token TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'in_progress', answers TEXT NOT NULL DEFAULT '{}',
  q_order TEXT NOT NULL DEFAULT '[]', score REAL, max_score REAL,
  strikes INTEGER NOT NULL DEFAULT 0, auto_submitted INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL, submitted_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_attempts_session ON attempts(session_id);
CREATE TABLE IF NOT EXISTS violations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, attempt_id TEXT NOT NULL, session_id TEXT NOT NULL,
  kind TEXT NOT NULL, detail TEXT, strike INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_viol_session ON violations(session_id);
CREATE INDEX IF NOT EXISTS idx_viol_attempt ON violations(attempt_id);
`;
