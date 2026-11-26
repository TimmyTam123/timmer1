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
    next.querySelector("[autofocus]")?.focus();
  });
  return viewQueue;
}

async function api(path, options) {
  const res = await fetch(path, options);
  if (res.status === 401) {
    show("login");
    return new Promise(() => {});
  }
  if (!res.ok) throw new Error(`${path} failed: ${res.status}`);
  return res.json();
}

function timeIn(sessions, from, to) {
  let total = 0;
  const now = Date.now();
  for (const s of sessions) {
    const start = Math.max(s.start, from);
    const end = Math.min(s.end ?? now, to);
    if (end > start) total += end - start;
  }
  return total;
}
