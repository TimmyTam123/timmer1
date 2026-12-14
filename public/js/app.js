let me = null;
let local = { sessions: {}, dirty: {} };
const emptyLocal = () => ({ sessions: {}, dirty: {} });
const localKey = (user) => `timmer:data:${user.id}`;

const mySessions = () => Object.values(local.sessions);
const running = () => mySessions().filter((s) => s.end === null);
const isRunning = () => running().length > 0;

function todayTotal(sessions, now) {
  return timeIn(sessions, new Date(now).setHours(0, 0, 0, 0), now);
}

function format(ms) {
  const secs = Math.floor(ms / 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(Math.floor(secs / 3600))}:${pad(Math.floor(secs / 60) % 60)}:${pad(secs % 60)}`;
}

const toggle = $("toggle");

function render() {
  const text = format(todayTotal(mySessions(), Date.now()));
  $("display").textContent = text;
  document.title = isRunning() ? `${text} · timmer` : "timmer";
  views.timer.classList.toggle("running", isRunning());
  toggle.setAttribute("aria-label", isRunning() ? "Pause" : "Start");
  toggle.title = toggle.getAttribute("aria-label");
}

function saveLocal() {
  if (me) stored.set(localKey(me), local);
}

function change(session) {
  local.sessions[session.id] = session;
  local.dirty[session.id] = true;
  saveLocal();
}

let syncing = false;

async function sync() {
  if (syncing || !me) return;
  syncing = true;
  try {
    let ids;
    while ((ids = Object.keys(local.dirty).slice(0, 500)).length) {
      const sent = ids.map((id) => local.sessions[id]);
      await api("/api/timer/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessions: sent }),
      });
      for (const s of sent) if (local.sessions[s.id] === s) delete local.dirty[s.id];
      saveLocal();
    }
  } finally {
    syncing = false;
  }
}

async function pull() {
  const now = new Date();
  const since = new Date(now.getFullYear(), now.getMonth() - 11, 1).getTime();
  const fresh = await api(`/api/users/${me.id}/sessions?from=${since}`);
  for (const s of fresh) if (!local.dirty[s.id]) local.sessions[s.id] = s;
  saveLocal();
  render();
}

async function refresh() {
  if (!me) return;
  try {
    await sync();
    await pull();
  } catch {}
}

toggle.addEventListener("click", () => {
  const now = Date.now();
  if (isRunning()) for (const s of running()) change({ ...s, end: now });
  else change({ id: crypto.randomUUID(), start: now, end: null });
  render();
  refresh();
});

$("open-stats").addEventListener("click", openStats);

const settings = $("settings-dialog");

function applyScheme(name) {
  document.documentElement.dataset.scheme = name;
  stored.set("timmer:scheme", name);
  document.querySelector('meta[name="theme-color"]').content = css("--bg");
  for (const swatch of document.querySelectorAll(".swatch"))
    swatch.setAttribute("aria-pressed", String(swatch.dataset.pick === name));
  paintChart();
}

function openSettings() {
  $("settings-name").textContent = me.display_name;
  $("settings-username").textContent = `@${me.username}`;
  hideDeleteForm();
  settings.classList.remove("closing");
  settings.showModal();
  const gear = $("settings").getBoundingClientRect();
  settings.style.setProperty("--origin-x", `${gear.left + gear.width / 2 - settings.offsetLeft}px`);
  settings.style.setProperty("--origin-y", `${gear.top + gear.height / 2 - settings.offsetTop}px`);
}

function closeSettings() {
  if (!settings.open || settings.classList.contains("closing")) return;
  settings.classList.add("closing");
  setTimeout(() => {
    settings.classList.remove("closing");
    settings.close();
  }, 180);
}

function hideDeleteForm() {
  $("delete-form").hidden = true;
  $("delete-form").reset();
  $("delete-form").username.value = me?.username ?? "";
  $("delete-error").textContent = "";
  $("delete-account").hidden = false;
}

function leaveAccount() {
  stored.remove("timmer:me");
  me = null;
  local = emptyLocal();
  render();
  closeSettings();
  show("login");
}

$("settings").addEventListener("click", openSettings);

settings.addEventListener("cancel", (e) => {
  e.preventDefault();
  closeSettings();
});

settings.addEventListener("click", (e) => {
  if (e.target === settings) closeSettings();
});

for (const swatch of document.querySelectorAll(".swatch"))
  swatch.addEventListener("click", () => applyScheme(swatch.dataset.pick));

$("sign-out").addEventListener("click", async () => {
  if (
    Object.keys(local.dirty).length &&
    !confirm("Some time hasn't synced yet. It will sync the next time you log in on this device. Sign out anyway?")
  )
    return;
  try {
    await api("/api/logout", { method: "POST" });
  } catch {
    alert("You're offline. Connect to the internet to sign out.");
    return;
  }
  leaveAccount();
});

$("delete-account").addEventListener("click", () => {
  $("delete-account").hidden = true;
  $("delete-form").hidden = false;
  $("delete-form").password.focus();
});

$("delete-cancel").addEventListener("click", hideDeleteForm);

$("delete-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  let res;
  try {
    res = await fetch("/api/me", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: $("delete-form").password.value }),
    });
  } catch {
    $("delete-error").textContent = "You're offline. Connect to the internet to delete your account.";
    return;
  }
  if (!res.ok) {
    $("delete-error").textContent = (await res.json()).error;
    return;
  }
  stored.remove(localKey(me));
  leaveAccount();
});

applyScheme(stored.get("timmer:scheme", "cream"));

window.addEventListener("focus", refresh);
window.addEventListener("online", refresh);
setInterval(() => Object.keys(local.dirty).length && refresh(), 30000);

const loginForm = views.login;

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const action = e.submitter?.value || "login";
  const name = loginForm.displayName;
  if (action === "register" && name.hidden) {
    name.hidden = false;
    name.focus();
    return;
  }
  let res;
  try {
    res = await fetch(`/api/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(loginForm))),
    });
  } catch {
    $("login-error").textContent = "You're offline. Connect to the internet to log in.";
    return;
  }
  if (!res.ok) {
    $("login-error").textContent = (await res.json()).error;
    return;
  }
  loginForm.reset();
  loginForm.displayName.hidden = true;
  $("login-error").textContent = "";
  enterApp();
});

function startAs(user) {
  me = user;
  stored.set("timmer:me", user);
  local = stored.get(localKey(user), emptyLocal());
  render();
  show("timer");
  refresh();
}

async function enterApp() {
  const cached = stored.get("timmer:me", null);
  if (cached) startAs(cached);
  try {
    const fresh = await api("/api/me");
    if (fresh.id !== cached?.id) startAs(fresh);
    else stored.set("timmer:me", (me = fresh));
  } catch {
    if (!cached) {
      show("login");
      $("login-error").textContent = "You're offline. Connect to the internet to log in.";
    }
  }
}

enterApp();
setInterval(render, 250);
