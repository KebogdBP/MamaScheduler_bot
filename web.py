import hashlib
import hmac
import json
import mimetypes
import os
import re
from pathlib import Path
from urllib.parse import parse_qs, parse_qsl
from wsgiref.simple_server import make_server

import core
import planner
import reminder_ai

STATIC = Path(__file__).resolve().parent / "static"


def authenticate(raw, token, now):
    pairs = parse_qsl(raw, keep_blank_values=True, max_num_fields=30)
    fields = dict(pairs)
    if not token or not raw or len(pairs) != len(fields):
        raise PermissionError()
    signature = fields.pop("hash", "")
    secret = hmac.digest(b"WebAppData", token.encode(), "sha256")
    message = "\n".join(f"{k}={v}" for k, v in sorted(fields.items()))
    if not hmac.compare_digest(
        hmac.new(secret, message.encode(), hashlib.sha256).hexdigest(), signature
    ):
        raise PermissionError()
    try:
        if not -60 <= now - int(fields["auth_date"]) <= 86400:
            raise PermissionError()
        user = json.loads(fields["user"])["id"]
        if type(user) is not int or user <= 0:
            raise PermissionError()
        return user
    except (ValueError, TypeError, KeyError):
        raise PermissionError() from None


def app(env, respond):
    path = env["PATH_INFO"]

    def reply(status, data, mime="application/json; charset=utf-8", headers=None):
        if not isinstance(data, bytes):
            data = json.dumps(data, ensure_ascii=False).encode()
        respond(
            status,
            [
                ("Content-Type", mime),
                ("Content-Length", str(len(data))),
                ("X-Content-Type-Options", "nosniff"),
                ("Referrer-Policy", "no-referrer"),
                (
                    "Cache-Control",
                    "no-store"
                    if path.startswith("/api/") or path in ("/", "/config.js")
                    else "no-cache",
                ),
                *(headers or []),
            ],
        )
        return [data]

    if path == "/health":
        return reply("200 OK", {"ok": True})
    if path == "/config.js" and env["REQUEST_METHOD"] == "GET":
        username = os.environ.get("BOT_USERNAME", "MamaManage_bot")
        if not re.fullmatch(r"[A-Za-z0-9_]{5,32}", username):
            username = "MamaManage_bot"
        data = f"export const botName = {json.dumps(username)};".encode()
        return reply("200 OK", data, "text/javascript; charset=utf-8")
    if not path.startswith("/api/"):
        target = (STATIC / (path.lstrip("/") or "index.html")).resolve()
        if (
            env["REQUEST_METHOD"] != "GET"
            or STATIC not in target.parents
            or not target.is_file()
        ):
            return reply("404 Not Found", {})
        return reply(
            "200 OK",
            target.read_bytes(),
            mimetypes.guess_type(target)[0] or "application/octet-stream",
        )
    try:
        now = core.timestamp()
        token = os.environ.get("BOT_TOKEN", "")
        actor = authenticate(env.get("HTTP_X_TELEGRAM_INIT_DATA", ""), token, now)
        query = parse_qs(env.get("QUERY_STRING", ""))
        day = query.get("day", [""])[0]
        tz = query.get("tz", ["Europe/Moscow"])[0]
        if env["REQUEST_METHOD"] == "POST" and path in (
            "/api/reminder-parse",
            "/api/reminder-voice",
        ):
            with core.transaction() as db:
                owner, person = core.resolve_space(
                    db, actor, query.get("space", [""])[0], core.spaces(db, actor)
                )
                if person is None:
                    core.ensure_house(db, owner, tz)
                timezone = core.zone(
                    db.execute(
                        "SELECT tz FROM households WHERE owner=?", (owner,)
                    ).fetchone()["tz"]
                )
            size = int(env.get("CONTENT_LENGTH") or 0)
            limit = reminder_ai.MAX_AUDIO if path.endswith("voice") else 6000
            core.require(0 < size <= limit, "Запишите короткую фразу")
            body = env["wsgi.input"].read(size)
            if path.endswith("voice"):
                phrase = reminder_ai.transcribe(body, env.get("CONTENT_TYPE", ""))
            else:
                data = json.loads(body)
                core.require(isinstance(data, dict), "Проверьте текст")
                phrase = core.field(data, "text", 700, True)
            result = reminder_ai.analyze(phrase, timezone, core.timestamp())
            return reply("200 OK", {**result, "text": phrase})
        with core.transaction() as db:
            available = core.spaces(db, actor)
            owner, person = core.resolve_space(
                db, actor, query.get("space", [""])[0], available
            )
            if person is None:
                core.ensure_house(db, owner, tz)

            def state():
                value = core.snapshot(db, owner, day, now, person)
                value.update(planner.snapshot(db, owner, person, actor))
                value.update(
                    space=person or "own",
                    spaces=core.spaces(db, actor),
                    assistant=reminder_ai.enabled(),
                )
                return value

            if env["REQUEST_METHOD"] == "GET" and path == "/api/state":
                return reply("200 OK", state())
            if env["REQUEST_METHOD"] != "POST" or path not in (
                "/api/person",
                "/api/course",
                "/api/delete-person",
                "/api/delete-course",
                "/api/stop",
                "/api/action",
                "/api/disconnect",
                "/api/lesson",
                "/api/delete-lesson",
                "/api/reminder",
                "/api/reminder-action",
            ):
                return reply("404 Not Found", {})
            size = int(env.get("CONTENT_LENGTH") or 0)
            core.require(0 < size <= 30000, "Проверьте размер запроса")
            data = json.loads(env["wsgi.input"].read(size))
            core.require(isinstance(data, dict), "Проверьте данные")
            request_id = data.get("request_id", "")
            core.require(
                isinstance(request_id, str)
                and bool(re.fullmatch(r"[a-zA-Z0-9-]{12,64}", request_id)),
                "Обновите приложение и повторите действие",
            )
            kind = f"{path}:{person}" if person is not None else path
            if person is not None:
                if path in ("/api/delete-person", "/api/delete-course"):
                    raise ValueError("Удаление доступно владельцу семейного расписания")
                if path in ("/api/lesson", "/api/delete-lesson"):
                    raise ValueError(
                        "Школьное расписание редактирует создатель профиля"
                    )
                target = data.get("person") if path == "/api/course" else data.get("id")
                if (
                    path in ("/api/course", "/api/person", "/api/disconnect")
                    and target != person
                ):
                    raise LookupError("Доступен только ваш профиль")
            previous = db.execute(
                "SELECT kind,result FROM requests WHERE owner=? AND request_id=?",
                (actor, request_id),
            ).fetchone()
            if previous:
                core.require(previous["kind"] == kind, "Повторите действие")
                result = previous["result"]
            elif path == "/api/person":
                result = core.add_person(db, owner, data)
            elif path == "/api/course":
                result = core.save_course(db, owner, data, now)
            elif path == "/api/delete-person":
                result = core.delete_person(db, owner, data.get("id"))
            elif path == "/api/delete-course":
                result = core.delete_course(db, owner, data.get("id"))
            elif path == "/api/stop":
                result = core.stop_course(db, owner, data.get("id"), now, person)
            elif path == "/api/lesson":
                result = planner.save_lesson(db, owner, data)
            elif path == "/api/delete-lesson":
                result = planner.delete_lesson(db, owner, data.get("id"))
            elif path == "/api/reminder":
                timezone = core.zone(
                    db.execute(
                        "SELECT tz FROM households WHERE owner=?", (owner,)
                    ).fetchone()["tz"]
                )
                result = planner.save_reminder(db, actor, data, timezone, now)
            elif path == "/api/reminder-action":
                result = planner.reminder_action(
                    db, actor, data.get("id"), data.get("version"), data.get("op"), now
                )
            elif path == "/api/disconnect":
                result = core.disconnect(db, owner, data.get("id"))
            else:
                result = core.action(
                    db, owner, data.get("id"), data.get("op"), now, data, person
                )
            if not previous:
                db.execute(
                    "INSERT INTO requests VALUES(?,?,?,?)",
                    (actor, request_id, kind, result),
                )
            if person and path == "/api/disconnect":
                return reply("200 OK", {"disconnected": True})
            value = state()
            value["result"] = result
        return reply("200 OK", value)
    except reminder_ai.ServiceError as error:
        return reply("503 Service Unavailable", {"error": str(error)})
    except LookupError:
        return reply("403 Forbidden", {"error": "Доступ к этому профилю закрыт."})
    except PermissionError:
        return reply(
            "401 Unauthorized",
            {"error": "Откройте приложение заново из личного чата с ботом."},
        )
    except (ValueError, TypeError, OverflowError):
        import sys

        message = str(sys.exc_info()[1])
        return reply(
            "400 Bad Request",
            {
                "error": message
                if message and any("А" <= c <= "я" for c in message)
                else "Проверьте введённые данные"
            },
        )


if __name__ == "__main__":
    core.initialize()
    make_server("127.0.0.1", int(os.getenv("PORT", "8765")), app).serve_forever()
