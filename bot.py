"""Private-chat Telegram bot and a single durable notification dispatcher."""

import json
import logging
import os
import re
import sqlite3
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import urlencode

import core

LOG = logging.getLogger("artlife")
TOKEN = os.environ.get("BOT_TOKEN", "")
URL_FILE = Path(os.getenv("PUBLIC_URL_FILE", "/run/artlife-ingress/url"))
ICON = {
    "sun": "☀️",
    "fox": "🦊",
    "bear": "🐻",
    "leaf": "🌿",
    "star": "⭐",
    "heart": "💛",
}


class TelegramError(Exception):
    def __init__(self, code, wait=0):
        super().__init__(f"Telegram {code}")
        self.code, self.wait = code, wait


def api(method, **payload):
    request = urllib.request.Request(
        "https://api.telegram.org/bot" + TOKEN + "/" + method,
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=36) as stream:
            return json.load(stream)["result"]
    except urllib.error.HTTPError as e:
        try:
            details = json.load(e)
        except ValueError:
            details = {}
        raise TelegramError(
            e.code, details.get("parameters", {}).get("retry_after", 0)
        ) from None


def public_url():
    if os.getenv("PUBLIC_URL"):
        return os.environ["PUBLIC_URL"]
    return URL_FILE.read_text().strip() if URL_FILE.exists() else ""


def card(row, tz, now):
    icon = ICON.get(row["icon"], "🌿")
    lines = [f"{icon} {row['person_name']} · {row['clock']}", f"💊 {row['name']}"]
    if row["amount"]:
        lines.append(row["amount"])
    if row["meal"]:
        lines.append("🍽 " + row["meal"])
    if row["note"]:
        lines.append(row["note"])
    did = row["id"]

    def button(label, op):
        return {"text": label, "callback_data": f"{op}:{did}"}

    if row["status"] == "pending":
        if row["notify"] and row["notify"] > now:
            lines.append(
                "⏰ Следующее напоминание в "
                + datetime.fromtimestamp(row["notify"], tz).strftime("%H:%M")
            )
        keys = [
            [button("✅ Принято", "taken"), button("⏰ Через 15 мин", "snooze")],
            [button("Пропустить", "skipped")],
        ]
    else:
        if row["status"] == "taken":
            lines.append(
                "🌿 Приём отмечен в "
                + datetime.fromtimestamp(row["actual"], tz).strftime("%H:%M")
            )
        else:
            lines.append("Пропуск записан")
        keys = [[button("Отменить отметку", "undo")]]
    return {"text": "\n".join(lines), "reply_markup": {"inline_keyboard": keys}}


def get_dose(db, did, owner):
    return db.execute(
        """SELECT d.*,p.id person,p.name person_name,p.icon,h.tz FROM doses d JOIN courses c ON c.id=d.course
        JOIN people p ON p.id=c.person JOIN households h ON h.owner=d.owner WHERE d.id=? AND d.owner=?""",
        (did, owner),
    ).fetchone()


def dose_card(row, chat, now):
    payload = card(row, core.zone(row["tz"]), now)
    url = public_url()
    if url and chat != row["owner"]:
        payload["reply_markup"]["inline_keyboard"].append(
            [
                {
                    "text": "Мой профиль",
                    "web_app": {"url": profile_url(url, row["person"])},
                }
            ]
        )
    return payload


def edit_card(owner, did):
    with core.transaction() as db:
        copies = list(
            db.execute(
                "SELECT chat FROM deliveries WHERE dose=? AND message IS NOT NULL",
                (did,),
            )
        )
    for copy in copies:
        chat = copy["chat"]
        with core.transaction() as db:
            row = get_dose(db, did, owner)
            target = db.execute(
                "SELECT message FROM deliveries WHERE dose=? AND chat=?", (did, chat)
            ).fetchone()
        if row and target:
            try:
                api(
                    "editMessageText",
                    chat_id=chat,
                    message_id=target["message"],
                    **dose_card(row, chat, core.timestamp()),
                )
            except TelegramError as e:
                if e.code not in (400, 403):
                    raise


def profile_url(url, person):
    return url.rstrip("/") + "/?" + urlencode({"space": person, "profile": 1})


def launch_button(label, url):
    return (
        {
            "reply_markup": {
                "inline_keyboard": [[{"text": label, "web_app": {"url": url}}]]
            }
        }
        if url
        else {}
    )


def private_message(msg):
    chat = msg["chat"]["id"]
    words = msg.get("text", "").split(maxsplit=1)
    shared = msg.get("users_shared")
    if not shared and (not words or words[0] not in ("/start", "/today", "/help")):
        return
    now = core.timestamp()
    url = public_url()
    with core.transaction() as db:
        db.execute("UPDATE households SET reachable=1 WHERE owner=?", (chat,))
        db.execute("UPDATE members SET reachable=1 WHERE chat=?", (chat,))
        available = core.spaces(db, chat)
    arg = words[1] if len(words) == 2 and words[0] == "/start" else ""
    try:
        if shared:
            with core.transaction() as db:
                users = shared.get("users", [])
                core.require(len(users) == 1, "Выберите один контакт")
                user = users[0]
                token = core.address_invitation(
                    db, chat, shared.get("request_id"), user.get("user_id"), now
                )
            join = "https://t.me/MamaScheduler_bot?start=join_" + token
            note = "Открой приглашение и нажми «Старт». Твоё расписание уже готово."
            username = user.get("username", "")
            if re.fullmatch(r"[A-Za-z0-9_]{1,32}", username):
                share = (
                    "https://t.me/"
                    + username
                    + "?"
                    + urlencode({"text": note + " " + join})
                )
            else:
                share = "https://t.me/share/url?" + urlencode(
                    {"url": join, "text": note}
                )
            api(
                "sendMessage",
                chat_id=chat,
                text="Отправьте приглашение выбранному человеку. Ссылка откроет профиль только в его аккаунте и действует 48 часов.\n\n"
                + join,
                reply_markup={
                    "inline_keyboard": [
                        [{"text": "Отправить приглашение", "url": share}]
                    ]
                },
            )
            return
        if arg.startswith("pick_"):
            core.require(
                re.fullmatch(r"[1-9][0-9]{0,17}", arg[5:]), "Профиль не найден"
            )
            with core.transaction() as db:
                picker, name = core.start_picker(db, chat, int(arg[5:]), now)
            api(
                "sendMessage",
                chat_id=chat,
                text=f"Кому отправлять напоминания по профилю «{name}»? Выберите человека в Telegram.",
                reply_markup={
                    "keyboard": [
                        [
                            {
                                "text": "Выбрать контакт",
                                "request_users": {
                                    "request_id": picker,
                                    "user_is_bot": False,
                                    "max_quantity": 1,
                                    "request_username": True,
                                },
                            }
                        ]
                    ],
                    "resize_keyboard": True,
                    "one_time_keyboard": True,
                },
            )
            return
        if arg.startswith("join_"):
            with core.transaction() as db:
                p = core.accept_invitation(db, chat, arg[5:], now)
            api(
                "sendMessage",
                chat_id=chat,
                text=f"🌿 {p['name']}, ваш профиль подключён. Здесь будут напоминания о ваших приёмах. Профиль и курсы уже заполнены, их можно редактировать.",
                **launch_button(
                    "Открыть мой профиль", profile_url(url, p["id"]) if url else ""
                ),
            )
            return
    except ValueError as e:
        api(
            "sendMessage",
            chat_id=chat,
            text=str(e),
        )
        return
    member = available[0]["id"] != "own"
    api(
        "sendMessage",
        chat_id=chat,
        text="🌿 Откройте своё расписание, чтобы посмотреть курсы и отметить приём."
        if member
        else "🌿 Артлайф · Семейная аптечка\n\nДобавьте себя или близкого и задайте время приёма. В карточке близкого можно подключить напоминания для него.",
        **launch_button("Открыть расписание", url),
    )


def update(item):
    msg = item.get("message", {})
    if msg.get("chat", {}).get("type") == "private":
        private_message(msg)
    cb = item.get("callback_query")
    if cb:
        owner = cb["from"]["id"]
        if cb.get("message", {}).get("chat", {}).get("id") != owner:
            api("answerCallbackQuery", callback_query_id=cb["id"])
            return
        try:
            op, value = cb.get("data", "").split(":")
            did = int(value)
            core.require(
                op in ("taken", "snooze", "skipped", "undo"), "Неизвестное действие"
            )
            with core.transaction() as db:
                access = db.execute(
                    """SELECT d.owner,c.person FROM doses d JOIN courses c ON c.id=d.course
                    LEFT JOIN members m ON m.person=c.person WHERE d.id=? AND (d.owner=? OR m.chat=?)""",
                    (did, owner, owner),
                ).fetchone()
                core.require(access, "Приём недоступен")
                core.action(
                    db,
                    access["owner"],
                    did,
                    op,
                    core.timestamp(),
                    person=access["person"],
                )
            message = "Сохранено"
        except ValueError as e:
            message = str(e) if len(str(e)) < 80 else "Откройте расписание"
        api("answerCallbackQuery", callback_query_id=cb["id"], text=message)


def dispatch():
    now = core.timestamp()
    with core.transaction() as db:
        for h in db.execute("""SELECT * FROM households WHERE reachable=1 OR EXISTS
               (SELECT 1 FROM members WHERE members.owner=households.owner AND members.reachable=1)"""):
            tz = core.zone(h["tz"])
            day = datetime.fromtimestamp(now, tz).date()
            core.materialize(db, h["owner"], day, tz)
            core.materialize(db, h["owner"], day - timedelta(days=1), tz)
        db.execute("UPDATE deliveries SET notify=NULL WHERE notify<?", (now - 86400,))
        db.execute("UPDATE doses SET notify=NULL WHERE notify<?", (now - 86400,))
        jobs = list(
            db.execute(
                """SELECT q.dose,q.chat,q.notify,d.owner FROM deliveries q
            JOIN doses d ON d.id=q.dose JOIN courses c ON c.id=d.course JOIN households h ON h.owner=d.owner
            LEFT JOIN members m ON m.person=c.person AND m.chat=q.chat WHERE q.notify<=? AND q.lease<=?
            AND d.status='pending' AND c.stopped IS NULL AND
            ((q.chat=d.owner AND h.reachable=1) OR m.reachable=1)
            ORDER BY q.notify,d.id,q.chat LIMIT 32""",
                (now, now),
            )
        )
        for job in jobs:
            db.execute(
                "UPDATE deliveries SET lease=? WHERE dose=? AND chat=?",
                (now + 180, job["dose"], job["chat"]),
            )
        refresh = list(
            db.execute(
                "SELECT key,value FROM bot_state WHERE key LIKE 'refresh:%' LIMIT 25"
            )
        )
    for job in jobs:
        did, chat, slot = job["dose"], job["chat"], job["notify"]
        with core.transaction() as db:
            row = get_dose(db, did, job["owner"])
            q = db.execute(
                "SELECT message FROM deliveries WHERE dose=? AND chat=? AND notify=?",
                (did, chat, slot),
            ).fetchone()
        if not q or not row or row["status"] != "pending":
            continue
        try:
            sent = api(
                "sendMessage", chat_id=chat, **dose_card(row, chat, core.timestamp())
            )
        except (TelegramError, OSError) as e:
            with core.transaction() as db:
                if isinstance(e, TelegramError) and e.code == 403:
                    db.execute(
                        "UPDATE households SET reachable=0 WHERE owner=?", (chat,)
                    )
                    db.execute("UPDATE members SET reachable=0 WHERE chat=?", (chat,))
                db.execute(
                    "UPDATE deliveries SET lease=? WHERE dose=? AND chat=? AND notify=?",
                    (now + max(getattr(e, "wait", 0), 45), did, chat, slot),
                )
            continue
        mid = sent["message_id"]
        with core.transaction() as db:
            saved = db.execute(
                """UPDATE deliveries SET message=?,notify=CASE WHEN notify=? THEN NULL ELSE notify END,
               lease=0 WHERE dose=? AND chat=?""",
                (mid, slot, did, chat),
            ).rowcount
            if saved:
                db.execute(
                    """UPDATE doses SET message=CASE WHEN owner=? THEN ? ELSE message END,
                   notify=CASE WHEN notify=? THEN NULL ELSE notify END WHERE id=?""",
                    (chat, mid, slot, did),
                )
                current = db.execute(
                    "SELECT status,notify FROM doses WHERE id=?", (did,)
                ).fetchone()
                if current["status"] != "pending" or current["notify"]:
                    db.execute(
                        "INSERT OR REPLACE INTO bot_state VALUES(?,?)",
                        (f"refresh:{did}", f"{row['owner']}/{time.time_ns()}"),
                    )
        if not saved:
            # The recipient was disconnected (or the dose removed) during Telegram's request.
            try:
                api("deleteMessage", chat_id=chat, message_id=mid)
            except TelegramError:
                pass
        if q["message"]:
            try:
                api(
                    "editMessageReplyMarkup",
                    chat_id=chat,
                    message_id=q["message"],
                    reply_markup={"inline_keyboard": []},
                )
            except TelegramError:
                pass
    for entry in refresh:
        edit_card(int(entry["value"].split("/")[0]), int(entry["key"].split(":")[1]))
        with core.transaction() as db:
            db.execute(
                "DELETE FROM bot_state WHERE key=? AND value=?",
                (entry["key"], entry["value"]),
            )


def scheduler():
    previous = ""
    while True:
        try:
            url = public_url()
            if url and url != previous:
                api(
                    "setChatMenuButton",
                    menu_button={
                        "type": "web_app",
                        "text": "Расписание",
                        "web_app": {"url": url},
                    },
                )
                previous = url
        except (OSError, TelegramError, ValueError) as e:
            LOG.warning("Menu update will retry (%s)", type(e).__name__)
        try:
            dispatch()
        except (OSError, TelegramError, sqlite3.Error, ValueError) as e:
            LOG.warning("Delivery will retry (%s)", type(e).__name__)
        time.sleep(5)


def main():
    core.initialize()
    logging.basicConfig(level=logging.INFO)
    threading.Thread(target=scheduler, daemon=True).start()
    with core.transaction() as db:
        saved = db.execute("SELECT value FROM bot_state WHERE key='offset'").fetchone()
    offset = int(saved[0]) if saved else 0
    while True:
        try:
            for item in api(
                "getUpdates",
                timeout=25,
                offset=offset,
                allowed_updates=["message", "callback_query"],
            ):
                try:
                    update(item)
                except TelegramError as e:
                    if e.code not in (400, 403):
                        raise
                offset = item["update_id"] + 1
                with core.transaction() as db:
                    db.execute(
                        "INSERT OR REPLACE INTO bot_state VALUES('offset',?)",
                        (str(offset),),
                    )
        except (OSError, TelegramError, sqlite3.Error, ValueError) as e:
            LOG.warning("Polling will retry (%s)", type(e).__name__)
            time.sleep(5)


if __name__ == "__main__":
    main()
