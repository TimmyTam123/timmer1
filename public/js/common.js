const $ = (id) => document.getElementById(id);
const views = { login: $("login-view"), timer: $("timer-view"), stats: $("stats-view") };
const FADE_MS = 250;
let currentView = null;
let viewQueue = Promise.resolve();

function show(name) {
  viewQueue = viewQueue.then(async () => {
    const next = views[name];
    if (next === currentView) return;
    if (currentView) {
      currentView.classList.add("faded");
      await new Promise((r) => setTimeout(r, FADE_MS));
      currentView.hidden = true;
    }
    next.classList.add("faded");
    next.hidden = false;
    next.getBoundingClientRect();
    next.classList.remove("faded");
    currentView = next;
    (next.querySelector("[autofocus]") ?? next).focus();
  });
  return viewQueue;
}

const stored = {
  get(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  },
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {}
  },
};

async function api(path, options) {
  const res = await fetch(path, options);
  if (res.status === 401) {
    stored.remove("timmer:me");
    show("login");
    return new Promise(() => {});
  }
  if (!res.ok) throw new Error(`${path} failed: ${res.status}`);
  return res.json();
}

function timeIn(sessions, from, to) {
  const now = Date.now();
  const spans = sessions
    .map((s) => [Math.max(s.start, from), Math.min(s.end ?? now, to)])
    .filter(([start, end]) => end > start)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let reached = -Infinity;
  for (const [start, end] of spans) {
    if (end <= reached) continue;
    total += end - Math.max(start, reached);
    reached = end;
  }
  return total;
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/serviceworker.js").catch(() => {});
