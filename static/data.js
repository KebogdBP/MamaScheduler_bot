export const faces = {
  sun: "☀️",
  fox: "🦊",
  bear: "🐻",
  leaf: "🌿",
  star: "⭐",
  heart: "💛",
};
export const week = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
export const meals = [
  "",
  "До еды",
  "Во время еды",
  "После еды",
  "Независимо от еды",
];
export const arts = ["bottle", "capsules", "blister"];
export const deviceZone =
  Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Moscow";
export const dateOf = (d) =>
  [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
export const shift = (s, n) => {
  const d = new Date(s + "T12:00:00");
  d.setDate(d.getDate() + n);
  return dateOf(d);
};
export const weekday = (day) => (new Date(day + "T12:00:00").getDay() + 6) % 7;
export const longDate = (s, options = { day: "numeric", month: "long" }) =>
  new Date(s + "T12:00:00").toLocaleDateString("ru-RU", options);
export const now = () => Math.floor(Date.now() / 1000);
export const localClock = (sec, tz) =>
  new Date(sec * 1000).toLocaleTimeString("ru-RU", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
  });
export function inZone(day, clock, tz) {
  const target = Date.parse(day + "T" + clock + ":00Z");
  let value = target;
  for (let i = 0; i < 3; i++) {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("sv-SE", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      })
        .formatToParts(value)
        .map((p) => [p.type, p.value]),
    );
    const wall = Date.parse(
      parts.year +
        "-" +
        parts.month +
        "-" +
        parts.day +
        "T" +
        parts.hour +
        ":" +
        parts.minute +
        ":00Z",
    );
    if (wall === target) break;
    value += target - wall;
  }
  return Math.floor(value / 1000);
}
export function finalDay(start, text) {
  const value = text.trim().toLowerCase().replace(/ё/g, "е");
  if (!value || /^(бессрочно|без срока|без даты окончания)$/.test(value))
    return "";
  const m = value.match(
    /^(?:(\d+|одна|один|одно|две|два)\s+)?(день|дня|дней|неделя|неделю|недели|недель|месяц|месяца|месяцев)$/,
  );
  if (!m)
    throw Error("Напишите, например, «10 дней», «одна неделя» или «2 месяца».");
  const n = Number(m[1]) || (["две", "два"].includes(m[1]) ? 2 : 1);
  if (m[1] === "0" || n < 1 || n > 3650)
    throw Error("Проверьте длительность курса.");
  if (m[2].startsWith("месяц")) {
    const d = new Date(start + "T12:00:00"),
      original = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + n);
    const max = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    if (original > max) {
      d.setDate(max);
      return dateOf(d);
    }
    d.setDate(original);
    return shift(dateOf(d), -1);
  }
  return shift(start, n * (m[2].startsWith("недел") ? 7 : 1) - 1);
}

const demoKey = "artlife-family-demo-v1";
function seed() {
  const today = dateOf(new Date()),
    start = shift(today, -4),
    end = shift(today, 22);
  const people = [
    { id: 1, name: "Маша", icon: "fox" },
    { id: 2, name: "Миша", icon: "bear" },
    { id: 3, name: "Я", icon: "sun" },
  ];
  const courses = [
    ["Омега-3", "capsules", 3, "08:00", "Во время еды"],
    ["Витамин C", "bottle", 1, "12:30", "После еды"],
    ["Витамин D", "bottle", 2, "16:00", "Во время еды"],
    ["Магний", "blister", 1, "20:00", "После еды"],
  ].map(([name, art, person, time, meal], i) => ({
    id: i + 1,
    name,
    art,
    person,
    times: [time],
    days: [0, 1, 2, 3, 4, 5, 6],
    start,
    end,
    meal,
    amount: "",
    note: "",
    effective: 0,
    stopped: null,
  }));
  const logs = {};
  if (inZone(today, "08:00", deviceZone) <= now())
    logs["1_" + today + "_08:00"] = {
      status: "taken",
      actual: inZone(today, "08:00", deviceZone),
      marked: inZone(today, "08:00", deviceZone),
    };
  return { people, courses, logs };
}
let demo;
function demoState(day) {
  const today = dateOf(new Date());
  day = day || today;
  demo.history ||= {};
  const doses = Object.values(demo.history)
    .filter((d) => d.day === day)
    .map((d) => ({ ...d, ...demo.logs[d.id] }));
  const recorded = new Set(doses.map((d) => d.id));
  for (const c of demo.courses) {
    if (
      day < c.start ||
      (c.end && day > c.end) ||
      !c.days.includes(weekday(day))
    )
      continue;
    for (const clock of c.times) {
      const id = c.id + "_" + day + "_" + clock,
        due = inZone(day, clock, deviceZone),
        existing = demo.logs[id];
      if (recorded.has(id)) continue;
      if (
        !existing &&
        (due + 59 < c.effective || (c.stopped && due > c.stopped))
      )
        continue;
      const occurrence = {
        day,
        id,
        course: c.id,
        person: c.person,
        clock,
        due,
        name: c.name,
        amount: c.amount,
        meal: c.meal,
        note: c.note,
        art: c.art,
        status: "pending",
        notify: due,
        ...existing,
      };
      doses.push(occurrence);
      if (due <= now()) demo.history[id] = occurrence;
    }
  }
  doses.sort((a, b) => a.clock.localeCompare(b.clock) || a.course - b.course);
  return {
    people: demo.people,
    courses: demo.courses,
    doses,
    day,
    today,
    tz: deviceZone,
  };
}
export const tg = window.Telegram?.WebApp;
const hasLaunch = /(?:^|[&#])tgWebAppData=/.test(location.hash);
export const isDemo =
  !tg?.initData &&
  !hasLaunch &&
  !new URLSearchParams(location.search).has("space");
export async function call(path, day = "", body = null, space = "") {
  if (!isDemo) {
    const url =
      "/api/" +
      path +
      "?" +
      new URLSearchParams({ day, tz: deviceZone, space });
    const res = await fetch(url, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        "X-Telegram-Init-Data": tg?.initData || "",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json();
    if (!res.ok) {
      const e = Error(data.error || "Не удалось загрузить расписание");
      e.status = res.status;
      throw e;
    }
    return data;
  }
  if (!demo) {
    try {
      demo = JSON.parse(localStorage.getItem(demoKey));
    } catch {}
    demo ||= seed();
  }
  let result = null;
  if (path === "person") {
    result = body.id || Math.max(0, ...demo.people.map((p) => p.id)) + 1;
    const p = demo.people.find((p) => p.id === result);
    if (p) Object.assign(p, { name: body.name, icon: body.icon });
    else demo.people.push({ name: body.name, icon: body.icon, id: result });
  }
  if (path === "course") {
    result = body.id || Math.max(0, ...demo.courses.map((c) => c.id)) + 1;
    const c = { ...body, id: result, effective: now(), stopped: null };
    const pos = demo.courses.findIndex((x) => x.id === result);
    if (pos < 0) demo.courses.push(c);
    else demo.courses[pos] = c;
  }
  if (path === "stop") {
    const c = demo.courses.find((c) => c.id === body.id);
    if (c) c.stopped = now();
  }
  if (path === "action") {
    const dose = demoState(day).doses.find((x) => x.id === body.id);
    if (!dose) throw Error("Приём не найден");
    if (dose.due > now() + 59) throw Error("Время приёма ещё не наступило");
    const l = demo.logs[body.id] || {};
    if (body.op === "taken" || body.op === "skipped")
      Object.assign(l, {
        status: body.op,
        marked: now(),
        actual: body.op === "taken" ? now() : null,
        notify: null,
      });
    if (body.op === "snooze") l.notify = now() + body.minutes * 60;
    if (body.op === "undo")
      Object.assign(l, {
        status: "pending",
        marked: null,
        actual: null,
        notify: null,
      });
    if (body.op === "actual") l.actual = body.actual;
    demo.logs[body.id] = l;
  }
  const state = demoState(day);
  try {
    localStorage.setItem(demoKey, JSON.stringify(demo));
  } catch {}
  return { ...state, result };
}
