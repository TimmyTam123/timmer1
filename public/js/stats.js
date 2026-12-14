const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const STAR = '<path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z"/>';
const MARK = '<path d="M6 3h12v18l-6-4.5L6 21z"/>';

let viewing = null;
let range = "week";
let chart = null;
let unit = { per: 60000, min: 60 };
const LANG = "en-GB";

function ordinal(n) {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th";
  return n + s;
}

function buildRange(name) {
  const now = new Date();
  const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
  const month = (date) => date.toLocaleDateString(LANG, { month: "long" });

  if (name === "day") {
    return {
      bounds: Array.from({ length: 25 }, (_, h) => new Date(y, m, d, h).getTime()),
      labels: Array.from({ length: 24 }, (_, h) => String(h)),
      unit: { per: 60000, min: 60 },
      title: `${now.toLocaleDateString(LANG, { weekday: "long" })}, ${ordinal(d)} of ${month(now)}`,
    };
  }
  if (name === "week") {
    const monday = new Date(y, m, d - ((now.getDay() + 6) % 7));
    return {
      bounds: Array.from({ length: 8 }, (_, i) =>
        new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i).getTime(),
      ),
      labels: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
      unit: { per: 3600000, min: 8 },
      title: `Week of ${ordinal(monday.getDate())} of ${month(monday)}`,
    };
  }
  const first = new Date(y, m - 11, 1);
  return {
    bounds: Array.from({ length: 13 }, (_, i) => new Date(y, m - 11 + i, 1).getTime()),
    labels: Array.from({ length: 12 }, (_, i) =>
      new Date(y, m - 11 + i, 1).toLocaleDateString(LANG, { month: "short" }),
    ),
    unit: { per: 3600000, min: 1 },
    title: `${month(first)} ${first.getFullYear()} – ${month(now)} ${y}`,
  };
}

function duration(ms) {
  const secs = Math.round(ms / 1000);
  if (secs < 60) return `${secs}s`;
  const h = Math.floor(secs / 3600);
  const m = Math.floor(secs / 60) % 60;
  const s = secs % 60;
  if (!h) return s ? `${m}m ${s}s` : `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

function minutesLabel(totalMinutes) {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

function makeChart() {
  Chart.defaults.font.family = '"Nunito", system-ui, sans-serif';
  const ink = css("--ink");
  return new Chart($("canvas"), {
    type: "bar",
    data: {
      labels: [],
      datasets: [
        {
          data: [],
          ms: [],
          backgroundColor: css("--bar"),
          hoverBackgroundColor: css("--bar-hover"),
          borderRadius: { topLeft: 14, topRight: 14 },
          borderSkipped: false,
        },
      ],
    },
    options: {
      maintainAspectRatio: false,
      animation: { duration: 250 },
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (c) => duration(c.dataset.ms[c.dataIndex]) } },
      },
      scales: {
        x: { grid: { display: false }, border: { color: ink }, ticks: { color: ink } },
        y: {
          beginAtZero: true,
          grid: { color: css("--grid") },
          border: { display: false },
          ticks: { color: ink, callback: (v) => (v === 0 ? "0" : minutesLabel(Math.round((v * unit.per) / 60000))) },
        },
      },
    },
  });
}

function paintChart() {
  if (!chart) return;
  const ink = css("--ink");
  const bars = chart.data.datasets[0];
  bars.backgroundColor = css("--bar");
  bars.hoverBackgroundColor = css("--bar-hover");
  chart.options.scales.x.border.color = ink;
  chart.options.scales.x.ticks.color = ink;
  chart.options.scales.y.ticks.color = ink;
  chart.options.scales.y.grid.color = css("--grid");
  chart.update("none");
}

async function loadChart() {
  if (!chart) return;
  const r = buildRange(range);
  $("title").textContent = r.title;
  let sessions;
  if (viewing.id === me.id) sessions = mySessions();
  else {
    try {
      sessions = await api(`/api/users/${viewing.id}/sessions?from=${r.bounds[0]}&to=${r.bounds.at(-1)}`);
    } catch {
      chart.data.labels = r.labels;
      chart.data.datasets[0].data = [];
      chart.update();
      $("total").textContent = "You're offline. Connect to see other people's stats.";
      $("canvas").setAttribute("aria-label", "No chart while offline");
      return;
    }
  }
  const ms = r.labels.map((_, i) => timeIn(sessions, r.bounds[i], r.bounds[i + 1]));
  unit = r.unit;

  chart.data.labels = r.labels;
  chart.data.datasets[0].data = ms.map((v) => v / unit.per);
  chart.options.scales.y.suggestedMax = unit.min;
  chart.data.datasets[0].ms = ms;
  chart.update();

  $("total").textContent = `Total: ${duration(timeIn(sessions, r.bounds[0], r.bounds.at(-1)))}`;
  $("canvas").setAttribute(
    "aria-label",
    r.labels.map((label, i) => `${label}${range === "day" ? ":00" : ""}: ${ms[i] ? duration(ms[i]) : "none"}`).join(", "),
  );
}

function renderHeader() {
  $("name").textContent = viewing.display_name;
  $("username").textContent = `@${viewing.username}`;
  $("bookmark").hidden = viewing.id === me.id;
  $("you-star").hidden = viewing.id !== me.id;
  $("bookmark").setAttribute("aria-pressed", String(!!viewing.bookmarked));
  $("bookmark").setAttribute("aria-label", viewing.bookmarked ? "Remove bookmark" : "Bookmark");
  $("bookmark").title = $("bookmark").getAttribute("aria-label");
  for (const tab of document.querySelectorAll(".tab")) tab.setAttribute("aria-pressed", String(tab.dataset.range === range));
}

function personRow(user, icon, iconFilled) {
  const li = document.createElement("li");
  const btn = document.createElement("button");
  btn.className = "person";
  btn.setAttribute("aria-current", String(viewing?.id === user.id));
  const name = document.createElement("span");
  name.textContent = user.id === me.id ? "you" : user.display_name;
  btn.append(name);
  btn.insertAdjacentHTML("beforeend", `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>`);
  if (!iconFilled) btn.lastChild.classList.add("hollow");
  btn.addEventListener("click", () => select(user));
  li.append(btn);
  return li;
}

async function renderPeople() {
  const search = $("search").value.trim();
  let people = [];
  let offline = false;
  try {
    people = await api(`/api/users${search ? `?search=${encodeURIComponent(search)}` : ""}`);
  } catch {
    offline = true;
  }
  const rows = [personRow(me, STAR, true), ...people.map((p) => personRow(p, MARK, p.bookmarked))];
  if (!people.length) {
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent = offline
      ? "Offline: only your own stats are available"
      : search
        ? "Nobody found"
        : "Search for people to bookmark them";
    rows.push(empty);
  }
  $("people").replaceChildren(...rows);
}

async function select(user) {
  viewing = user;
  renderHeader();
  renderPeople();
  await loadChart();
}

async function openStats() {
  viewing = me;
  $("search").value = "";
  renderHeader();
  await renderPeople();
  await show("stats");
  chart ??= makeChart();
  await loadChart();
}

$("back").addEventListener("click", () => show("timer"));

for (const tab of document.querySelectorAll(".tab")) {
  tab.addEventListener("click", () => {
    range = tab.dataset.range;
    renderHeader();
    loadChart();
  });
}

$("bookmark").addEventListener("click", async () => {
  const on = !viewing.bookmarked;
  try {
    await api(`/api/bookmarks/${viewing.id}`, { method: on ? "PUT" : "DELETE" });
  } catch {
    alert("You're offline. Connect to the internet to change bookmarks.");
    return;
  }
  viewing.bookmarked = on ? 1 : 0;
  renderHeader();
  renderPeople();
});

let searchTimer;

$("search").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(renderPeople, 200);
});

setInterval(() => !views.stats.hidden && loadChart(), 30000);
