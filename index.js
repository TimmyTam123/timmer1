const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { DatabaseSync } = require("node:sqlite");
const express = require("express");
const db = new DatabaseSync(process.env.DB_PATH || path.join(__dirname, "database/timmer.db"));
db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
const sessionCols = db.prepare("SELECT name FROM pragma_table_info('stopwatch_sessions')").all();
if (sessionCols.length && !sessionCols.some((c) => c.name === "client_id")) {
  db.exec("ALTER TABLE stopwatch_sessions ADD COLUMN client_id TEXT");
  db.exec("UPDATE stopwatch_sessions SET client_id = 'srv-' || id WHERE client_id IS NULL");
}
db.exec(fs.readFileSync(path.join(__dirname, "database/schema.sql"), "utf8"));
const fold = (s) => String(s ?? "").normalize("NFC").toLowerCase();
db.function("fold", { deterministic: true }, fold);

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  return `${salt}:${crypto.scryptSync(password, salt, 64).toString("hex")}`;
}

function checkPassword(password, stored) {
  const [salt, hash] = stored.split(":");
  return crypto.timingSafeEqual(Buffer.from(hash, "hex"), crypto.scryptSync(password, salt, 64));
}

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
const LOGIN_DAYS = 30;

function startLogin(res, userId) {
  const token = crypto.randomBytes(32).toString("hex");
  db.prepare("INSERT INTO login_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(
    sha256(token),
    userId,
    Date.now() + LOGIN_DAYS * 86400000,
  );
  res.cookie("token", token, { httpOnly: true, sameSite: "lax", secure: res.req.secure, maxAge: LOGIN_DAYS * 86400000 });
}

const failures = new Map();
const MAX_TRIES = 5;
const LOCK_MS = 15 * 60000;

function lockedOut(key) {
  const f = failures.get(key);
  return f && f.count >= MAX_TRIES && Date.now() - f.at < LOCK_MS;
}

function failedTry(key) {
  const now = Date.now();
  if (failures.size > 10000) for (const [k, f] of failures) if (now - f.at >= LOCK_MS) failures.delete(k);
  const f = failures.get(key);
  failures.set(key, { count: f && now - f.at < LOCK_MS ? f.count + 1 : 1, at: now });
}

const TOO_MANY = { error: "Too many wrong tries. Wait 15 minutes and try again." };

const tokenFrom = (req) => /(?:^|;\s*)token=([a-f0-9]{64})/.exec(req.headers.cookie || "")?.[1];

function requireLogin(req, res, next) {
  const token = tokenFrom(req);
  req.user =
    token &&
    db
      .prepare(
        `SELECT u.id, u.username, u.display_name FROM login_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`,
      )
      .get(sha256(token), Date.now());
  if (!req.user) return res.status(401).json({ error: "Not logged in" });
  next();
}

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.get("/", function (req, res) {
  res.sendFile(path.join(__dirname, "public/index.html"));
});

app.post("/api/register", (req, res) => {
  const username = String(req.body.username ?? "").normalize("NFC");
  const { password } = req.body;
  const displayName = String(req.body.displayName || username).trim();
  if (!/^[\p{L}\p{N}_]{3,20}$/u.test(username))
    return res.status(400).json({ error: "Username must be 3–20 letters, numbers or _" });
  if (typeof password !== "string" || password.length < 8)
    return res.status(400).json({ error: "Password must be at least 8 characters" });
  if (displayName.length > 64) return res.status(400).json({ error: "Name is too long" });

  if (db.prepare("SELECT 1 FROM users WHERE fold(username) = ?").get(fold(username)))
    return res.status(409).json({ error: "That username is taken" });

  try {
    const { lastInsertRowid } = db
      .prepare("INSERT INTO users (username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?)")
      .run(username, displayName, hashPassword(password), Date.now());
    startLogin(res, lastInsertRowid);
    res.status(201).json({ ok: true });
  } catch (e) {
    if (e.code === "ERR_SQLITE_ERROR" && /UNIQUE/.test(e.message))
      return res.status(409).json({ error: "That username is taken" });
    throw e;
  }
});

app.post("/api/login", (req, res) => {
  const { username, password } = req.body;
  const key = `${req.ip}|${fold(username)}`;
  if (lockedOut(key)) return res.status(429).json(TOO_MANY);
  const user = db.prepare("SELECT id, password_hash FROM users WHERE fold(username) = ?").get(fold(username));
  if (!user || typeof password !== "string" || !checkPassword(password, user.password_hash)) {
    failedTry(key);
    return res.status(401).json({ error: "Wrong username or password" });
  }
  failures.delete(key);
  startLogin(res, user.id);
  res.json({ ok: true });
});

app.post("/api/logout", (req, res) => {
  const token = tokenFrom(req);
  if (token) db.prepare("DELETE FROM login_sessions WHERE token_hash = ?").run(sha256(token));
  res.clearCookie("token").json({ ok: true });
});

app.get("/api/me", requireLogin, (req, res) => res.json(req.user));

app.delete("/api/me", requireLogin, (req, res) => {
  const { password } = req.body || {};
  const key = `delete|${req.user.id}`;
  if (lockedOut(key)) return res.status(429).json(TOO_MANY);
  const { password_hash } = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(req.user.id);
  if (typeof password !== "string" || !checkPassword(password, password_hash)) {
    failedTry(key);
    return res.status(403).json({ error: "Wrong password" });
  }
  db.prepare("DELETE FROM users WHERE id = ?").run(req.user.id);
  res.clearCookie("token").json({ ok: true });
});
app.post("/api/timer/sync", requireLogin, (req, res) => {
  const sessions = req.body?.sessions;
  if (!Array.isArray(sessions) || sessions.length > 500)
    return res.status(400).json({ error: "Expected up to 500 sessions" });
  const isTime = (t) => Number.isSafeInteger(t) && t > 0;
  for (const s of sessions) {
    if (
      typeof s?.id !== "string" ||
      !/^[A-Za-z0-9-]{1,64}$/.test(s.id) ||
      !isTime(s.start) ||
      (s.end !== null && !(isTime(s.end) && s.end >= s.start))
    )
      return res.status(400).json({ error: "Bad session", session: s });
  }
  const upsert = db.prepare(
    `INSERT INTO stopwatch_sessions (user_id, client_id, start_at, end_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (user_id, client_id) DO UPDATE SET end_at = COALESCE(excluded.end_at, end_at)`,
  );
  db.exec("BEGIN");
  try {
    for (const s of sessions) upsert.run(req.user.id, s.id, s.start, s.end);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  res.json({ ok: true });
});

app.get("/api/users/:id/sessions", requireLogin, (req, res) => {
  const from = Number(req.query.from) || 0;
  const to = Number(req.query.to) || Number.MAX_SAFE_INTEGER;
  const rows = db
    .prepare(
      `SELECT client_id AS id, start_at AS start, end_at AS end FROM stopwatch_sessions
       WHERE user_id = ? AND start_at < ? AND (end_at IS NULL OR end_at > ?)
       ORDER BY start_at`,
    )
    .all(Number(req.params.id), to, from);
  res.json(rows);
});

app.get("/api/users", requireLogin, (req, res) => {
  const search = String(req.query.search || "").trim();
  const pattern = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
  const select = `SELECT u.id, u.username, u.display_name,
                    EXISTS (SELECT 1 FROM bookmarks WHERE user_id = ? AND target_id = u.id) AS bookmarked
                  FROM users u`;
  const rows = search
    ? db
        .prepare(`${select} WHERE u.id != ? AND (u.username LIKE ? ESCAPE '\\' OR u.display_name LIKE ? ESCAPE '\\') ORDER BY u.username LIMIT 20`)
        .all(req.user.id, req.user.id, pattern, pattern)
    : db
        .prepare(`${select} JOIN bookmarks b ON b.target_id = u.id AND b.user_id = ? ORDER BY b.created_at`)
        .all(req.user.id, req.user.id);
  res.json(rows);
});

app.get("/api/users/:id", requireLogin, (req, res) => {
  const user = db
    .prepare(
      `SELECT id, username, display_name,
         EXISTS (SELECT 1 FROM bookmarks WHERE user_id = ? AND target_id = users.id) AS bookmarked
       FROM users WHERE id = ?`,
    )
    .get(req.user.id, Number(req.params.id));
  if (!user) return res.status(404).json({ error: "No such user" });
  res.json(user);
});

app.put("/api/bookmarks/:id", requireLogin, (req, res) => {
  const target = Number(req.params.id);
  if (target === req.user.id) return res.status(400).json({ error: "You can't bookmark yourself" });
  if (!db.prepare("SELECT 1 FROM users WHERE id = ?").get(target))
    return res.status(404).json({ error: "No such user" });
  db.prepare("INSERT OR IGNORE INTO bookmarks (user_id, target_id, created_at) VALUES (?, ?, ?)").run(
    req.user.id,
    target,
    Date.now(),
  );
  res.json({ ok: true });
});

app.delete("/api/bookmarks/:id", requireLogin, (req, res) => {
  db.prepare("DELETE FROM bookmarks WHERE user_id = ? AND target_id = ?").run(req.user.id, Number(req.params.id));
  res.json({ ok: true });
});

const PORT = process.env.PORT || 6769;
app.listen(PORT, () =>
  console.log(
    `Server is running on Port ${PORT}, visit http://localhost:${PORT}/ or http://127.0.0.1:${PORT} to access your website`,
  ),
);
