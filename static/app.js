import {
  faces,
  week,
  meals,
  arts,
  shift,
  weekday,
  longDate,
  now,
  localClock,
  inZone,
  finalDay,
  tg,
  isDemo,
  call,
  botUrl,
} from "./data.js";
import { canRecordVoice, recordVoice } from "./voice.js";

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const paths = {
  calendar:
    '<rect x="3" y="5" width="18" height="16" rx="4"/><path d="M7 3v5m10-5v5M3 11h18m-13 4h2m4 0h2"/>',
  pill: '<path d="M9 4a6 6 0 0 1 8.5 8.5l-6 6A6 6 0 0 1 3 10z" transform="translate(2 1)"/><path d="m8 8 8 8"/>',
  users:
    '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2m1-15a3 3 0 0 1 0 6m1 3a5 5 0 0 1 4 5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="m6 6 12 12m0-12L6 18"/>',
  left: '<path d="m14 6-6 6 6 6"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 8-3 8-3 10h18c0-2-3-2-3-10M10 21h4"/>',
  dots: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
  journal:
    '<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 3v18m3-12h5m-5 4h5"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
  leaf: '<path d="M19 3C12 4 4 7 5 14c1 7 12 8 14-3zM4 21l10-12"/>',
  sparkle: '<path d="M12 2c1 6 4 9 10 10-6 1-9 4-10 10-1-6-4-9-10-10 6-1 9-4 10-10z"/>',
  mic: '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0m-7 7v3"/>',
  skip: '<path d="m6 5 9 7-9 7zM18 5v14"/>',
};
const ic = (n) =>
  '<svg aria-hidden="true" class="ic" viewBox="0 0 24 24">' +
  paths[n] +
  "</svg>";
const attr = (k, v) => " data-" + k + '="' + esc(v) + '"';
function btn(label, act, opts = {}) {
  const { cls = "btn", icon = "", id, extra = "", aria = "" } = opts;
  return (
    '<button type="button" class="' +
    cls +
    '"' +
    attr("act", act) +
    (id != null ? attr("id", id) : "") +
    (aria ? ' aria-label="' + esc(aria) + '"' : "") +
    extra +
    ">" +
    (icon ? ic(icon) : "") +
    esc(label) +
    "</button>"
  );
}
const avatar = (p) =>
  '<span class="avatar ' +
  p.icon +
  '" aria-hidden="true">' +
  faces[p.icon] +
  "</span>";
const artSize = {
  bottle: [392, 536],
  capsules: [244, 248],
  blister: [246, 248],
};
function img(art, hero = false) {
  const key = arts.includes(art) ? art : "bottle";
  const [width, height] = artSize[key],
    root = "/art/" + key;
  const sources = [
    root + "-80.webp 80w",
    ...(key === "bottle" ? [root + "-192.webp 192w"] : []),
    root + ".webp " + width + "w",
  ];
  return (
    '<img alt="" width="' +
    width +
    '" height="' +
    height +
    '" src="' +
    root +
    '.webp" srcset="' +
    sources.join(", ") +
    '" sizes="' +
    (hero
      ? "(max-width: 520px) 31vw, (max-width: 760px) 24vw, 210px"
      : "32px") +
    '">'
  );
}
const medIcon = (a) => '<span class="med-icon">' + img(a) + "</span>";
const getP = (id) => S.people.find((p) => p.id === Number(id));
const getC = (id) => S.courses.find((c) => c.id === Number(id));
const getD = (id) => S.doses.find((d) => String(d.id) === String(id));
const tabs = [
  ["today", "calendar", "Сегодня"],
  ["courses", "pill", "Курсы"],
  ["family", "users", "Семья"],
];
const sections = [
  ["vitamins", "Витамины"],
  ["school", "Школа"],
  ["reminders", "Напоминания"],
];
const initialSection = new URLSearchParams(location.search).get("section");
let section = sections.some(([key]) => key === initialSection) ? initialSection : "vitamins";
const sectionIcon = (key) =>
  `<img class="section-icon" src="/art/${key}.webp" width="192" height="192" alt="">`;
let retryBody = "",
  retryID = "";
let S,
  space = new URLSearchParams(location.search).get("space") || "",
  tab = "today",
  filter = 0,
  day = "",
  serial = 0,
  busy = false,
  draft,
  profileDraft,
  timer;
const dialog = $("dialog");
const isMember = () => typeof S?.space === "number";
function toast(msg) {
  const x = $("toast");
  x.textContent = msg;
  x.className = "show";
  clearTimeout(timer);
  timer = setTimeout(() => (x.className = ""), 2800);
}
function sheet(title, inner, step = "") {
  if (!dialog.open) dialog.showModal();
  $("dialogBody").innerHTML =
    '<div class="sheet-head"><div>' +
    (step ? '<span class="step">' + esc(step) + "</span>" : "") +
    '<h2 id="sheet-title">' +
    esc(title) +
    "</h2></div>" +
    btn("", "close", { cls: "iconbtn", icon: "close", aria: "Закрыть" }) +
    '</div><div class="sheet-content">' +
    inner +
    '<div id="form-error" class="error" role="alert"></div></div>';
  dialog.scrollTop = 0;
}
function confirmDelete(title, description, id, back, action) {
  sheet(
    title,
    '<p>' + esc(description) + '</p><div class="sheet-actions">' +
      btn("Отмена", back, { id, cls: "btn line" }) +
      btn("Удалить", action, { id, cls: "btn danger" }) +
      "</div>",
  );
  dialog.querySelector(".sheet-actions button").focus();
}
function close() {
  if (dialog.open) dialog.close();
}
function err(e) {
  if (e.status === 403) {
    resetSpace().catch(showLoadError);
    return;
  }
  const message = e.message || "Не удалось сохранить. Попробуйте снова.";
  if (dialog.open && $("form-error")) $("form-error").textContent = message;
  else toast(message);
}
const renderNav = () =>
  sections.map(([key, label]) => `<button type="button" class="navbtn section-nav ${key}${section === key ? " active" : ""}"
    data-act="section" data-id="${key}" ${section === key ? 'aria-current="page"' : ""}>
    ${sectionIcon(key)}<span>${label}</span></button>`).join("");
const vitaminNav = () =>
  tabs
    .map(([key, icon, label]) =>
      btn(key === "family" && isMember() ? "Профиль" : label, "tab", {
        id: key,
        icon,
        cls: "navbtn" + (tab === key ? " active" : ""),
        extra: tab === key ? ' aria-current="page"' : "",
      }),
    )
    .join("");
function status(d) {
  if (d.status === "taken") return ["taken", "Отмечено", "check"];
  if (d.status === "skipped") return ["skipped", "Пропуск", "skip"];
  if (d.notify > d.due && d.notify > now())
    return ["wait", "Отложено", "clock"];
  if (d.due <= now()) return ["wait", "Ждёт отметки", "clock"];
  return ["", "По плану", "clock"];
}
const liveCourse = (c) => !c.stopped && (!c.end || c.end >= S.today);
function peopleFilters() {
  if (isMember()) return "";
  return (
    '<div class="filters" aria-label="Члены семьи">' +
    [
      btn("Все", "filter", {
        id: 0,
        cls: "chip" + (!filter ? " sel" : ""),
        icon: "grid",
        extra: ' aria-pressed="' + !filter + '"',
      }),
      ...S.people.map((p) =>
        btn(faces[p.icon] + " " + p.name, "filter", {
          id: p.id,
          cls: "chip" + (p.id === filter ? " sel" : ""),
          extra: ' aria-pressed="' + (p.id === filter) + '"',
        }),
      ),
    ].join("") +
    "</div>"
  );
}
const artArea = (art) =>
  '<div class="hero-art" aria-hidden="true">' +
  img(art, true) +
  "<span>✦</span><span>✧</span></div>";
function welcome() {
  return (
    '<section class="hero onboard"><div class="hero-info"><div class="hero-kicker">' +
    ic("leaf") +
    ' Первый профиль</div><h2>Для кого настроить напоминания?</h2><div class="hero-meta">У каждого близкого будет своё расписание.</div><div class="hero-actions">' +
    btn("Для себя", "new-self", { cls: "btn accent" }) +
    btn("Для близкого", "new-person", { cls: "btn quiet" }) +
    "</div></div>" +
    artArea("bottle") +
    "</section>"
  );
}
function hero(d) {
  if (!S.people.length) return welcome();
  if (!d) {
    const done =
      S.doses.length &&
      S.doses
        .filter((x) => !filter || x.person === filter)
        .some((x) => x.status !== "pending");
    return (
      '<section class="hero featureless"><div class="hero-info"><div class="hero-kicker">' +
      ic(done ? "check" : "calendar") +
      " Расписание</div><h2>" +
      (done ? "Все приёмы отмечены" : "Свободный день") +
      '</h2><div class="hero-meta">' +
      (done
        ? "Отметки сохранены в плане дня."
        : "На выбранный день приёмов пока нет.") +
      '</div><div class="hero-actions">' +
      btn("Добавить курс", "new-course", { cls: "btn accent", icon: "plus" }) +
      "</div></div>" +
      artArea("blister") +
      "</section>"
    );
  }
  const p = getP(d.person),
    ready = d.due <= now(),
    snoozed = d.notify > d.due && d.notify > now();
  return (
    '<section class="hero"><div class="hero-info"><div class="hero-kicker">' +
    ic("bell") +
    (snoozed
      ? " Напомнить позже"
      : ready
        ? " Ожидает отметки"
        : " Ближайший приём") +
    "</div><h2>" +
    esc(d.name) +
    '</h2><div class="hero-meta"><strong>' +
    esc(d.clock) +
    "</strong> · " +
    faces[p.icon] +
    " " +
    esc(p.name) +
    '</div><div class="hero-meta">' +
    esc([d.amount, d.meal].filter(Boolean).join(" · ")) +
    '</div><div class="hero-actions">' +
    (ready
      ? btn("Принято", "take", { id: d.id, cls: "btn accent", icon: "check" }) +
        btn("Подробнее", "dose", { id: d.id, cls: "btn quiet" })
      : btn("О приёме", "dose", {
          id: d.id,
          cls: "btn accent",
          icon: "journal",
        })) +
    "</div></div>" +
    artArea(d.art) +
    "</section>"
  );
}
function calendar() {
  const start = shift(S.day, -weekday(S.day));
  const cells = Array.from({ length: 7 }, (_, i) => {
    const value = shift(start, i);
    return (
      '<button type="button" class="day' +
      (value === S.day ? " selected" : "") +
      (value === S.today ? " is-today" : "") +
      '" data-act="date" data-id="' +
      value +
      '" aria-pressed="' +
      (value === S.day) +
      '" aria-label="' +
      esc(longDate(value, { weekday: "long", day: "numeric", month: "long" })) +
      '"><small>' +
      week[i] +
      "</small>" +
      Number(value.slice(-2)) +
      "</button>"
    );
  }).join("");
  return (
    '<div class="calendar" aria-label="Неделя">' +
    btn("", "date", {
      id: shift(S.day, -7),
      cls: "iconbtn",
      icon: "left",
      aria: "Предыдущая неделя",
    }) +
    cells +
    btn("", "date", {
      id: shift(S.day, 7),
      cls: "iconbtn",
      icon: "right",
      aria: "Следующая неделя",
    }) +
    "</div>"
  );
}
function personRow(p) {
  const count = S.courses.filter(
    (c) => c.person === p.id && liveCourse(c),
  ).length;
  return (
    '<button type="button" class="familyrow" data-act="person" data-id="' +
    p.id +
    '">' +
    avatar(p) +
    '<span><span class="person-name">' +
    esc(p.name) +
    '</span><small class="sub">' +
    plural(count, ["курс", "курса", "курсов"]) +
    '</small></span><span class="end">' +
    ic("right") +
    "</span></button>"
  );
}
function plural(n, words) {
  const a = n % 10,
    b = n % 100;
  return (
    n +
    " " +
    words[b >= 11 && b <= 14 ? 2 : a === 1 ? 0 : a >= 2 && a <= 4 ? 1 : 2]
  );
}
function dashboard() {
  const doses = S.doses.filter((d) => !filter || d.person === filter),
    pending = doses.filter((x) => x.status === "pending");
  const taken = doses.filter((d) => d.status === "taken").length;
  const featured =
    pending.find((d) => d.notify == null || d.notify <= now()) || pending[0];
  const rows = doses
    .map((d) => {
      const p = getP(d.person),
        [cls, label, icon] = status(d);
      return (
        '<button type="button" class="dose" data-act="dose" data-id="' +
        esc(d.id) +
        '"><time>' +
        d.clock +
        "</time>" +
        medIcon(d.art) +
        '<span><span class="dose-name">' +
        esc(d.name) +
        '</span><span class="sub">' +
        faces[p.icon] +
        " " +
        esc(p.name) +
        '</span></span><span class="badge ' +
        cls +
        '">' +
        ic(icon) +
        label +
        "</span></button>"
      );
    })
    .join("");
  const pct = doses.length ? Math.round((100 * taken) / doses.length) : 0;
  const summary =
    '<section class="panel"><div class="sec-head"><h2>Прогресс дня</h2>' +
    ic("leaf") +
    '</div><div class="progressbody"><div class="ring" style="--percent:' +
    pct +
    '%"><b>' +
    pct +
    "%</b></div><div><strong>" +
    taken +
    " из " +
    doses.length +
    '</strong><p class="sub">приёмов отмечено</p></div></div></section>';
  const family =
    '<section class="panel people-panel"><div class="sec-head"><h2>' +
    (isMember() ? "Мой профиль" : "Моя семья") +
    "</h2>" +
    (isMember()
      ? ""
      : btn("", "new-person", {
          cls: "iconbtn",
          icon: "plus",
          aria: "Добавить человека",
        })) +
    '</div><div class="list">' +
    S.people.map(personRow).join("") +
    "</div></section>";
  const firstNote =
    '<section class="panel first-note">' +
    ic("bell") +
    '<div><strong>Напоминания придут вам</strong><p class="sub">Вы сможете отмечать приёмы за всю семью в личном чате с ботом.</p></div></section>';
  return (
    calendar() +
    '<div class="dash"><div class="maincol">' +
    hero(featured) +
    (S.people.length
      ? '<section class="panel"><div class="sec-head"><h2>План на день</h2><span class="count">' +
        plural(doses.length, ["приём", "приёма", "приёмов"]) +
        "</span></div>" +
        peopleFilters() +
        '<div class="list">' +
        (rows || '<div class="empty">На этот день приёмов нет.</div>') +
        "</div></section>"
      : "") +
    '</div><aside class="sidecol">' +
    (S.people.length ? summary + family : firstNote) +
    "</aside></div>"
  );
}
function courseCard(c) {
  const p = getP(c.person);
  return (
    '<button class="panel cardbtn" data-act="course" data-id="' +
    c.id +
    '"><span class="cardtop">' +
    medIcon(c.art) +
    "<span>" +
    faces[p.icon] +
    " " +
    esc(p.name) +
    '</span></span><strong class="cardtitle">' +
    esc(c.name) +
    '</strong><span class="cardmeta">' +
    esc(c.times.join(" · ")) +
    '</span><span class="cardmeta">' +
    (!liveCourse(c)
      ? "Курс завершён"
      : c.end
        ? "До " + longDate(c.end) + " включительно"
        : "Без даты окончания") +
    "</span></button>"
  );
}
function coursesPage() {
  const cards = S.courses
    .filter((c) => !filter || c.person === filter)
    .sort((a, b) => Number(liveCourse(b)) - Number(liveCourse(a)));
  return (
    peopleFilters() +
    (cards.length
      ? '<div class="collections">' + cards.map(courseCard).join("") + "</div>"
      : '<section class="panel empty-state">Здесь появятся ваши курсы. ' +
        btn("Добавить курс", "new-course", { cls: "mini" }) +
        "</section>")
  );
}
function familyPage() {
  return S.people.length
    ? '<div class="collections">' +
        S.people
          .map(
            (p) =>
              '<section class="panel">' +
              personRow(p) +
              btn("Добавить курс", "new-course", {
                id: p.id,
                cls: "mini",
                icon: "plus",
              }) +
              "</section>",
          )
          .join("") +
        "</div>"
    : welcome();
}
const schoolTypes = [
  ["regular", "Общеобразовательная"],
  ["music", "Музыкальная"],
  ["other", "Другие занятия"],
];
const schoolLabels = Object.fromEntries(schoolTypes);
const dayNames = [
  "Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье",
];
let schoolDay = null;
let voiceController, stopVoice;

function plannerHeading(key, title, caption, action = "") {
  return `<header class="planner-heading ${key}">
    <div><h1>${title}</h1><p>${caption}</p>${action}</div>
    ${sectionIcon(key)}
  </header>`;
}

function schoolPage() {
  const selected = schoolDay ?? weekday(S.today);
  const lessons = S.lessons.filter(
    (row) => row.weekday === selected && (!filter || row.person === filter),
  );
  const action = isMember()
    ? ""
    : S.people.length
      ? btn("Добавить занятие", "new-lesson", { cls: "btn planner-primary", icon: "plus" })
      : btn("Добавить профиль", "new-person", { cls: "btn planner-primary", icon: "plus" });
  return (
    plannerHeading("school", "Школьное расписание", "Уроки, музыкальная школа и кружки", action) +
    (S.people.length > 1 ? peopleFilters() : "") +
    `<div class="school-week" aria-label="Дни недели">${week.map((label, index) =>
      btn(label, "school-day", {
        id: index,
        aria: dayNames[index],
        cls: "chip" + (selected === index ? " sel" : ""),
        extra: ` aria-pressed="${selected === index}"`,
      }),
    ).join("")}</div>
    <div class="planner-list" aria-label="${dayNames[selected]}">${lessons.length
      ? lessons.map(lessonCard).join("")
      : '<div class="planner-empty">На этот день занятий пока нет.</div>'
    }</div>`
  );
}

function lessonCard(row) {
  const p = getP(row.person);
  return `<article class="planner-row">
    <div class="lesson-time"><strong>${esc(row.starts)}</strong><small>${esc(row.ends)}</small></div>
    <div class="planner-row-copy">
      <span class="school-type ${row.school}">${schoolLabels[row.school]}</span>
      <h2>${esc(row.title)}</h2>
      <p>${esc([p?.name, row.place].filter(Boolean).join(" · "))}</p>
    </div>
    ${isMember() ? "" : btn("", "edit-lesson", {
      cls: "iconbtn", icon: "dots", id: row.id, aria: "Изменить занятие " + row.title,
    })}
  </article>`;
}

function lessonForm(row = {}) {
  const person = row.person || filter || S.people[0]?.id;
  if (!person) return personForm();
  sheet(row.id ? "Изменить занятие" : "Новое занятие",
    `<form id="lesson-form" data-id="${row.id || ""}">
      <label for="lesson-person">Для кого</label>
      <select id="lesson-person">${options(S.people.map((p) => [p.id, p.name]), person)}</select>
      ${input("lesson-title", "Название занятия", row.title, 'maxlength="100" required placeholder="Например, фортепиано"')}
      <label for="lesson-school">Тип занятий</label>
      <select id="lesson-school">${options(schoolTypes, row.school || "regular")}</select>
      <label for="lesson-day">День недели</label>
      <select id="lesson-day">${options(dayNames.map((name, index) => [index, name]), row.weekday ?? schoolDay ?? weekday(S.today))}</select>
      <div class="planner-fields">
        <div>${input("lesson-start", "Начало", row.starts || "09:00", 'type="time" required')}</div>
        <div>${input("lesson-end", "Окончание", row.ends, 'type="time"')}</div>
      </div>
      ${input("lesson-place", "Место или заметка", row.place, 'maxlength="140" placeholder="Например, кабинет 12"')}
      <div class="planner-form-actions">
        <button class="btn mint">Сохранить</button>
        ${row.id ? btn("Удалить", "confirm-delete-lesson", { id: row.id, cls: "btn line" }) : ""}
      </div>
    </form>`);
}

function reminderMoment(row) {
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: row.tz, dateStyle: "short" })
    .format(new Date(row.due * 1000));
  return { date, time: localClock(row.due, row.tz) };
}

function reminderCard(row) {
  const { date, time } = reminderMoment(row);
  return `<article class="planner-row">
    <div class="reminder-symbol ${row.state}">${ic(row.state === "done" ? "check" : "bell")}</div>
    <div class="planner-row-copy">
      <h2>${esc(row.title)}</h2>
      <p>${esc(longDate(date) + " · " + time)}${row.delivered && row.state !== "done" ? " · Отправлено" : ""}</p>
    </div>
    ${btn("", "edit-reminder", {
      cls: "iconbtn", icon: "dots", id: row.id, aria: "Действия для «" + row.title + "»",
    })}
  </article>`;
}

function remindersPage() {
  const upcoming = S.reminders.filter((row) => row.state === "pending");
  const completed = S.reminders.filter((row) => row.state === "done");
  const action = `<div class="planner-hero-actions">
    ${S.assistant ? btn("Текстом или голосом", "reminder-ask", { cls: "btn planner-primary", icon: "sparkle" }) : ""}
    ${btn("Добавить вручную", "new-reminder", { cls: S.assistant ? "btn line" : "btn planner-primary", icon: "plus" })}
  </div>`;
  return (
    plannerHeading("reminders", "Напоминания", "Личные дела с уведомлением в Telegram", action) +
    `<section class="planner-list" aria-label="Предстоящие напоминания">
      ${upcoming.length ? upcoming.map(reminderCard).join("") : '<div class="planner-empty">У вас пока нет предстоящих напоминаний.</div>'}
    </section>` +
    (completed.length
      ? `<details class="planner-completed"><summary>Выполненные · ${completed.length}</summary>
          <div class="planner-list">${completed.map(reminderCard).join("")}</div></details>`
      : "")
  );
}

function reminderForm(row = {}, fromAssistant = false) {
  const local = row.due ? reminderMoment({ ...row, tz: S.tz }) : row;
  if (row.state === "done") {
    sheet(row.title, `<p>Выполнено</p>${btn("Удалить", "confirm-delete-reminder", { id: row.id, cls: "btn line" })}`);
    return;
  }
  sheet(fromAssistant ? "Проверьте напоминание" : row.id ? "Изменить напоминание" : "Новое напоминание",
    `<form id="reminder-form" data-id="${row.id || ""}">
      ${input("reminder-title", "Что напомнить", row.title, 'maxlength="220" required placeholder="Например, забрать посылку"')}
      <div class="planner-fields">
        <div>${input("reminder-date", "Дата", local.date || S.today, 'type="date" required min="' + S.today + '"')}</div>
        <div>${input("reminder-time", "Время", local.time || "", 'type="time" required')}</div>
      </div>
      <p class="helper">Часовой пояс · ${esc(S.tz)}</p>
      <div class="planner-form-actions"><button class="btn mint">Сохранить</button>
        ${row.id ? btn("Готово", "complete-reminder", { id: row.id, cls: "btn line", icon: "check" }) : ""}
        ${row.id ? btn("Удалить", "confirm-delete-reminder", { id: row.id, cls: "btn line" }) : ""}
      </div>
    </form>`);
}

function assistantForm() {
  const voice = !isDemo && canRecordVoice();
  sheet("Напоминание из фразы",
    `<form id="assistant-form">
      <label for="assistant-text">Что и когда напомнить</label>
      <textarea id="assistant-text" maxlength="700" rows="3" placeholder="Напомни забрать посылку из Ozon завтра в 17:00"></textarea>
      <div class="planner-form-actions">
        <button class="btn mint" id="assistant-submit">Распознать</button>
        ${voice ? btn("Записать голос", "record-voice", { cls: "btn line", icon: "mic" }) : ""}
      </div>
      <p class="assistant-status" id="assistant-status" role="status"></p>
      ${isDemo
        ? '<p class="helper">В деморежиме можно попробовать пример с «завтра в 17:00».</p>'
        : `<p class="helper">Фразу и голос распознаёт Groq. Голосовое можно также <a href="${botUrl}">отправить боту</a>.</p>`}
    </form>`);
}

async function parseReminder(path, body) {
  const form = $("assistant-form");
  if (!form) return;
  const controls = [...form.querySelectorAll("button")];
  controls.forEach((button) => (button.disabled = true));
  $("assistant-status").textContent = "Распознаём…";
  try {
    const result = await call(path, day, body, space);
    if (!dialog.open || $("assistant-form") !== form) return;
    if (result.text) $("assistant-text").value = result.text;
    if (result.question) $("assistant-status").textContent = result.question;
    else reminderForm(result, true);
  } catch (error) {
    if (dialog.open && $("assistant-form") === form)
      $("assistant-status").textContent = error.message;
  } finally {
    controls.forEach((button) => (button.disabled = false));
  }
}

async function toggleRecording(button) {
  if (stopVoice) {
    stopVoice();
    return;
  }
  const mainButton = $("assistant-submit");
  const status = $("assistant-status");
  button.disabled = true;
  mainButton.disabled = true;
  status.textContent = "Подключаем микрофон…";
  const controller = new AbortController();
  voiceController = controller;
  const reset = () => {
    stopVoice = null;
    voiceController = null;
    button.textContent = "Записать голос";
    mainButton.disabled = false;
    button.disabled = false;
  };
  try {
    stopVoice = await recordVoice(controller.signal, (audio) => {
      reset();
      parseReminder("reminder-voice", audio);
    }, () => {
      reset();
      status.textContent = "Запись не получилась. Попробуйте ещё раз или отправьте голосовое в чат бота.";
    });
    if (controller.signal.aborted) return;
    button.textContent = "Остановить запись";
    button.disabled = false;
    status.textContent = "Записываем…";
  } catch {
    if (controller.signal.aborted) return;
    reset();
    status.textContent = "Микрофон недоступен. Разрешите доступ или отправьте голосовое в чат бота.";
  }
}

function render() {
  if (filter && !getP(filter)) filter = 0;
  $("topnav").innerHTML = $("bottomnav").innerHTML = renderNav();
  $("mode").innerHTML =
    '<span class="mode">' +
    ic(isDemo ? "eye" : "bell") +
    (isDemo ? "Деморежим" : "Личный кабинет") +
    "</span>";
  const switcher = (S.spaces?.length || 0) > 1
    ? '<label class="space-switch">Расписание <select id="space-switch">' +
      options(S.spaces.map((s) => [s.id, s.name]), S.space) +
      "</select></label>"
    : "";
  if (section !== "vitamins") {
    $("app").innerHTML =
      '<div class="planner-page">' +
      (section === "school" ? switcher + schoolPage() : remindersPage()) +
      "</div>";
    return;
  }
  const today = tab === "today",
    family = tab === "family";
  const head = today
    ? S.day === S.today
      ? "Сегодня"
      : longDate(S.day)
    : family
      ? isMember()
        ? "Мой профиль"
        : "Моя семья"
      : "Курсы";
  let desc = today
    ? longDate(S.day, { weekday: "long", day: "numeric", month: "long" })
    : family
      ? isMember()
        ? S.people[0].name
        : "Профили и расписание близких"
      : "Препараты и расписание приёма";
  if (today) desc = desc[0].toUpperCase() + desc.slice(1);
  const add = family
    ? isMember()
      ? btn("Изменить", "edit-person", { id: S.space, cls: "btn line" })
      : btn("Добавить", "new-person", { cls: "btn accent", icon: "plus" })
    : S.people.length
      ? btn("Новый курс", "new-course", { cls: "btn accent", icon: "plus" })
      : "";
  $("app").innerHTML =
    '<nav class="vitamin-nav" aria-label="Приём витаминов">' + vitaminNav() + '</nav><div class="pagehead"><div><h1>' +
    esc(head) +
    "</h1><p>" +
    esc(desc) +
    "</p></div>" +
    add +
    "</div>" +
    switcher +
    (today ? dashboard() : family ? familyPage() : coursesPage()) +
    (isDemo
      ? '<p class="helper">Деморежим · Пример семьи хранится в этом браузере. Личные напоминания — в <a href="' + botUrl + '">Telegram-боте</a>.</p>'
      : "");
}
async function load(value = day) {
  const id = ++serial;
  const next = await call("state", value, null, space);
  if (id !== serial) return;
  S = next;
  space = S.space || "";
  day = S.day;
  render();
}
async function resetSpace(next = "") {
  close();
  const url = new URL(location.href);
  url.searchParams.delete("profile");
  if (next) url.searchParams.set("space", next);
  else url.searchParams.delete("space");
  history.replaceState(null, "", url);
  S = null;
  space = next;
  day = "";
  tab = "today";
  filter = 0;
  retryBody = "";
  $("app").textContent = "Открываем расписание…";
  $("topnav").replaceChildren();
  $("bottomnav").replaceChildren();
  await load("");
}
async function save(path, payload) {
  if (busy) return null;
  busy = true;
  ++serial;
  try {
    const signature = JSON.stringify([path, payload]);
    if (retryBody !== signature) {
      retryBody = signature;
      retryID = crypto.randomUUID();
    }
    const state = await call(
      path,
      day,
      { ...payload, request_id: retryID },
      space,
    );
    retryBody = "";
    if (state.disconnected) {
      await resetSpace();
      return state;
    }
    S = state;
    day = S.day;
    render();
    return state;
  } finally {
    busy = false;
  }
}
const detail = (label, value) =>
  value
    ? '<div class="detail-row"><span>' +
      esc(label) +
      "</span><strong>" +
      esc(value) +
      "</strong></div>"
    : "";
function personForm(self = false, person = null) {
  profileDraft = person
    ? { ...person }
    : {
        name: self ? tg?.initDataUnsafe?.user?.first_name || "Я" : "",
        icon: self ? "sun" : "fox",
      };
  sheet(
    person ? "Изменить профиль" : self ? "Мой профиль" : "Новый профиль",
    '<form id="person-form"><label for="pname">Как подписать профиль?</label><input id="pname" maxlength="50" required placeholder="Например, Маша" value="' +
      esc(profileDraft.name) +
      '" autocomplete="off"><span class="legend">Значок профиля</span><div class="chips" id="faces">' +
      faceButtons() +
      "</div>" +
      (person
        ? ""
        : '<p class="helper">Напоминания придут вам. После сохранения можно пригласить близкого в его профиль.</p>') +
      '<div class="sheet-actions"><button class="btn accent">Сохранить профиль</button></div></form>',
  );
}
const faceLabels = {
  sun: "Солнце",
  fox: "Лиса",
  bear: "Медведь",
  leaf: "Лист",
  star: "Звезда",
  heart: "Сердце",
};
function faceButtons() {
  return Object.entries(faces)
    .map(([k, v]) =>
      btn(v, "pick-face", {
        id: k,
        cls: "pick" + (k === profileDraft.icon ? " sel" : ""),
        aria: faceLabels[k],
        extra: ' aria-pressed="' + (k === profileDraft.icon) + '"',
      }),
    )
    .join("");
}
function sharingSection(p) {
  const member = isMember(),
    connected = p.sharing === "connected",
    invited = p.sharing === "invited";
  const title = member
    ? "Напоминания подключены"
    : connected
      ? "Напоминания для двоих"
      : invited
        ? "Ожидаем подключения"
        : "Напоминания близкому";
  const copy = member
    ? "Отметки о приёме видны вам и создателю профиля."
    : connected
      ? "Вы оба получаете напоминания. Когда кто-то отмечает приём, отметка появляется у обоих."
      : invited
        ? "Когда близкий откроет приглашение в Telegram, напоминания будут приходить вам обоим."
        : "Пригласите близкого получать напоминания вместе с вами. Ему будут доступны только этот профиль и его курсы.";
  let actions = "";
  if (isDemo)
    actions =
      '<a class="mini" href="' + botUrl + '">Открыть Telegram-бота</a>';
  else {
    if (!connected)
      actions += btn(
        invited ? "Выбрать контакт заново" : "Пригласить в Telegram",
        "invite",
        { id: p.id, cls: "btn mint" },
      );
    if (connected || invited)
      actions += btn(
        connected ? "Отключить доступ" : "Отозвать приглашение",
        "ask-disconnect",
        { id: p.id, cls: "linkbtn" },
      );
  }
  return (
    '<section class="sharing"><h3>' +
    ic("bell") +
    esc(title) +
    '</h3><p class="sub">' +
    esc(copy) +
    '</p><div class="sharing-actions">' +
    actions +
    "</div></section>"
  );
}
function profileCourses(courses) {
  return courses
    .map(
      (c) =>
        '<button class="familyrow" data-act="course" data-id="' +
        c.id +
        '">' +
        medIcon(c.art) +
        "<strong>" +
        esc(c.name) +
        '</strong><span class="end">' +
        ic("right") +
        "</span></button>",
    )
    .join("");
}
function personSheet(id) {
  const p = getP(id);
  const courses = S.courses.filter((c) => c.person === p.id);
  const active = courses.filter(liveCourse);
  const completed = courses.filter((c) => !liveCourse(c));
  sheet(
    faces[p.icon] + " " + p.name,
    '<p class="sub">' +
      (active.length ? "Активные курсы" : "Пока нет активных курсов") +
      "</p>" +
      profileCourses(active) +
      (completed.length
        ? '<p class="sub">Завершённые курсы</p>' + profileCourses(completed)
        : "") +
      sharingSection(p) +
      '<div class="sheet-actions">' +
      btn("Добавить курс", "new-course", {
        id: p.id,
        cls: "btn accent",
        icon: "plus",
      }) +
      btn("Изменить профиль", "edit-person", { id: p.id, cls: "btn line" }) +
      (isMember() ? "" : btn("Ещё профиль", "new-person", { cls: "linkbtn" })) +
      "</div>" +
      (isMember()
        ? ""
        : '<div class="sheet-actions">' +
          btn("Удалить профиль", "confirm-delete-person", { id, cls: "btn line danger" }) +
          "</div>"),
  );
}
function doseSheet(id) {
  const d = getD(id),
    p = getP(d.person),
    ready = d.due <= now() + 59;
  const rows =
    detail("Профиль", faces[p.icon] + " " + p.name) +
    detail("По расписанию", longDate(S.day) + ", " + d.clock) +
    detail("Количество", d.amount) +
    detail("Приём пищи", d.meal) +
    detail("Пометка", d.note) +
    detail("Статус", status(d)[1]) +
    detail(
      "Повтор напоминания",
      d.status === "pending" && d.notify > d.due && d.notify > now()
        ? localClock(d.notify, S.tz)
        : "",
    ) +
    detail("Время приёма", d.actual ? localClock(d.actual, S.tz) : "") +
    detail("Время отметки", d.marked ? localClock(d.marked, S.tz) : "");
  const buttons =
    d.status === "pending" && ready
      ? btn("Принято", "take", { id, cls: "btn accent", icon: "check" }) +
        btn("Напомнить позже", "later", {
          id,
          cls: "btn quiet",
          icon: "clock",
        }) +
        btn("Пропустить", "skip", { id, cls: "btn line" })
      : d.status !== "pending"
        ? btn("Отменить отметку", "undo", { id, cls: "btn line" }) +
          (d.status === "taken"
            ? btn("Время приёма", "actual", { id, cls: "btn quiet" })
            : "")
        : "";
  sheet(d.name, rows + '<div class="sheet-actions">' + buttons + "</div>");
}
function courseSheet(id, saved = false) {
  const c = getC(id),
    p = getP(c.person);
  const buttons = saved
    ? btn("Ещё препарат для профиля «" + p.name + "»", "new-course", {
        id: p.id,
        cls: "btn accent",
      }) + btn("К расписанию", "finish", { cls: "btn line" })
    : liveCourse(c)
      ? btn("Изменить", "edit-course", { id, cls: "btn accent" }) +
        btn("Завершить курс", "ask-stop", { id, cls: "btn line" })
      : "";
  const remove = isMember()
    ? ""
    : btn("Удалить курс", "confirm-delete-course", { id, cls: "btn line danger" });
  sheet(
    c.name,
    (saved ? '<p class="small">🌿 Курс сохранён</p>' : "") +
      detail("Профиль", faces[p.icon] + " " + p.name) +
      detail("Количество", c.amount) +
      detail("Приём пищи", c.meal) +
      detail("Пометка", c.note) +
      detail("Время", c.times.join(", ")) +
      detail(
        "Дни",
        c.days.length === 7
          ? "Каждый день"
          : c.days.map((i) => week[i]).join(", "),
      ) +
      detail("Начало", longDate(c.start)) +
      detail(
        "Окончание",
        c.stopped
          ? "Курс завершён"
          : c.end
            ? longDate(c.end) + " включительно"
            : "Без даты окончания",
      ) +
      (buttons || remove ? '<div class="sheet-actions">' + buttons + remove + "</div>" : ""),
  );
}
function beginCourse(person, existing) {
  if (!S.people.length) {
    personForm();
    return;
  }
  const id = Number(person) || filter || S.people[0].id;
  draft = existing
    ? structuredClone(existing)
    : {
        person: id,
        name: "",
        amount: "",
        meal: "",
        note: "",
        art: "bottle",
        times: ["08:00"],
        days: [0, 1, 2, 3, 4, 5, 6],
        start: S.today,
        end: "",
      };
  draft.endMode = draft.end ? "date" : "open";
  draft.length = "";
  draft.hourly = false;
  draft.hourFrom = "08:00";
  draft.hourTo = "20:00";
  draft.interval = 1;
  courseStep(1);
}
function options(items, selected) {
  return items
    .map(
      ([v, l]) =>
        '<option value="' +
        esc(v) +
        '"' +
        (String(v) === String(selected) ? " selected" : "") +
        ">" +
        esc(l) +
        "</option>",
    )
    .join("");
}
function input(id, title, value, extra = "") {
  return (
    '<label for="' +
    id +
    '">' +
    title +
    '</label><input id="' +
    id +
    '" value="' +
    esc(value) +
    '" ' +
    extra +
    ">"
  );
}
const artLabels = { bottle: "Флакон", capsules: "Капсулы", blister: "Блистер" };
function artButtons() {
  return arts
    .map(
      (a) =>
        '<button class="art-option' +
        (draft.art === a ? " sel" : "") +
        '" type="button" data-act="pick-art" data-id="' +
        a +
        '" aria-label="' +
        artLabels[a] +
        '" aria-pressed="' +
        (draft.art === a) +
        '">' +
        img(a) +
        "</button>",
    )
    .join("");
}
function weekdays() {
  return week
    .map((w, i) =>
      btn(w, "weekday", {
        id: i,
        cls: "pick week" + (draft.days.includes(i) ? " sel" : ""),
        extra: ' aria-pressed="' + draft.days.includes(i) + '"',
      }),
    )
    .join("");
}
function timeRows() {
  return draft.times
    .map(
      (t, i) =>
        '<div class="time-row"><input required type="time" value="' +
        esc(t) +
        '" data-time="' +
        i +
        '" aria-label="Время приёма ' +
        (i + 1) +
        '">' +
        (draft.times.length > 1
          ? btn("", "remove-time", {
              id: i,
              cls: "iconbtn",
              icon: "close",
              aria: "Удалить время",
            })
          : "") +
        "</div>",
    )
    .join("");
}
function captureTimes() {
  if ($("time-list"))
    draft.times = Array.from(
      $("time-list").querySelectorAll("input"),
      (x) => x.value,
    );
}
function durationFields() {
  if (draft.endMode === "date")
    return input(
      "end",
      "Последний день включительно",
      draft.end || draft.start,
      'type="date" required min="' + draft.start + '"',
    );
  if (draft.endMode === "length")
    return input(
      "length",
      "Длительность",
      draft.length,
      'required maxlength="40" placeholder="Например, 10 дней или 2 месяца"',
    );
  return "";
}
function endValue() {
  if (draft.endMode === "open") return "";
  if (draft.endMode === "date") return $("end")?.value || draft.end;
  const text = $("length")?.value ?? draft.length;
  if (!text.trim()) throw Error("Укажите длительность курса.");
  return finalDay(draft.start, text);
}
function previewCourse() {
  const box = $("summary");
  if (!box) return;
  try {
    const end = endValue(),
      first = firstOccurrence(draft, end);
    box.textContent =
      (end
        ? "Курс с " +
          longDate(draft.start) +
          " по " +
          longDate(end) +
          " включительно. "
        : "Курс с " + longDate(draft.start) + ", без даты окончания. ") +
      (first
        ? "Ближайший приём — " + longDate(first[0]) + " в " + first[1] + "."
        : "В этом периоде больше нет запланированных приёмов.");
  } catch (e) {
    box.textContent = e.message;
  }
}
function firstOccurrence(c, end) {
  let date = c.start > S.today ? c.start : S.today;
  for (let i = 0; i < 8 && (!end || date <= end); i++, date = shift(date, 1)) {
    if (!c.days.includes(weekday(date))) continue;
    const t = c.times.find((t) => inZone(date, t, S.tz) + 59 >= now());
    if (t) return [date, t];
  }
  return null;
}
function courseStep(n) {
  const back =
    n > 1 ? btn("Назад", "step-back", { id: n - 1, cls: "btn line" }) : "";
  let fields = "";
  if (n === 1) {
    fields =
      '<label for="cperson">Для кого</label><select id="cperson"' +
      (draft.id ? " disabled" : "") +
      ">" +
      options(
        S.people.map((p) => [p.id, faces[p.icon] + " " + p.name]),
        draft.person,
      ) +
      "</select>" +
      input(
        "cname",
        "Название препарата или витамина",
        draft.name,
        'required maxlength="90" placeholder="Например, витамин C"',
      ) +
      input(
        "amount",
        "Количество за приём",
        draft.amount,
        'maxlength="70" placeholder="Как указано в назначении"',
      ) +
      '<label for="meal">Связь с едой</label><select id="meal">' +
      options(
        meals.map((m) => [m, m || "Не указана"]),
        draft.meal,
      ) +
      "</select>" +
      input(
        "note",
        "Своя пометка",
        draft.note,
        'maxlength="160" placeholder="Необязательно"',
      ) +
      '<span class="legend">Вид карточки</span><div class="chips" id="art-options">' +
      artButtons() +
      "</div>";
  } else if (n === 2) {
    fields =
      '<span class="legend">Дни приёма</span><div class="chips" id="weekdays">' +
      weekdays() +
      '</div><label for="time-mode">Как задать время</label><select id="time-mode">' +
      options(
        [
          ["fixed", "Выбрать время"],
          ["hour", "Повторять с интервалом"],
        ],
        draft.hourly ? "hour" : "fixed",
      ) +
      "</select>";
    fields += draft.hourly
      ? '<div class="pair">' +
        input("hour-from", "С", draft.hourFrom, 'type="time" required') +
        input("hour-to", "До", draft.hourTo, 'type="time" required') +
        "</div>" +
        input(
          "interval",
          "Интервал, в часах",
          draft.interval,
          'type="number" min="1" max="24" required',
        )
      : '<span class="legend">Время напоминаний</span><div id="time-list">' +
        timeRows() +
        "</div>" +
        btn("Добавить время", "add-time", { cls: "mini", icon: "plus" });
    fields += '<p class="helper">Часовой пояс: ' + esc(S.tz) + "</p>";
  } else {
    fields =
      input("start", "Первый день курса", draft.start, 'type="date" required') +
      '<label for="end-mode">Когда заканчивается курс?</label><select id="end-mode">' +
      options(
        [
          ["open", "Без даты окончания"],
          ["length", "Указать длительность"],
          ["date", "Выбрать последний день"],
        ],
        draft.endMode,
      ) +
      '</select><div id="duration-fields">' +
      durationFields() +
      '</div><div class="summary-line" id="summary"></div>';
  }
  const titles = [
    "Что принимаем?",
    "Когда напоминать?",
    "Сколько длится курс?",
  ];
  sheet(
    titles[n - 1],
    '<form id="course-form" data-step="' +
      n +
      '">' +
      fields +
      '<div class="sheet-actions">' +
      back +
      '<button class="btn accent">' +
      (n === 3 ? "Сохранить курс" : "Дальше") +
      "</button></div></form>",
    (draft.id ? "Изменение курса" : "Новый курс") + " · " + n + " из 3",
  );
  if (n === 3) previewCourse();
}
function readStep(n) {
  if (n === 1)
    Object.assign(draft, {
      person: Number($("cperson").value),
      name: $("cname").value.trim(),
      amount: $("amount").value.trim(),
      meal: $("meal").value,
      note: $("note").value.trim(),
    });
  if (n === 2) {
    if (draft.hourly) {
      draft.hourFrom = $("hour-from").value;
      draft.hourTo = $("hour-to").value;
      draft.interval = Number($("interval").value);
      const toMin = (t) => {
        const [h, m] = t.split(":").map(Number);
        return h * 60 + m;
      };
      const start = toMin(draft.hourFrom),
        end = toMin(draft.hourTo);
      if (
        end < start ||
        !Number.isInteger(draft.interval) ||
        draft.interval < 1 ||
        draft.interval > 24
      )
        throw Error("Проверьте начало, конец и интервал.");
      draft.times = [];
      for (let i = start; i <= end; i += 60 * draft.interval)
        draft.times.push(
          String(Math.floor(i / 60)).padStart(2, "0") +
            ":" +
            String(i % 60).padStart(2, "0"),
        );
    } else captureTimes();
    draft.times = [...new Set(draft.times.filter(Boolean))].sort();
    if (!draft.times.length || !draft.days.length)
      throw Error("Выберите хотя бы один день и время.");
  }
  if (n === 3) {
    draft.start = $("start").value;
    if ($("length")) draft.length = $("length").value;
    draft.end = endValue();
  }
}
async function doAction(id, op, fields = {}) {
  const state = await save("action", { id: getD(id).id, op, ...fields });
  if (!state) return;
  close();
  toast(
    {
      taken: "🌿 Приём отмечен",
      skipped: "Пропуск записан",
      snooze:
        "⏰ Отложено до " +
        localClock(now() + 60 * (fields.minutes || 15), S.tz),
      undo: "Отметка отменена",
      actual: "Время приёма сохранено",
    }[op],
  );
  if (tg?.isVersionAtLeast?.("6.1"))
    tg.HapticFeedback?.notificationOccurred("success");
}
async function onClick(event) {
  const el = event.target.closest("[data-act]");
  if (!el || busy) return;
  const { act, id } = el.dataset;
  try {
    switch (act) {
      case "close":
        close();
        break;
      case "finish":
        close();
        tab = "today";
        filter = 0;
        await load(S.today);
        break;
      case "section":
        section = id;
        filter = 0;
        render();
        window.scrollTo(0, 0);
        break;
      case "school-day":
        schoolDay = Number(id);
        render();
        break;
      case "new-lesson":
        lessonForm();
        break;
      case "edit-lesson":
        lessonForm(S.lessons.find((row) => row.id === Number(id)));
        break;
      case "new-reminder":
        reminderForm();
        break;
      case "edit-reminder":
        reminderForm(S.reminders.find((row) => row.id === Number(id)));
        break;
      case "reminder-ask":
        assistantForm();
        break;
      case "record-voice":
        await toggleRecording(el);
        break;
      case "confirm-delete-lesson":
      case "confirm-delete-reminder":
        sheet("Удалить запись?", btn("Удалить", act.replace("confirm-", ""), { id, cls: "btn accent" }));
        break;
      case "confirm-delete-person":
        confirmDelete(
          "Удалить профиль «" + getP(id).name + "»?",
          "Курсы, отметки о приёмах и школьные занятия этого профиля будут удалены. Доступ по приглашению закроется.",
          id,
          "person",
          "delete-person",
        );
        break;
      case "confirm-delete-course":
        confirmDelete(
          "Удалить курс «" + getC(id).name + "»?",
          "Отметки об этом курсе исчезнут из журнала, а будущие напоминания отменятся.",
          id,
          "course",
          "delete-course",
        );
        break;
      case "delete-person":
      case "delete-course":
        if (await save(act, { id: Number(id) })) {
          close();
          toast(act === "delete-person" ? "Профиль удалён" : "Курс удалён");
        }
        break;
      case "delete-lesson":
        if (await save("delete-lesson", { id: Number(id) })) {
          close();
          toast("Занятие удалено");
        }
        break;
      case "complete-reminder":
      case "delete-reminder": {
        const row = S.reminders.find((item) => item.id === Number(id));
        if (row && await save("reminder-action", { id: row.id, version: row.version, op: act === "delete-reminder" ? "delete" : "done" })) {
          close();
          toast(act === "delete-reminder" ? "Напоминание удалено" : "Готово");
        }
        break;
      }
      case "tab":
        tab = id;
        filter = 0;
        if (id === "today") {
          day = S.today;
          await load(day);
        } else render();
        window.scrollTo(0, 0);
        break;
      case "date":
        await load(id);
        break;
      case "filter":
        filter = Number(id);
        render();
        break;
      case "new-self":
        personForm(true);
        break;
      case "new-person":
        personForm();
        break;
      case "pick-face":
        profileDraft.icon = id;
        $("faces").innerHTML = faceButtons();
        break;
      case "person":
        personSheet(id);
        break;
      case "edit-person":
        personForm(false, getP(id));
        break;
      case "invite": {
        const url = botUrl + "?start=pick_" + Number(id);
        if (tg?.openTelegramLink) {
          tg.openTelegramLink(url);
          tg.close();
        } else location.assign(url);
        break;
      }
      case "ask-disconnect": {
        const p = getP(id),
          invited = p.sharing === "invited";
        sheet(
          invited ? "Отозвать приглашение?" : "Отключить личный доступ?",
          "<p>" +
            (invited
              ? "Ссылка перестанет открывать профиль."
              : "Участник потеряет доступ к этому профилю и его напоминаниям. У создателя профиля останутся курсы, отметки и напоминания.") +
            '</p><div class="sheet-actions">' +
            btn("Назад", "person", { id, cls: "btn line" }) +
            btn(invited ? "Отозвать" : "Отключить", "disconnect", {
              id,
              cls: "btn accent",
            }) +
            "</div>",
        );
        break;
      }
      case "disconnect": {
        const result = await save("disconnect", { id: Number(id) });
        if (result && !result.disconnected) personSheet(id);
        break;
      }
      case "new-course":
        beginCourse(id);
        break;
      case "edit-course":
        beginCourse(null, getC(id));
        break;
      case "course":
        courseSheet(id);
        break;
      case "dose":
        doseSheet(id);
        break;
      case "pick-art":
        draft.art = id;
        $("art-options").innerHTML = artButtons();
        break;
      case "weekday": {
        const i = Number(id);
        draft.days = draft.days.includes(i)
          ? draft.days.filter((x) => x !== i)
          : [...draft.days, i].sort();
        $("weekdays").innerHTML = weekdays();
        break;
      }
      case "add-time": {
        captureTimes();
        const last = draft.times.at(-1) || "08:00";
        const next = (Number(last.slice(0, 2)) + 1) % 24;
        draft.times.push(String(next).padStart(2, "0") + last.slice(2));
        $("time-list").innerHTML = timeRows();
        break;
      }
      case "remove-time":
        captureTimes();
        draft.times.splice(Number(id), 1);
        $("time-list").innerHTML = timeRows();
        break;
      case "step-back": {
        const current = Number($("course-form").dataset.step);
        if (current === 2) {
          captureTimes();
        } else {
          draft.start = $("start").value || draft.start;
          if ($("end")) draft.end = $("end").value;
          if ($("length")) draft.length = $("length").value;
        }
        courseStep(Number(id));
        break;
      }
      case "take":
        await doAction(id, "taken");
        break;
      case "skip":
        await doAction(id, "skipped");
        break;
      case "undo":
        await doAction(id, "undo");
        break;
      case "later":
        sheet(
          "Когда напомнить?",
          '<form id="later-form" data-id="' +
            esc(id) +
            '">' +
            input(
              "minutes",
              "Через сколько минут?",
              15,
              'type="number" min="1" max="1440" required',
            ) +
            '<p class="helper">Изменится только это напоминание.</p><div class="sheet-actions"><button class="btn accent">Отложить</button></div></form>',
        );
        break;
      case "actual": {
        const d = getD(id),
          date = new Intl.DateTimeFormat("sv-SE", {
            timeZone: S.tz,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).format(new Date(d.actual * 1000));
        sheet(
          "Фактическое время приёма",
          '<form id="actual-form" data-id="' +
            esc(id) +
            '">' +
            input("actual-date", "Дата", date, 'type="date" required') +
            input(
              "actual-time",
              "Время",
              localClock(d.actual, S.tz),
              'type="time" required',
            ) +
            '<div class="sheet-actions"><button class="btn accent">Сохранить время</button></div></form>',
        );
        break;
      }
      case "ask-stop":
        sheet(
          "Завершить курс?",
          "<p>" +
            esc(getC(id).name) +
            '. Будущие напоминания будут отключены. Отметки сохранятся в журнале.</p><div class="sheet-actions">' +
            btn("Вернуться", "course", { id, cls: "btn line" }) +
            btn("Завершить", "stop", { id, cls: "btn accent" }) +
            "</div>",
        );
        break;
      case "stop":
        await save("stop", { id: Number(id) });
        close();
        toast("Курс завершён");
        break;
    }
  } catch (e) {
    err(e);
  }
}
document.addEventListener("click", onClick);
document.addEventListener("change", (e) => {
  if (e.target.id === "space-switch")
    resetSpace(e.target.value).catch(showLoadError);
  if (e.target.id === "time-mode") {
    captureTimes();
    draft.hourly = e.target.value === "hour";
    courseStep(2);
  }
  if (e.target.id === "end-mode") {
    draft.start = $("start").value || draft.start;
    draft.endMode = e.target.value;
    $("duration-fields").innerHTML = durationFields();
    previewCourse();
  }
});
document.addEventListener("input", (e) => {
  if (["start", "end", "length"].includes(e.target.id)) {
    if ($("start").value) draft.start = $("start").value;
    if ($("end")) $("end").min = draft.start;
    previewCourse();
  }
});
document.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (busy) return;
  const form = e.target;
  try {
    if (form.id === "person-form") {
      const name = $("pname").value.trim();
      if (!name) throw Error("Укажите имя профиля.");
      const data = await save("person", {
        ...(profileDraft.id ? { id: profileDraft.id } : {}),
        name,
        icon: profileDraft.icon,
      });
      if (data) {
        personSheet(data.result);
        toast("Профиль сохранён");
      }
    } else if (form.id === "course-form") {
      const step = Number(form.dataset.step);
      readStep(step);
      if (!draft.name) throw Error("Введите название.");
      if (step < 3) {
        courseStep(step + 1);
        return;
      }
      if (draft.end && draft.end < draft.start)
        throw Error("Последний день раньше начала курса.");
      if (!draft.id && !firstOccurrence(draft, draft.end))
        throw Error(
          "В этом курсе нет будущих напоминаний. Измените время или даты.",
        );
      const payload = Object.fromEntries(
        [
          "id",
          "person",
          "name",
          "amount",
          "meal",
          "note",
          "art",
          "times",
          "days",
          "start",
          "end",
        ]
          .filter((k) => draft[k] != null)
          .map((k) => [k, draft[k]]),
      );
      const data = await save("course", payload);
      if (data) {
        courseSheet(data.result, true);
      }
    } else if (form.id === "lesson-form") {
      const starts = $("lesson-start").value;
      const ends = $("lesson-end").value;
      if (ends && ends <= starts) throw Error("Окончание должно быть позже начала.");
      const selected = Number($("lesson-day").value);
      if (await save("lesson", {
        ...(form.dataset.id ? { id: Number(form.dataset.id) } : {}),
        person: Number($("lesson-person").value),
        title: $("lesson-title").value.trim(),
        school: $("lesson-school").value,
        weekday: selected,
        starts,
        ends,
        place: $("lesson-place").value.trim(),
      })) {
        schoolDay = selected;
        filter = 0;
        close();
        render();
        toast("Занятие сохранено");
      }
    } else if (form.id === "reminder-form") {
      const row = S.reminders.find((item) => item.id === Number(form.dataset.id));
      if (await save("reminder", {
        ...(row ? { id: row.id, version: row.version } : {}),
        title: $("reminder-title").value.trim(),
        date: $("reminder-date").value,
        time: $("reminder-time").value,
      })) {
        close();
        toast(isDemo ? "Сохранено в деморежиме" : "Напоминание сохранено");
      }
    } else if (form.id === "assistant-form") {
      if ($("assistant-submit").disabled) return;
      const text = $("assistant-text").value.trim();
      if (!text) throw Error("Введите дело и время.");
      $("form-error").textContent = "";
      await parseReminder("reminder-parse", { text });
    } else if (form.id === "later-form") {
      await doAction(form.dataset.id, "snooze", {
        minutes: Number($("minutes").value),
      });
    } else if (form.id === "actual-form") {
      const actual = inZone(
        $("actual-date").value,
        $("actual-time").value,
        S.tz,
      );
      if (actual > now() + 59) throw Error("Время приёма ещё не наступило.");
      await doAction(form.dataset.id, "actual", { actual });
    }
  } catch (ex) {
    err(ex);
  }
});
dialog.addEventListener("close", () => {
  voiceController?.abort();
  voiceController = null;
  stopVoice = null;
});
dialog.addEventListener("click", (e) => {
  if (e.target === dialog) {
    const r = dialog.getBoundingClientRect();
    if (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    )
      close();
  }
});
if (tg?.initData) {
  tg.ready();
  tg.expand();
  if (tg.isVersionAtLeast("6.1")) {
    tg.setHeaderColor("#132236");
    tg.setBackgroundColor("#101d2e");
  }
}
function showLoadError(e) {
  $("app").innerHTML =
    '<section class="panel empty-state"><h2>Не удалось открыть расписание</h2><p>' +
    esc(e.message) +
    '</p><a href="' + botUrl + '">Открыть Telegram-бота</a></section>';
}
load()
  .then(() => {
    if (
      isMember() &&
      new URLSearchParams(location.search).get("profile") === "1"
    )
      personSheet(S.space);
  })
  .catch((e) => {
    if (e.status === 403) resetSpace().catch(showLoadError);
    else showLoadError(e);
  });
async function refresh() {
  if (!S || document.hidden || dialog.open || busy) return;
  try {
    await load(day === S.today ? "" : day);
  } catch (e) {
    if (e.status === 403) await resetSpace().catch(showLoadError);
  }
}
setInterval(refresh, 30000);
document.addEventListener("visibilitychange", refresh);
