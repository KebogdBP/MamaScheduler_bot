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
                    if path.startswith("/api/") or path == "/"
                    else "no-cache",
                ),
                *(headers or []),
            ],
        )
        return [data]

    if path == "/health":
        return reply("200 OK", {"ok": True})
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
        with core.transaction() as db:
            available = core.spaces(db, actor)
            owner, person = core.resolve_space(
                db, actor, query.get("space", [""])[0], available
            )
            if person is None:
                core.ensure_house(db, owner, tz)

            def state():
                value = core.snapshot(db, owner, day, now, person)
                value.update(space=person or "own", spaces=core.spaces(db, actor))
                return value

            if env["REQUEST_METHOD"] == "GET" and path == "/api/state":
                return reply("200 OK", state())
            if env["REQUEST_METHOD"] != "POST" or path not in (
                "/api/person",
                "/api/course",
                "/api/stop",
                "/api/action",
                "/api/disconnect",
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
            elif path == "/api/stop":
                result = core.stop_course(db, owner, data.get("id"), now, person)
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
