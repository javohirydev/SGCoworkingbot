from dataclasses import replace
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient

from app import db
from app.api import create_app
from app.auth import sign_init_data
from app.config import settings
from app.seed import seed

TOKEN = "123456:TEST"
ADMIN = 999


class Recorder:
    def __init__(self):
        self.user, self.admin = [], []

    async def to_user(self, uid, text):
        self.user.append((uid, text))

    async def to_admins(self, text):
        self.admin.append(text)


@pytest.fixture
def env(tmp_path):
    cfg = replace(settings, bot_token=TOKEN, admin_ids=frozenset({ADMIN}), dev_mode=False,
                  db_path=str(tmp_path / "t.db"))
    conn = db.connect(cfg.db_path)
    seed(conn)
    rec = Recorder()
    client = TestClient(create_app(conn, cfg, rec))
    return client, conn, rec


def auth(uid):
    return {"Authorization": "tma " + sign_init_data({"id": uid, "first_name": f"U{uid}"}, TOKEN)}


def tomorrow():
    return (datetime.now(ZoneInfo("Asia/Tashkent")).date() + timedelta(days=1)).isoformat()


def seat_id(client, code="C1"):
    spaces = client.get("/api/branches/1").json()["spaces"]
    return next(s["id"] for s in spaces if s["code"] == code)


def test_seed_layout(env):
    client, *_ = env
    b = client.get("/api/branches/1").json()
    codes = {s["code"] for s in b["spaces"]}
    assert {"C1", "C12", "S10", "W5", "B4", "I3", "ROOM-TRAIN", "ROOM-MEET", "ROOM-START"} <= codes
    assert len(b["spaces"]) == 12 + 10 + 5 + 4 + 3 + 3
    assert (b["open_hour"], b["close_hour"]) == (9, 22)


def test_auth_required_and_bad_signature(env):
    client, *_ = env
    assert client.get("/api/me").status_code == 401
    bad = sign_init_data({"id": 1}, "other:token")
    assert client.get("/api/me", headers={"Authorization": "tma " + bad}).status_code == 401
    assert client.get("/api/me", headers=auth(5)).json()["is_admin"] is False


def test_booking_and_conflict(env):
    client, conn, rec = env
    sid, day = seat_id(client), tomorrow()
    r = client.post("/api/bookings", json={"space_id": sid, "date": day, "start_hour": 10, "end_hour": 12}, headers=auth(1))
    assert r.status_code == 201, r.text
    # to'qnashuv
    r = client.post("/api/bookings", json={"space_id": sid, "date": day, "start_hour": 11, "end_hour": 13}, headers=auth(2))
    assert r.status_code == 409
    # chegaradosh vaqt mumkin
    r = client.post("/api/bookings", json={"space_id": sid, "date": day, "start_hour": 12, "end_hour": 13}, headers=auth(2))
    assert r.status_code == 201
    busy = client.get(f"/api/branches/1/availability?date={day}").json()["busy"]
    assert busy[str(sid)] == [[10, 12], [12, 13]]
    assert len(client.get("/api/me/bookings", headers=auth(1)).json()) == 1


def test_validation(env):
    client, *_ = env
    sid, day = seat_id(client), tomorrow()
    bad = [
        {"start_hour": 8, "end_hour": 10},     # ochilishdan oldin
        {"start_hour": 21, "end_hour": 23},    # yopilgandan keyin
        {"start_hour": 12, "end_hour": 12},    # bo'sh oraliq
    ]
    for b in bad:
        r = client.post("/api/bookings", json={"space_id": sid, "date": day, **b}, headers=auth(1))
        assert r.status_code == 400, b
    r = client.post("/api/bookings", json={"space_id": sid, "date": "2000-01-01", "start_hour": 10, "end_hour": 11}, headers=auth(1))
    assert r.status_code == 400


def test_cancel_rules(env):
    client, conn, rec = env
    sid, day = seat_id(client), tomorrow()
    bk = client.post("/api/bookings", json={"space_id": sid, "date": day, "start_hour": 10, "end_hour": 11}, headers=auth(1)).json()
    assert client.post(f"/api/bookings/{bk['id']}/cancel", headers=auth(2)).status_code == 404
    assert client.post(f"/api/bookings/{bk['id']}/cancel", headers=auth(1)).status_code == 200
    assert client.post(f"/api/bookings/{bk['id']}/cancel", headers=auth(1)).status_code == 400
    # bekor qilingandan keyin joy yana bo'sh
    r = client.post("/api/bookings", json={"space_id": sid, "date": day, "start_hour": 10, "end_hour": 11}, headers=auth(2))
    assert r.status_code == 201


def test_admin_edit_spaces(env):
    client, *_ = env
    assert client.get("/api/admin/branches", headers=auth(1)).status_code == 403
    sid = seat_id(client)
    r = client.patch(f"/api/admin/spaces/{sid}", json={"name": "VIP o'rin", "shape": {"cx": 50, "cy": 60}}, headers=auth(ADMIN))
    assert r.status_code == 200 and r.json()["name"] == "VIP o'rin" and r.json()["shape"]["cx"] == 50
    # kod takrorlanmasin
    r = client.patch(f"/api/admin/spaces/{sid}", json={"code": "C2"}, headers=auth(ADMIN))
    assert r.status_code == 409
    # yangi xona
    r = client.post("/api/admin/branches/1/spaces", headers=auth(ADMIN), json={
        "code": "ROOM-X", "name": "Yangi", "kind": "room", "zone": "Xonalar", "capacity": 6,
        "shape": {"x": 10, "y": 10, "w": 100, "h": 80}})
    assert r.status_code == 201
    new_id = r.json()["id"]
    # faolsizlantirilgan joy foydalanuvchiga ko'rinmaydi
    client.patch(f"/api/admin/spaces/{new_id}", json={"is_active": False}, headers=auth(ADMIN))
    assert new_id not in [s["id"] for s in client.get("/api/branches/1").json()["spaces"]]
    # kelgusi broni bor joyni o'chirib bo'lmaydi
    client.post("/api/bookings", json={"space_id": sid, "date": tomorrow(), "start_hour": 10, "end_hour": 11}, headers=auth(1))
    assert client.delete(f"/api/admin/spaces/{sid}", headers=auth(ADMIN)).status_code == 409
    assert client.delete(f"/api/admin/spaces/{new_id}", headers=auth(ADMIN)).status_code == 200


def test_admin_branches(env):
    client, *_ = env
    r = client.post("/api/admin/branches", json={"name": "Chilonzor filiali"}, headers=auth(ADMIN))
    assert r.status_code == 201 and r.json()["slug"] == "chilonzor-filiali"
    bid = r.json()["id"]
    assert len(client.get("/api/branches").json()) == 2
    r = client.patch(f"/api/admin/branches/{bid}", json={"open_hour": 20, "close_hour": 10}, headers=auth(ADMIN))
    assert r.status_code == 400
    client.patch(f"/api/admin/branches/{bid}", json={"is_active": False}, headers=auth(ADMIN))
    assert len(client.get("/api/branches").json()) == 1
    assert client.get(f"/api/admin/bookings?date={tomorrow()}", headers=auth(ADMIN)).status_code == 200


def test_admin_cancel_notifies_user(env):
    client, conn, rec = env
    sid = seat_id(client)
    bk = client.post("/api/bookings", json={"space_id": sid, "date": tomorrow(), "start_hour": 15, "end_hour": 16}, headers=auth(7)).json()
    assert client.post(f"/api/bookings/{bk['id']}/cancel", headers=auth(ADMIN)).status_code == 200
