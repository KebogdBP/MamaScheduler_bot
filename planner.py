"""School timetables and personal Telegram reminders."""

from datetime import datetime

import core

SCHOOLS = ("regular", "music", "other")


def snapshot(db, owner, person, actor):
    lessons = db.execute(
        """SELECT l.* FROM lessons l JOIN people p ON p.id=l.person
           WHERE p.owner=? AND (? IS NULL OR l.person=?) ORDER BY l.weekday,l.starts,l.id""",
        (owner, person, person),
    )
    reminders = db.execute(
        """SELECT id,title,due,tz,state,version,delivered FROM reminders
           WHERE actor=? AND state IN ('pending','done')
           ORDER BY state DESC, CASE WHEN state='done' THEN -due ELSE due END,id""",
        (actor,),
    )
    return {
        "lessons": list(map(dict, lessons)),
        "reminders": list(map(dict, reminders)),
    }


def save_lesson(db, owner, data):
    person = data.get("person")
    core.require(
        db.execute(
            "SELECT id FROM people WHERE id=? AND owner=?", (person, owner)
        ).fetchone(),
        "Выберите профиль ребёнка",
    )
    title = core.field(data, "title", 100, True)
    school = data.get("school")
    weekday = data.get("weekday")
    starts = core.field(data, "starts", 5, True)
    ends = core.field(data, "ends", 5)
    place = core.field(data, "place", 140)
    core.require(school in SCHOOLS, "Выберите тип школы")
    core.require(type(weekday) is int and 0 <= weekday <= 6, "Выберите день недели")
    core.require(core.CLOCK.fullmatch(starts), "Укажите время начала")
    core.require(
        not ends or (core.CLOCK.fullmatch(ends) and starts < ends),
        "Укажите время окончания позже начала",
    )
    fields = (person, title, school, weekday, starts, ends, place)
    if data.get("id") is not None:
        row = db.execute(
            """UPDATE lessons SET person=?,title=?,school=?,weekday=?,starts=?,ends=?,place=?
               WHERE id=? AND person IN (SELECT id FROM people WHERE owner=?)""",
            (*fields, data["id"], owner),
        )
        core.require(row.rowcount, "Занятие не найдено")
        return data["id"]
    return db.execute(
        "INSERT INTO lessons(person,title,school,weekday,starts,ends,place) VALUES(?,?,?,?,?,?,?)",
        fields,
    ).lastrowid


def delete_lesson(db, owner, lesson):
    row = db.execute(
        "DELETE FROM lessons WHERE id=? AND person IN (SELECT id FROM people WHERE owner=?)",
        (lesson, owner),
    )
    core.require(row.rowcount, "Занятие не найдено")
    return lesson


def reminder_values(data, tz, now):
    title = core.field(data, "title", 220, True)
    day = core.parse_day(data.get("date"))
    clock = core.field(data, "time", 5, True)
    core.require(core.CLOCK.fullmatch(clock), "Укажите время напоминания")
    hour, minute = map(int, clock.split(":"))
    wall = datetime(day.year, day.month, day.day, hour, minute, tzinfo=tz)
    due = int(wall.timestamp())
    core.require(
        datetime.fromtimestamp(due, tz) == wall,
        "В этот день часы переводятся. Выберите другое время.",
    )
    core.require(due > now, "Выберите время в будущем")
    return title, due, tz.key


def save_reminder(db, actor, data, tz, now):
    values = reminder_values(data, tz, now)
    if data.get("id") is not None:
        row = db.execute(
            """UPDATE reminders SET title=?,due=?,tz=?,version=version+1,delivered=NULL,lease=0
               WHERE actor=? AND id=? AND state='pending' AND version=?""",
            (*values, actor, data["id"], data.get("version")),
        )
        core.require(row.rowcount, "Напоминание уже изменено. Откройте его заново.")
        return data["id"]
    return db.execute(
        "INSERT INTO reminders(actor,title,due,tz) VALUES(?,?,?,?)", (actor, *values)
    ).lastrowid


def reminder_action(db, actor, rid, version, op, now):
    if op == "done":
        row = db.execute(
            """UPDATE reminders SET state='done',version=version+1,lease=0
               WHERE actor=? AND id=? AND version=? AND state='pending'""",
            (actor, rid, version),
        )
    elif op == "later":
        row = db.execute(
            """UPDATE reminders SET due=?,delivered=NULL,lease=0,version=version+1
               WHERE actor=? AND id=? AND version=? AND state='pending'""",
            (now + 600, actor, rid, version),
        )
    elif op == "delete":
        row = db.execute(
            "DELETE FROM reminders WHERE actor=? AND id=? AND version=? AND state IN ('pending','done')",
            (actor, rid, version),
        )
    else:
        raise ValueError("Неизвестное действие")
    core.require(row.rowcount, "Напоминание уже изменено или удалено")
    return rid


def chat_timezone(db, actor):
    row = (
        db.execute(
            """SELECT h.tz FROM households h JOIN members m ON m.owner=h.owner
           WHERE m.chat=? ORDER BY m.since DESC,m.person DESC LIMIT 1""",
            (actor,),
        ).fetchone()
        if core.spaces(db, actor)[0]["id"] != "own"
        else db.execute("SELECT tz FROM households WHERE owner=?", (actor,)).fetchone()
    )
    return core.zone(row["tz"] if row else "Europe/Moscow")


def draft_for_message(db, actor, source):
    return db.execute(
        "SELECT * FROM reminders WHERE actor=? AND source=?", (actor, source)
    ).fetchone()


def save_draft(db, actor, source, draft, tz, now):
    title, due, tz_name = reminder_values(draft, tz, now)
    db.execute(
        """INSERT OR IGNORE INTO reminders(actor,title,due,tz,state,source)
           VALUES(?,?,?,?,'draft',?)""",
        (actor, title, due, tz_name, source),
    )
    return draft_for_message(db, actor, source)


def confirm_draft(db, actor, rid, now, accept):
    if accept:
        row = db.execute(
            """UPDATE reminders SET state='pending'
               WHERE id=? AND actor=? AND state='draft' AND due>?""",
            (rid, actor, now),
        )
    else:
        row = db.execute(
            "UPDATE reminders SET state='cancelled' WHERE id=? AND actor=? AND state='draft'",
            (rid, actor),
        )
    core.require(row.rowcount, "Этот черновик уже обработан или время прошло")
