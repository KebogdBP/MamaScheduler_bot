import hashlib
import hmac
import io
import json
import os
import tempfile
import unittest
import uuid
from datetime import datetime
from unittest.mock import patch
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

import bot
import core
import web

TZ = ZoneInfo("Europe/Moscow")
START = int(datetime(2026, 12, 3, 6, 0, tzinfo=TZ).timestamp())


class FamilyTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db_patch = patch.object(core, "DB", self.tmp.name + "/test.sqlite3")
        self.db_patch.start()
        self.addCleanup(self.db_patch.stop)
        core.initialize()
        self.day = "2026-12-03"
        with core.transaction() as db:
            core.ensure_house(db, 11, TZ.key)
            core.ensure_house(db, 22, TZ.key)
            self.person = core.add_person(db, 11, {"name": "Маша"})
            self.brother = core.add_person(db, 11, {"name": "Миша"})

    def course(self, db, person, **changes):
        fields = {
            "name": "Пример",
            "person": person,
            "times": ["07:00", "12:30"],
            "days": list(range(7)),
            "start": self.day,
            "end": "2026-12-12",
        }
        return core.save_course(db, 11, {**fields, **changes}, START)

    def test_reminders_and_independent_late_records(self):
        with core.transaction() as db:
            self.course(db, self.person)
            self.course(db, self.brother)
        sends = []

        def telegram(method, **args):
            if method == "sendMessage":
                sends.append(args)
                return {"message_id": len(sends)}
            return True

        with (
            patch.object(bot, "api", side_effect=telegram),
            patch.object(core, "timestamp", return_value=START + 3600),
        ):
            bot.dispatch()
            bot.dispatch()
        self.assertEqual(len(sends), 2)
        self.assertIn("Маша", sends[0]["text"])
        self.assertIn("Миша", sends[1]["text"])
        cb = sends[0]["reply_markup"]["inline_keyboard"][0][0]["callback_data"]
        did = int(cb.split(":")[1])
        with (
            patch.object(bot, "api", side_effect=telegram),
            patch.object(core, "timestamp", return_value=START + 7500),
        ):
            bot.update(
                {
                    "callback_query": {
                        "message": {"chat": {"id": 11}},
                        "id": "q",
                        "from": {"id": 11},
                        "data": cb,
                    }
                }
            )
            bot.dispatch()
        with core.transaction() as db:
            doses = core.snapshot(db, 11, self.day, START + 7500)["doses"]
            self.assertEqual(doses[0]["marked"], START + 7500)
            self.assertEqual(doses[0]["due"], START + 3600)
            self.assertEqual(doses[1]["status"], "pending")
            core.action(db, 11, did, "actual", START + 7500, {"actual": START + 7000})
            core.action(db, 11, did, "taken", START + 7600)
            self.assertEqual(bot.get_dose(db, did, 11)["actual"], START + 7000)
            with self.assertRaises(ValueError):
                core.action(db, 22, did, "taken", START + 7500)
            core.action(db, 11, did, "undo", START + 7600)
            core.action(db, 11, did, "snooze", START + 7600, {"minutes": 10})
        with (
            patch.object(bot, "api", side_effect=telegram),
            patch.object(core, "timestamp", return_value=START + 8201),
        ):
            bot.dispatch()
        self.assertEqual(len(sends), 3)
        with core.transaction() as db:
            core.action(db, 11, did, "skipped", START + 8201)
            self.assertEqual(bot.get_dose(db, did, 11)["status"], "skipped")

    def test_course_boundaries_and_preserving_history(self):
        with core.transaction() as db:
            cid = self.course(db, self.person)
            self.assertEqual(
                len(core.snapshot(db, 11, "2026-12-12", START)["doses"]), 2
            )
            self.assertFalse(core.snapshot(db, 11, "2026-12-13", START)["doses"])
            today = core.snapshot(db, 11, self.day, START)["doses"]
            core.action(db, 11, today[0]["id"], "taken", START + 7200)
            core.save_course(
                db,
                11,
                {
                    "id": cid,
                    "person": self.person,
                    "name": "Новое название",
                    "times": ["18:40"],
                    "days": list(range(7)),
                    "start": self.day,
                    "end": "2026-12-05",
                },
                START + 7200,
            )
            updated = core.snapshot(db, 11, self.day, START + 7200)["doses"]
            self.assertEqual(
                [(d["name"], d["clock"]) for d in updated],
                [("Пример", "07:00"), ("Новое название", "18:40")],
            )
            core.stop_course(db, 11, cid, START + 7200)
            self.assertEqual(
                len(core.snapshot(db, 11, self.day, START + 7200)["doses"]), 1
            )
            self.assertFalse(core.snapshot(db, 11, "2026-12-04", START + 7200)["doses"])

    def connect(self, db, chat=33, now=START):
        picker, _ = core.start_picker(db, 11, self.person, now)
        token = core.address_invitation(db, 11, picker, chat, now)
        core.accept_invitation(db, chat, token, now)
        return token

    def request(self, actor, path="state", body=None, space=""):
        token = "local-family-fixture"
        now = START + 3600
        fields = {"auth_date": str(now), "user": json.dumps({"id": actor})}
        key = hmac.digest(b"WebAppData", token.encode(), "sha256")
        signed = "\n".join(k + "=" + v for k, v in sorted(fields.items()))
        fields["hash"] = hmac.new(key, signed.encode(), hashlib.sha256).hexdigest()
        content = json.dumps({"request_id": str(uuid.uuid4()), **(body or {})}).encode()
        env = {
            "PATH_INFO": "/api/" + path,
            "HTTP_X_TELEGRAM_INIT_DATA": urlencode(fields),
            "REQUEST_METHOD": "GET" if body is None else "POST",
            "QUERY_STRING": urlencode({"space": space}),
            "CONTENT_LENGTH": str(len(content)),
            "wsgi.input": io.BytesIO(content),
        }
        status = []
        with (
            patch.dict(os.environ, BOT_TOKEN=token),
            patch.object(core, "timestamp", return_value=now),
        ):
            result = json.loads(b"".join(web.app(env, lambda s, h: status.append(s))))
        return int(status[0].split()[0]), result

    def test_delete_stopped_course_preserves_other_courses_and_retires_dose_ids(self):
        with core.transaction() as db:
            kept = self.course(db, self.brother)
            removed = self.course(db, self.person)
            doses = core.snapshot(db, 11, self.day, START)["doses"]
            removed_doses = [dose["id"] for dose in doses if dose["course"] == removed]
            did = removed_doses[0]
            db.execute("UPDATE deliveries SET message=99 WHERE dose=?", (did,))
            core.action(db, 11, did, "taken", START + 3600)
            core.stop_course(db, 11, removed, START + 3600)
            self.connect(db)
        self.assertEqual(self.request(22, "delete-course", {"id": removed})[0], 400)
        self.assertEqual(self.request(33, "delete-course", {"id": removed})[0], 400)
        body = {"id": removed, "request_id": str(uuid.uuid4())}
        for _ in range(2):
            code, state = self.request(11, "delete-course", body)
            self.assertEqual(code, 200)
            self.assertEqual([course["id"] for course in state["courses"]], [kept])
            self.assertEqual({dose["course"] for dose in state["doses"]}, {kept})
        with core.transaction() as db:
            self.assertIsNone(
                db.execute("SELECT 1 FROM deliveries WHERE dose=?", (did,)).fetchone()
            )
            self.assertIsNone(
                db.execute(
                    "SELECT 1 FROM bot_state WHERE key=?", (f"refresh:{did}",)
                ).fetchone()
            )
            new = self.course(db, self.person, name="Новый курс")
            self.assertGreater(new, removed)
            doses = core.snapshot(db, 11, self.day, START)["doses"]
            self.assertGreater(
                min(dose["id"] for dose in doses if dose["course"] == new),
                max(removed_doses),
            )
            with self.assertRaisesRegex(ValueError, "Приём не найден"):
                core.action(db, 11, did, "taken", START + 3600)

    def test_delete_profile_removes_lessons_courses_and_invitation(self):
        with core.transaction() as db:
            kept = self.course(db, self.person)
            self.course(db, self.brother)
            picker, _ = core.start_picker(db, 11, self.brother, START)
            invite = core.address_invitation(db, 11, picker, 33, START)
            core.accept_invitation(db, 33, invite, START)
        lesson = {"title": "Урок", "school": "regular", "weekday": 3, "starts": "08:00"}
        self.assertEqual(
            self.request(11, "lesson", {**lesson, "person": self.person})[0], 200
        )
        self.assertEqual(
            self.request(11, "lesson", {**lesson, "person": self.brother})[0], 200
        )
        self.assertEqual(
            self.request(33, "delete-person", {"id": self.brother})[0], 400
        )
        code, state = self.request(11, "delete-person", {"id": self.brother})
        self.assertEqual(code, 200)
        self.assertEqual([person["id"] for person in state["people"]], [self.person])
        self.assertEqual([course["id"] for course in state["courses"]], [kept])
        self.assertEqual([row["person"] for row in state["lessons"]], [self.person])
        self.assertEqual(self.request(33, space=self.brother)[0], 403)
        with core.transaction() as db:
            self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])
            with self.assertRaises(ValueError):
                core.accept_invitation(db, 33, invite, START)
            self.assertGreater(
                core.add_person(db, 11, {"name": "Новый профиль"}), self.brother
            )

    def test_private_invitation_and_scoped_editing(self):
        with core.transaction() as db:
            cid = self.course(db, self.person)
            other = self.course(db, self.brother, name="Курс брата")
            core.ensure_house(db, 33, TZ.key)
            core.add_person(db, 33, {"name": "Отдельная семья"})
            picker, _ = core.start_picker(db, 11, self.person, START)
            with self.assertRaises(ValueError):
                core.address_invitation(db, 22, picker, 33, START)
            token = core.address_invitation(db, 11, picker, 33, START)
            with self.assertRaises(ValueError):
                core.accept_invitation(db, 44, token, START)
            with self.assertRaises(ValueError):
                core.accept_invitation(db, 33, token, START + 48 * 3600 + 1)
            core.accept_invitation(db, 33, token, START)
            core.accept_invitation(db, 33, token, START)
        code, state = self.request(33)
        self.assertEqual(code, 200)
        self.assertEqual([p["id"] for p in state["people"]], [self.person])
        self.assertEqual([c["id"] for c in state["courses"]], [cid])
        self.assertEqual({d["course"] for d in state["doses"]}, {cid})
        self.assertEqual([s["id"] for s in state["spaces"]], [self.person, "own"])
        self.assertEqual(
            self.request(33, space="own")[1]["people"][0]["name"], "Отдельная семья"
        )
        self.assertEqual(self.request(33, space=self.brother)[0], 403)
        self.assertEqual(self.request(44, space=self.person)[0], 403)
        self.assertEqual(
            self.request(
                33, "person", {"id": self.person, "name": "Сара", "icon": "star"}
            )[0],
            200,
        )
        fields = {
            "id": cid,
            "person": self.person,
            "name": "Курс Сары",
            "times": ["12:30"],
            "start": self.day,
            "days": list(range(7)),
        }
        self.assertEqual(self.request(33, "course", fields)[0], 200)
        moms = self.request(11)[1]
        self.assertEqual(moms["people"][0]["name"], "Сара")
        self.assertEqual(moms["courses"][0]["name"], "Курс Сары")
        brother_dose = next(
            d["id"] for d in moms["doses"] if d["person"] == self.brother
        )
        forbidden = [
            ("person", {"name": "Чужой"}),
            ("person", {"id": self.brother, "name": "Чужой"}),
            ("course", {**fields, "person": self.brother}),
            ("course", {**fields, "id": other}),
            ("stop", {"id": other}),
            ("action", {"id": brother_dose, "op": "taken"}),
            ("disconnect", {"id": self.brother}),
        ]
        for path, body in forbidden:
            with self.subTest(path=path, body=body):
                self.assertIn(self.request(33, path, body)[0], (400, 403))
        self.assertEqual(self.request(11, "disconnect", {"id": self.person})[0], 200)
        self.assertEqual(self.request(33, space=self.person)[0], 403)
        self.assertEqual(
            self.request(
                33, "person", {"id": self.person, "name": "Изменено"}, space=self.person
            )[0],
            403,
        )
        with core.transaction() as db, self.assertRaises(ValueError):
            core.accept_invitation(db, 33, token, START)

    def test_school_and_reminder_visibility(self):
        def lesson(person):
            return {
                "person": person,
                "title": "Фортепиано",
                "school": "music",
                "weekday": 3,
                "starts": "15:30",
                "ends": "16:15",
            }

        with core.transaction() as db:
            self.connect(db)
        self.assertEqual(self.request(11, "lesson", lesson(self.person))[0], 200)
        other = self.request(11, "lesson", lesson(self.brother))[1]["result"]
        self.assertEqual(self.request(22, "delete-lesson", {"id": other})[0], 400)
        member = self.request(33)[1]
        self.assertEqual([row["person"] for row in member["lessons"]], [self.person])
        self.assertEqual(self.request(33, "lesson", lesson(self.person))[0], 400)
        reminder = {"title": "Заказ", "date": self.day, "time": "17:00"}
        personal = self.request(33, "reminder", reminder)[1]["reminders"]
        self.assertEqual(len(personal), 1)
        self.assertEqual(self.request(33, space="own")[1]["reminders"], personal)
        self.assertEqual(self.request(11)[1]["reminders"], [])
        self.assertEqual(
            self.request(
                11,
                "reminder-action",
                {"id": personal[0]["id"], "version": 1, "op": "done"},
            )[0],
            400,
        )

    def test_reminder_draft_sends_only_after_confirm_and_can_snooze(self):
        sent = []

        def telegram(method, **args):
            if method == "sendMessage":
                sent.append(args)
            return {"message_id": len(sent)}

        def click(data):
            bot.update(
                {
                    "callback_query": {
                        "from": {"id": 11},
                        "message": {"chat": {"id": 11}, "message_id": len(sent)},
                        "data": data,
                        "id": "test",
                    }
                }
            )

        draft = {"title": "Забрать заказ", "date": self.day, "time": "07:00"}
        with (
            patch.object(bot, "api", side_effect=telegram),
            patch.object(core, "timestamp", return_value=START) as clock,
            patch.object(bot.reminder_ai, "analyze", return_value=draft),
        ):
            bot.private_message(
                {
                    "chat": {"id": 11},
                    "message_id": 41,
                    "text": "Напомни забрать заказ в 07:00",
                }
            )
            save = sent[0]["reply_markup"]["inline_keyboard"][0][0]["callback_data"]
            self.assertEqual(self.request(11)[1]["reminders"], [])
            bot.dispatch_reminders()
            self.assertEqual(len(sent), 1)
            click(save)
            clock.return_value += 3600
            bot.dispatch_reminders()
            bot.dispatch_reminders()
            self.assertEqual(len(sent), 2)
            self.assertEqual(sent[1]["chat_id"], 11)
            keys = sent[1]["reply_markup"]["inline_keyboard"][0]
            click(keys[1]["callback_data"])
            click(keys[0]["callback_data"])
            clock.return_value += 600
            bot.dispatch_reminders()
            self.assertEqual(len(sent), 3)
            click(sent[2]["reply_markup"]["inline_keyboard"][0][0]["callback_data"])
            self.assertEqual(self.request(11)[1]["reminders"][0]["state"], "done")

    def test_chat_invite_delivery_and_shared_marks(self):
        calls = []

        def telegram(method, **data):
            calls.append((method, data))
            return {"message_id": len(calls)} if method == "sendMessage" else True

        def private(who, **payload):
            bot.update({"message": {"chat": {"type": "private", "id": who}, **payload}})
            return calls[-1][1]

        with (
            patch.object(bot, "api", side_effect=telegram),
            patch.object(core, "timestamp", return_value=START),
            patch.dict(os.environ, PUBLIC_URL="https://example.test"),
        ):
            pick = private(11, text="/start pick_" + str(self.person))["reply_markup"][
                "keyboard"
            ][0][0]["request_users"]["request_id"]
            invite = private(
                11, users_shared={"request_id": pick, "users": [{"user_id": 33}]}
            )
            payload = invite["text"].split("?start=")[1]
            self.assertIn(
                "share/url", invite["reply_markup"]["inline_keyboard"][0][0]["url"]
            )
            self.assertNotIn("reply_markup", private(44, text="/start " + payload))
            joined = private(33, text="/start " + payload)
            self.assertIn(
                "space=" + str(self.person),
                joined["reply_markup"]["inline_keyboard"][0][0]["web_app"]["url"],
            )
        with core.transaction() as db:
            self.course(db, self.person)
            self.course(db, self.brother)
        calls.clear()
        with (
            patch.object(bot, "api", side_effect=telegram),
            patch.object(core, "timestamp", return_value=START + 3600),
        ):
            bot.dispatch()
            bot.dispatch()
            sends = [d for m, d in calls if m == "sendMessage"]
            self.assertCountEqual([s["chat_id"] for s in sends], [11, 11, 33])
            daughter = next(s for s in sends if s["chat_id"] == 33)
            take = daughter["reply_markup"]["inline_keyboard"][0][0]["callback_data"]
            sibling = next(
                s["reply_markup"]["inline_keyboard"][0][0]["callback_data"]
                for s in sends
                if "Миша" in s["text"]
            )

            def click(who, cmd):
                bot.update(
                    {
                        "callback_query": {
                            "id": "q",
                            "from": {"id": who},
                            "message": {"chat": {"id": who}},
                            "data": cmd,
                        }
                    }
                )

            click(33, sibling)
            self.assertIn("недоступен", calls[-1][1]["text"])
            click(33, take)
            click(11, take)
            bot.dispatch()
            edits = [
                d
                for m, d in calls
                if m == "editMessageText" and "Приём отмечен" in d["text"]
            ]
            self.assertCountEqual([e["chat_id"] for e in edits], [11, 33])
            self.assertEqual(self.request(33)[1]["doses"][0]["status"], "taken")
            self.request(11, "disconnect", {"id": self.person})
            click(33, take.replace("taken", "undo"))
            self.assertIn("недоступен", calls[-1][1]["text"])

    def test_existing_doses_and_independent_retries(self):
        with core.transaction() as db:
            self.course(db, self.person)
            existing = core.snapshot(db, 11, self.day, START)["doses"]
            core.snapshot(db, 11, "2026-12-04", START)
            did = existing[0]["id"]
            # Simulate legacy state: an already-delivered owner reminder and queued future ones.
            db.execute("DELETE FROM deliveries")
            db.execute("UPDATE doses SET message=9,notify=NULL WHERE id=?", (did,))
            db.execute("DELETE FROM bot_state WHERE key='delivery_migration_v1'")
        core.initialize()
        with core.transaction() as db:
            self.connect(db, now=START + 3660)
        sent = []

        def flaky(method, **data):
            if method == "sendMessage":
                sent.append(data["chat_id"])
                if data["chat_id"] == 11:
                    raise bot.TelegramError(403)
                return {"message_id": 100 + len(sent)}
            return True

        with patch.object(bot, "api", side_effect=flaky):
            for timestamp in [
                START + 3660,
                START + 23400,
                START + 23500,
                START + 86400 + 3600,
            ]:
                with patch.object(core, "timestamp", return_value=timestamp):
                    bot.dispatch()
        self.assertEqual(sent, [33, 11, 33, 33])
        with core.transaction() as db:
            self.assertEqual(
                db.execute(
                    "SELECT message FROM deliveries WHERE chat=11 AND dose=?", (did,)
                ).fetchone()[0],
                9,
            )

    def test_api_retries_and_session(self):
        token = "for-local-tests"
        fields = {"auth_date": str(START), "user": json.dumps({"id": 11})}
        key = hmac.digest(b"WebAppData", token.encode(), "sha256")
        signed = "\n".join(k + "=" + v for k, v in sorted(fields.items()))
        init = urlencode(
            {
                **fields,
                "hash": hmac.new(key, signed.encode(), hashlib.sha256).hexdigest(),
            }
        )
        with self.assertRaises(PermissionError):
            web.authenticate(init, token, START + 86401)
        with self.assertRaises(PermissionError):
            web.authenticate("", token, START)
        body = json.dumps(
            {"name": "Бабушка", "request_id": "a-stable-payload-id"}
        ).encode()
        with (
            patch.dict(os.environ, BOT_TOKEN=token),
            patch.object(core, "timestamp", return_value=START),
        ):
            for _ in range(2):
                env = {
                    "PATH_INFO": "/api/person",
                    "HTTP_X_TELEGRAM_INIT_DATA": init,
                    "REQUEST_METHOD": "POST",
                    "CONTENT_LENGTH": str(len(body)),
                    "wsgi.input": io.BytesIO(body),
                }
                status = []
                result = json.loads(
                    b"".join(web.app(env, lambda s, h, status=status: status.append(s)))
                )
                self.assertEqual(status, ["200 OK"])
                self.assertEqual(len(result["people"]), 3)
                self.assertEqual(result["today"], self.day)


if __name__ == "__main__":
    unittest.main()
