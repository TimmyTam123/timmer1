let me = null;
let sessions = [];
const isRunning = () => sessions.length > 0 && sessions.at(-1).end === null;

function todayTotal(sessions, now) {
  return timeIn(sessions, new Date(now).setHours(0, 0, 0, 0), now);
}

function format(ms) {
  const secs = Math.floor(ms / 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(Math.floor(secs / 3600))}:${pad(Math.floor(secs / 60) % 60)}:${pad(secs % 60)}`;
}

const toggle = $("toggle");

async function loadSessions() {
  const midnight = new Date().setHours(0, 0, 0, 0);
  sessions = await api(`/api/users/${me.id}/sessions?from=${midnight}`);
  render();
}

function render() {
  const text = format(todayTotal(sessions, Date.now()));
  $("display").textContent = text;
  document.title = isRunning() ? `${text} · timmer` : "timmer";
  views.timer.classList.toggle("running", isRunning());
  toggle.setAttribute("aria-label", isRunning() ? "Pause" : "Start");
}

toggle.addEventListener("click", async () => {
  toggle.disabled = true;
  try {
    await api("/api/timer/toggle", { method: "POST" });
    await loadSessions();
  } finally {
    toggle.disabled = false;
  }
});

$("open-stats").addEventListener("click", openStats);

$("settings").addEventListener("click", async () => {
  if (!confirm(`Log out of ${me.username}?`)) return;
  await api("/api/logout", { method: "POST" });
  me = null;
  sessions = [];
  render();
  show("login");
});

window.addEventListener("focus", () => me && loadSessions());

const loginForm = views.login;

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const action = e.submitter?.value || "login";
  const res = await fetch(`/api/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(Object.fromEntries(new FormData(loginForm))),
  });
  if (!res.ok) {
    $("login-error").textContent = (await res.json()).error;
    return;
  }
  loginForm.reset();
  $("login-error").textContent = "";
  enterApp();
});

async function enterApp() {
  me = await api("/api/me");
  await loadSessions();
  await show("timer");
}

enterApp();
setInterval(render, 250);
