"""Family-owned profiles, courses and durable individual dose occurrences."""

import os
import re
import secrets
import sqlite3
import time
from contextlib import closing, contextmanager
from datetime import date, datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

DB = os.getenv("MAMAPLANNER_DB", "family.sqlite3")
ICONS = ("sun", "fox", "bear", "leaf", "star", "heart")
ART = ("bottle", "capsules", "blister")
MEALS = ("", "До еды", "Во время еды", "После еды", "Независимо от еды")
CLOCK = re.compile(r"(?:[01]\d|2[0-3]):[0-5]\d\Z")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def field(data, key, limit, required=False):
    value = data.get(key, "")
    require(isinstance(value, str), "Проверьте текстовые поля")
    value = value.strip()
    require((not required or value) and len(value) <= limit, "Проверьте длину поля")
    return value


def zone(name):
    try:
        return ZoneInfo(name)
    except (ValueError, TypeError, ZoneInfoNotFoundError):
        raise ValueError("Неизвестный часовой пояс") from None


@contextmanager
def transaction():
    con = sqlite3.connect(DB, timeout=12, isolation_level=None)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    try:
        con.execute("BEGIN IMMEDIATE")
        yield con
        con.commit()
    except BaseException:
        con.rollback()
        raise
    finally:
        con.close()


def initialize():
    with closing(sqlite3.connect(DB)) as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.executescript("""
        CREATE TABLE IF NOT EXISTS households (
          owner INTEGER PRIMARY KEY, tz TEXT NOT NULL, reachable INTEGER NOT NULL DEFAULT 1);
        CREATE TABLE IF NOT EXISTS people (
          id INTEGER PRIMARY KEY, owner INTEGER NOT NULL REFERENCES households(owner),
          name TEXT NOT NULL, icon TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS courses (
          id INTEGER PRIMARY KEY, person INTEGER NOT NULL REFERENCES people(id),
          name TEXT NOT NULL, amount TEXT NOT NULL, meal TEXT NOT NULL, note TEXT NOT NULL,
          art TEXT NOT NULL, times TEXT NOT NULL, days TEXT NOT NULL, start TEXT NOT NULL,
          end TEXT NOT NULL, effective INTEGER NOT NULL, stopped INTEGER);
        CREATE TABLE IF NOT EXISTS doses (
          id INTEGER PRIMARY KEY, course INTEGER NOT NULL REFERENCES courses(id),
          owner INTEGER NOT NULL, day TEXT NOT NULL, clock TEXT NOT NULL, due INTEGER NOT NULL,
          name TEXT NOT NULL, amount TEXT NOT NULL, meal TEXT NOT NULL, note TEXT NOT NULL,
          art TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', marked INTEGER,
          actual INTEGER, notify INTEGER, message INTEGER, lease INTEGER DEFAULT 0,
          UNIQUE(course,day,clock));
        CREATE INDEX IF NOT EXISTS due_queue ON doses(notify,lease);
        CREATE INDEX IF NOT EXISTS household_day ON doses(owner,day,due);
        CREATE TABLE IF NOT EXISTS lessons (
          id INTEGER PRIMARY KEY AUTOINCREMENT, person INTEGER NOT NULL REFERENCES people(id),
          title TEXT NOT NULL, school TEXT NOT NULL, weekday INTEGER NOT NULL,
          starts TEXT NOT NULL, ends TEXT NOT NULL, place TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS lessons_person ON lessons(person,weekday,starts);
        CREATE TABLE IF NOT EXISTS reminders (
          id INTEGER PRIMARY KEY AUTOINCREMENT, actor INTEGER NOT NULL, title TEXT NOT NULL,
          due INTEGER NOT NULL, tz TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending',
          version INTEGER NOT NULL DEFAULT 1, delivered INTEGER, lease INTEGER NOT NULL DEFAULT 0,
          source INTEGER, UNIQUE(actor,source));
        CREATE INDEX IF NOT EXISTS reminders_actor ON reminders(actor,state,due);
        CREATE INDEX IF NOT EXISTS reminders_queue ON reminders(state,delivered,due,lease);
        CREATE TABLE IF NOT EXISTS requests (
          owner INTEGER NOT NULL, request_id TEXT NOT NULL, kind TEXT NOT NULL, result INTEGER,
          PRIMARY KEY(owner,request_id));
        CREATE TABLE IF NOT EXISTS bot_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS retired_ids (
          entity TEXT PRIMARY KEY, last_id INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS members (
          person INTEGER PRIMARY KEY REFERENCES people(id), owner INTEGER NOT NULL REFERENCES households(owner),
          chat INTEGER NOT NULL, since INTEGER NOT NULL, reachable INTEGER NOT NULL DEFAULT 1,
          UNIQUE(owner,chat));
        CREATE INDEX IF NOT EXISTS member_chat ON members(chat);
        CREATE TABLE IF NOT EXISTS invitations (
          person INTEGER PRIMARY KEY REFERENCES people(id), picker INTEGER NOT NULL UNIQUE,
          expires INTEGER NOT NULL, target INTEGER, token TEXT UNIQUE);
        CREATE TABLE IF NOT EXISTS deliveries (
          dose INTEGER NOT NULL REFERENCES doses(id) ON DELETE CASCADE, chat INTEGER NOT NULL,
          notify INTEGER, message INTEGER, lease INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(dose,chat));
        CREATE INDEX IF NOT EXISTS delivery_queue ON deliveries(notify,lease);
        CREATE TRIGGER IF NOT EXISTS remove_dose_refresh AFTER DELETE ON doses BEGIN
          DELETE FROM bot_state WHERE key='refresh:' || OLD.id;
        END;
        CREATE TRIGGER IF NOT EXISTS dose_recipients AFTER INSERT ON doses BEGIN
          INSERT INTO deliveries(dose,chat,notify) VALUES(NEW.id,NEW.owner,NEW.notify);
          INSERT INTO deliveries(dose,chat,notify) SELECT NEW.id,m.chat,NEW.notify
            FROM courses c JOIN members m ON m.person=c.person WHERE c.id=NEW.course AND NEW.due>=m.since;
        END;
        BEGIN IMMEDIATE;
        INSERT OR IGNORE INTO deliveries(dose,chat,notify,message)
          SELECT id,owner,notify,message FROM doses
          WHERE NOT EXISTS (SELECT 1 FROM bot_state WHERE key='delivery_migration_v1');
        INSERT OR IGNORE INTO bot_state VALUES('delivery_migration_v1','done');
        COMMIT;
        """)
        # IDs in existing Telegram buttons and profile links must never be reassigned.
        for table in ("people", "courses", "doses"):
            db.execute(f"""
                CREATE TRIGGER IF NOT EXISTS {table}_retire_id AFTER DELETE ON {table} BEGIN
                  INSERT INTO retired_ids VALUES ('{table}', OLD.id)
                  ON CONFLICT(entity) DO UPDATE SET last_id=excluded.last_id
                  WHERE excluded.last_id>last_id;
                END
            """)


def next_id(db, table):
    return db.execute(
        f"""SELECT max(COALESCE((SELECT max(id) FROM {table}),0),
                      COALESCE((SELECT last_id FROM retired_ids WHERE entity=?),0))+1""",
        (table,),
    ).fetchone()[0]


def ensure_house(db, owner, tz):
    db.execute(
        "INSERT OR IGNORE INTO households(owner,tz) VALUES(?,?)", (owner, zone(tz).key)
    )


def add_person(db, owner, data):
    name = field(data, "name", 50, True)
    icon = data.get("icon", "sun")
    require(icon in ICONS, "Выберите значок")
    if data.get("id") is not None:
        updated = db.execute(
            "UPDATE people SET name=?,icon=? WHERE id=? AND owner=?",
            (name, icon, data["id"], owner),
        )
        require(updated.rowcount, "Профиль не найден")
        return data["id"]
    return db.execute(
        "INSERT INTO people(id,owner,name,icon) VALUES(?,?,?,?)",
        (next_id(db, "people"), owner, name, icon),
    ).lastrowid


def spaces(db, actor):
    result = [
        dict(s)
        for s in db.execute(
            """
        SELECT p.id,p.name FROM members m JOIN people p ON p.id=m.person
        WHERE m.chat=? ORDER BY m.since DESC,p.id DESC""",
            (actor,),
        )
    ]
    if (
        not result
        or db.execute("SELECT 1 FROM people WHERE owner=? LIMIT 1", (actor,)).fetchone()
    ):
        result.append({"id": "own", "name": "Моя семья"})
    return result


def resolve_space(db, actor, key, available):
    if not key:
        key = available[0]["id"]
    if key == "own":
        return actor, None
    row = db.execute(
        "SELECT owner,person FROM members WHERE chat=? AND person=?", (actor, key)
    ).fetchone()
    if not row:
        raise LookupError("Доступ к профилю закрыт")
    return row["owner"], row["person"]


def start_picker(db, owner, person, now):
    row = db.execute(
        "SELECT name FROM people WHERE owner=? AND id=?", (owner, person)
    ).fetchone()
    require(row, "Профиль не найден")
    require(
        not db.execute("SELECT 1 FROM members WHERE person=?", (person,)).fetchone(),
        "У этого профиля уже есть получатель",
    )
    picker = secrets.randbelow(2**31 - 1) + 1
    while db.execute("SELECT 1 FROM invitations WHERE picker=?", (picker,)).fetchone():
        picker = secrets.randbelow(2**31 - 1) + 1
    db.execute(
        "INSERT OR REPLACE INTO invitations(person,picker,expires) VALUES(?,?,?)",
        (person, picker, now + 48 * 3600),
    )
    return picker, row["name"]


def address_invitation(db, owner, picker, target, now):
    row = db.execute(
        """SELECT i.*,p.name FROM invitations i JOIN people p ON p.id=i.person
        WHERE i.picker=? AND p.owner=? AND i.expires>?""",
        (picker, owner, now),
    ).fetchone()
    require(row, "Приглашение устарело. Откройте профиль и выберите контакт ещё раз.")
    require(
        type(target) is int and target > 0 and target != owner,
        "Выберите другого человека",
    )
    require(
        not db.execute(
            "SELECT 1 FROM members WHERE owner=? AND chat=?", (owner, target)
        ).fetchone(),
        "Этот контакт уже подключён к другому профилю вашей семьи",
    )
    if row["target"] == target:
        return row["token"]
    require(
        row["target"] is None,
        "Контакт уже выбран. Откройте профиль для нового приглашения.",
    )
    token = secrets.token_urlsafe(24)
    db.execute(
        "UPDATE invitations SET target=?,token=?,expires=? WHERE picker=?",
        (target, token, now + 48 * 3600, picker),
    )
    return token


def accept_invitation(db, chat, token, now):
    row = db.execute(
        """SELECT p.id,p.name,p.owner,h.tz FROM invitations i JOIN people p ON p.id=i.person
        JOIN households h ON h.owner=p.owner WHERE i.token=? AND i.target=? AND i.expires>?""",
        (token, chat, now),
    ).fetchone()
    require(
        row,
        "Приглашение недоступно для этого аккаунта. Попросите новую ссылку у отправителя.",
    )
    if db.execute(
        "SELECT 1 FROM members WHERE person=? AND chat=?", (row["id"], chat)
    ).fetchone():
        return row
    require(
        not db.execute(
            "SELECT 1 FROM members WHERE owner=? AND chat=?", (row["owner"], chat)
        ).fetchone(),
        "В этой семье у вас уже есть подключённый профиль",
    )
    db.execute(
        "INSERT INTO members(person,owner,chat,since) VALUES(?,?,?,?)",
        (row["id"], row["owner"], chat, now),
    )
    today = datetime.fromtimestamp(now, zone(row["tz"])).date()
    materialize(db, row["owner"], today, zone(row["tz"]))
    # Include already materialized future days, and the latest outstanding dose today.
    db.execute(
        """INSERT OR IGNORE INTO deliveries(dose,chat,notify)
      SELECT d.id,?,COALESCE(d.notify,d.due) FROM doses d JOIN courses c ON c.id=d.course
      WHERE c.person=? AND c.stopped IS NULL AND d.status='pending' AND (d.due>=? OR d.notify>?)""",
        (chat, row["id"], now, now),
    )
    db.execute(
        """INSERT OR IGNORE INTO deliveries(dose,chat,notify)
      SELECT d.id,?,? FROM doses d JOIN courses c ON c.id=d.course WHERE c.person=?
      AND c.stopped IS NULL AND d.status='pending' AND d.day=? AND d.due<?
      AND COALESCE(d.notify,0)<=? ORDER BY d.due DESC,d.id DESC LIMIT 1""",
        (chat, now, row["id"], today.isoformat(), now, now),
    )
    return row


def disconnect(db, owner, person):
    require(
        db.execute(
            "SELECT 1 FROM people WHERE owner=? AND id=?", (owner, person)
        ).fetchone(),
        "Профиль не найден",
    )
    db.execute(
        """DELETE FROM deliveries WHERE chat IN (SELECT chat FROM members WHERE person=?)
        AND dose IN (SELECT d.id FROM doses d JOIN courses c ON c.id=d.course WHERE c.person=?)""",
        (person, person),
    )
    db.execute("DELETE FROM members WHERE person=?", (person,))
    db.execute("DELETE FROM invitations WHERE person=?", (person,))


def delete_person(db, owner, person):
    require(type(person) is int and person > 0, "Профиль не найден")
    disconnect(db, owner, person)
    db.execute(
        "DELETE FROM doses WHERE course IN (SELECT id FROM courses WHERE person=?)",
        (person,),
    )
    db.execute("DELETE FROM courses WHERE person=?", (person,))
    db.execute("DELETE FROM lessons WHERE person=?", (person,))
    db.execute("DELETE FROM people WHERE id=?", (person,))
    return person


def parse_day(value):
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError):
        raise ValueError("Проверьте дату") from None


def save_course(db, owner, data, now):
    person = data.get("person")
    require(
        db.execute(
            "SELECT 1 FROM people WHERE id=? AND owner=?", (person, owner)
        ).fetchone(),
        "Профиль не найден",
    )
    name = field(data, "name", 90, True)
    amount, note = field(data, "amount", 70), field(data, "note", 160)
    meal, art = data.get("meal", ""), data.get("art", "bottle")
    require(meal in MEALS and art in ART, "Проверьте данные курса")
    times, days = data.get("times"), data.get("days")
    require(
        isinstance(times, list)
        and 0 < len(times) <= 1440
        and all(isinstance(t, str) and CLOCK.fullmatch(t) for t in times),
        "Добавьте время приёма",
    )
    require(
        isinstance(days, list)
        and 0 < len(days) <= 7
        and all(type(d) is int and 0 <= d < 7 for d in days),
        "Выберите дни недели",
    )
    start, end = parse_day(data.get("start")), data.get("end", "")
    require(end == "" or parse_day(end) >= start, "Окончание курса раньше начала")
    values = (
        name,
        amount,
        meal,
        note,
        art,
        ",".join(sorted(set(times))),
        ",".join(map(str, sorted(set(days)))),
        start.isoformat(),
        end,
        now,
    )
    cid = data.get("id")
    if cid is None:
        return db.execute(
            """INSERT INTO courses(id,name,amount,meal,note,art,times,days,start,end,effective,person)
                             VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
            (next_id(db, "courses"), *values, person),
        ).lastrowid
    require(
        db.execute(
            "SELECT 1 FROM courses WHERE id=? AND person=? AND stopped IS NULL",
            (cid, person),
        ).fetchone(),
        "Курс не найден",
    )
    db.execute(
        """UPDATE courses SET name=?,amount=?,meal=?,note=?,art=?,times=?,days=?,start=?,end=?,effective=?
                  WHERE id=?""",
        (*values, cid),
    )
    db.execute(
        "DELETE FROM doses WHERE course=? AND due>? AND status='pending' AND message IS NULL",
        (cid, now),
    )
    return cid


def delete_course(db, owner, course):
    require(type(course) is int and course > 0, "Курс не найден")
    require(
        db.execute(
            """SELECT 1 FROM courses c JOIN people p ON p.id=c.person
               WHERE c.id=? AND p.owner=?""",
            (course, owner),
        ).fetchone(),
        "Курс не найден",
    )
    db.execute("DELETE FROM doses WHERE course=?", (course,))
    db.execute("DELETE FROM courses WHERE id=?", (course,))
    return course


def stop_course(db, owner, cid, now, person=None):
    row = db.execute(
        """UPDATE courses SET stopped=? WHERE id=? AND stopped IS NULL AND
        person IN (SELECT id FROM people WHERE owner=?) AND (? IS NULL OR person=?)""",
        (now, cid, owner, person, person),
    )
    require(row.rowcount, "Курс уже завершён")
    db.execute(
        "DELETE FROM doses WHERE course=? AND due>? AND status='pending'", (cid, now)
    )
    db.execute("UPDATE doses SET notify=NULL WHERE course=?", (cid,))
    db.execute(
        "UPDATE deliveries SET notify=NULL WHERE dose IN (SELECT id FROM doses WHERE course=?)",
        (cid,),
    )


def materialize(db, owner, day, tz):
    daystr = day.isoformat()
    dose_id = next_id(db, "doses")
    courses = db.execute(
        """SELECT c.* FROM courses c JOIN people p ON p.id=c.person
        WHERE p.owner=? AND start<=? AND (end='' OR end>=?)""",
        (owner, daystr, daystr),
    )
    for c in courses:
        if str(day.weekday()) not in c["days"].split(","):
            continue
        for clock in c["times"].split(","):
            dt = datetime.fromisoformat(daystr + "T" + clock).replace(tzinfo=tz)
            due = int(dt.timestamp())
            if due + 59 < c["effective"] or (c["stopped"] and due > c["stopped"]):
                continue
            inserted = db.execute(
                """INSERT OR IGNORE INTO doses(id,course,owner,day,clock,due,name,amount,meal,note,art,notify)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    dose_id,
                    c["id"],
                    owner,
                    daystr,
                    clock,
                    due,
                    c["name"],
                    c["amount"],
                    c["meal"],
                    c["note"],
                    c["art"],
                    due if not c["stopped"] else None,
                ),
            )
            if inserted.rowcount:
                dose_id += 1


def snapshot(db, owner, day_arg, now, person=None):
    h = db.execute("SELECT * FROM households WHERE owner=?", (owner,)).fetchone()
    tz = zone(h["tz"])
    today = datetime.fromtimestamp(now, tz).date()
    day = parse_day(day_arg) if day_arg else today
    require(abs((day - today).days) <= 370, "Выберите дату в пределах года")
    materialize(db, owner, day, tz)
    people = [
        dict(x)
        for x in db.execute(
            """SELECT p.id,p.name,p.icon,CASE
              WHEN m.person IS NOT NULL THEN 'connected'
              WHEN i.target IS NOT NULL AND i.expires>? THEN 'invited' ELSE '' END AS sharing
              FROM people p LEFT JOIN members m ON m.person=p.id LEFT JOIN invitations i ON i.person=p.id
              WHERE p.owner=? AND (? IS NULL OR p.id=?) ORDER BY p.id""",
            (now, owner, person, person),
        )
    ]
    courses = [
        dict(x)
        for x in db.execute(
            """SELECT c.* FROM courses c JOIN people p
        ON p.id=c.person WHERE p.owner=? AND (? IS NULL OR p.id=?) ORDER BY c.id""",
            (owner, person, person),
        )
    ]
    for c in courses:
        c["times"] = c["times"].split(",")
        c["days"] = list(map(int, c["days"].split(",")))
    doses = [
        dict(x)
        for x in db.execute(
            """SELECT d.id,c.person,d.course,d.clock,d.due,d.name,d.amount,
        d.meal,d.note,d.art,d.status,d.marked,d.actual,d.notify,d.message IS NOT NULL AS delivered FROM doses d
        JOIN courses c ON c.id=d.course WHERE d.owner=? AND day=? AND (? IS NULL OR c.person=?) ORDER BY d.due,d.id""",
            (owner, day.isoformat(), person, person),
        )
    ]
    return {
        "people": people,
        "courses": courses,
        "doses": doses,
        "day": day.isoformat(),
        "today": today.isoformat(),
        "tz": tz.key,
    }


def action(db, owner, did, op, now, data=None, person=None):
    data = data or {}
    dose = db.execute(
        """SELECT d.* FROM doses d JOIN courses c ON c.id=d.course
           WHERE d.id=? AND d.owner=? AND (? IS NULL OR c.person=?)""",
        (did, owner, person, person),
    ).fetchone()
    require(dose, "Приём не найден")
    require(dose["due"] <= now + 59, "Время этого приёма ещё не наступило")
    if op == "undo":
        db.execute(
            "UPDATE doses SET status='pending',actual=NULL,marked=NULL,notify=NULL WHERE id=?",
            (did,),
        )
    elif op == "actual":
        require(dose["status"] == "taken", "Сначала отметьте приём")
        value = data.get("actual")
        require(
            type(value) is int and 0 < value <= now + 59 and now - value < 370 * 86400,
            "Проверьте время приёма",
        )
        db.execute("UPDATE doses SET actual=? WHERE id=?", (value, did))
    elif op in ("taken", "skipped"):
        require(
            dose["status"] in ("pending", op),
            "Этот приём уже отмечен. Откройте расписание для уточнения.",
        )
        db.execute(
            """UPDATE doses SET status=?,marked=?,actual=?,notify=NULL
            WHERE id=? AND status='pending'""",
            (op, now, now if op == "taken" else None, did),
        )
    elif op == "snooze":
        require(dose["status"] == "pending", "Этот приём уже отмечен")
        require(
            not db.execute(
                "SELECT stopped FROM courses WHERE id=?", (dose["course"],)
            ).fetchone()[0],
            "Курс уже завершён",
        )
        minutes = data.get("minutes", 15)
        require(type(minutes) is int and 1 <= minutes <= 1440, "Проверьте интервал")
        db.execute(
            "UPDATE doses SET notify=?,lease=0 WHERE id=? AND status='pending'",
            (now + minutes * 60, did),
        )
    else:
        raise ValueError("Неизвестное действие")
    if op != "actual":
        db.execute(
            """UPDATE deliveries SET notify=(SELECT notify FROM doses WHERE id=?),lease=0
            WHERE dose=?""",
            (did, did),
        )
    if db.execute(
        "SELECT 1 FROM deliveries WHERE dose=? AND message IS NOT NULL LIMIT 1", (did,)
    ).fetchone():
        db.execute(
            "INSERT OR REPLACE INTO bot_state(key,value) VALUES(?,?)",
            (f"refresh:{did}", f"{owner}/{secrets.token_hex(8)}"),
        )
    return dose["message"]


def timestamp():
    return int(time.time())
