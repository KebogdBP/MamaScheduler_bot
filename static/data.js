import { botName } from "/config.js";

export const botUrl = "https://t.me/" + botName;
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

const demoSuffix = "-family-demo-v1";
const demoKey = "mamaplanner" + demoSuffix;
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
function deleteDemoCourses(ids) {
  demo.courses = demo.courses.filter((course) => !ids.has(course.id));
  for (const id of Object.keys(demo.history))
    if (ids.has(demo.history[id].course)) delete demo.history[id];
  for (const id of Object.keys(demo.logs))
    if (ids.has(Number(id.split("_")[0]))) delete demo.logs[id];
}

function demoState(day) {
  const today = dateOf(new Date());
  day = day || today;
  demo.history ||= {};
  demo.lessons ??= [
    [1, 1, "Математика", "regular", weekday(today), "08:30", "09:15", "Кабинет 12"],
    [2, 1, "Фортепиано", "music", weekday(today), "15:30", "16:15", "Музыкальная школа"],
    [3, 2, "Английский", "regular", weekday(today), "10:00", "10:45", "Кабинет 7"],
    [4, 2, "Рисование", "other", (weekday(today) + 1) % 7, "17:00", "18:00", "Студия"],
  ].map(([id, person, title, school, weekday, starts, ends, place]) =>
    ({ id, person, title, school, weekday, starts, ends, place }),
  );
  demo.reminders ??= [
    { id: 1, title: "Забрать посылку из Ozon", due: inZone(shift(today, 1), "17:00", deviceZone), tz: deviceZone, state: "pending", version: 1 },
  ];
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
    lessons: [...demo.lessons].sort((a, b) => a.weekday - b.weekday || a.starts.localeCompare(b.starts)),
    reminders: [...demo.reminders].sort((a, b) => b.state.localeCompare(a.state) || (a.state === "done" ? b.due - a.due : a.due - b.due)),
    assistant: true,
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
    const audio = body instanceof Blob;
    const res = await fetch(url, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": audio ? body.type : "application/json",
        "X-Telegram-Init-Data": tg?.initData || "",
      },
      ...(body ? { body: audio ? body : JSON.stringify(body) } : {}),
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
      const key = localStorage.getItem(demoKey) === null
        ? Object.keys(localStorage).find((key) => key.endsWith(demoSuffix)) || demoKey
        : demoKey;
      const saved = JSON.parse(localStorage.getItem(key));
      if (saved && Array.isArray(saved.people) && Array.isArray(saved.courses) && saved.logs) {
        demo = saved;
        if (key !== demoKey) {
          localStorage.setItem(demoKey, JSON.stringify(demo));
          localStorage.removeItem(key);
        }
      }
    } catch {}
    demo ||= seed();
  }
  demoState(day);
  if (path === "reminder-voice") throw Error("Голосовой ввод доступен в Telegram.");
  if (path === "reminder-parse") return demoDraft(body.text);
  let result = null;
  if (path === "lesson") {
    result = body.id || Math.max(0, ...demo.lessons.map((row) => row.id)) + 1;
    demo.lessons = demo.lessons.filter((row) => row.id !== result);
    demo.lessons.push({ ...body, id: result });
  }
  if (path === "delete-lesson")
    demo.lessons = demo.lessons.filter((row) => row.id !== body.id);
  if (path === "reminder") {
    const due = inZone(body.date, body.time, deviceZone);
    if (!Number.isFinite(due) || due <= now()) throw Error("Выберите время в будущем.");
    result = body.id || Math.max(0, ...demo.reminders.map((row) => row.id)) + 1;
    demo.reminders = demo.reminders.filter((row) => row.id !== result);
    demo.reminders.push({
      id: result, title: body.title, due, tz: deviceZone, state: "pending",
      version: (body.version || 0) + 1,
    });
  }
  if (path === "reminder-action") {
    const reminder = demo.reminders.find((row) => row.id === body.id);
    if (body.op === "delete") demo.reminders = demo.reminders.filter((row) => row !== reminder);
    if (body.op === "done") reminder.state = "done";
    if (body.op === "later") reminder.due = now() + 600;
    reminder.version++;
  }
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
  if (path === "delete-course") {
    result = body.id;
    deleteDemoCourses(new Set([result]));
  }
  if (path === "delete-person") {
    result = body.id;
    deleteDemoCourses(new Set(
      demo.courses.filter((course) => course.person === result).map((course) => course.id),
    ));
    demo.people = demo.people.filter((person) => person.id !== result);
    demo.lessons = demo.lessons.filter((lesson) => lesson.person !== result);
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


function demoDraft(text) {
  const match = text.trim().match(
    /^(?:напомни(?:те)?[,:]?\s+)?(.+?)\s+(?:(завтра|сегодня)\s+)?в\s+((?:[01]?[0-9]|2[0-3]):[0-5][0-9]|пять(?: часов)? вечера)[.!]?$/iu,
  );
  if (!match) return { text, question: "В деморежиме попробуйте «Напомни забрать посылку из Ozon завтра в 17:00»." };
  const time = match[3].startsWith("пять") ? "17:00" : match[3].padStart(5, "0");
  const date = shift(dateOf(new Date()), match[2]?.toLowerCase() === "завтра" ? 1 : 0);
  if (inZone(date, time, deviceZone) <= now())
    return { text, question: "Укажите время в будущем, например «завтра в 17:00»." };
  return { text, title: match[1], date, time };
}
