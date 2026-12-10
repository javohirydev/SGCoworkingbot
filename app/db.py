"""SQLite ma'lumotlar bazasi: filiallar, joylar, bronlar, foydalanuvchilar."""
import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Iterator

from .config import settings

SCHEMA = """
CREATE TABLE IF NOT EXISTS branches (
    id          INTEGER PRIMARY KEY,
    slug        TEXT UNIQUE NOT NULL,
    name        TEXT NOT NULL,
    address     TEXT NOT NULL DEFAULT '',
    open_hour   INTEGER NOT NULL DEFAULT 9,
    close_hour  INTEGER NOT NULL DEFAULT 22,
    layout_json TEXT NOT NULL DEFAULT '{}',   -- devorlar, zonalar, bezaklar (SVG uchun)
    is_active   INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS spaces (
    id             INTEGER PRIMARY KEY,
    branch_id      INTEGER NOT NULL REFERENCES branches(id),
    code           TEXT NOT NULL,              -- masalan C1, ROOM-MEET
    name           TEXT NOT NULL,
    kind           TEXT NOT NULL CHECK (kind IN ('seat', 'room')),
    zone           TEXT NOT NULL,
    capacity       INTEGER NOT NULL DEFAULT 1,
    shape_json     TEXT NOT NULL,              -- {"x":..,"y":..,"w":..,"h":..} yoki {"cx":..,"cy":..,"r":..}
    is_active      INTEGER NOT NULL DEFAULT 1,
    UNIQUE (branch_id, code)
);

CREATE TABLE IF NOT EXISTS users (
    tg_id      INTEGER PRIMARY KEY,
    first_name TEXT NOT NULL DEFAULT '',
    last_name  TEXT NOT NULL DEFAULT '',
    username   TEXT NOT NULL DEFAULT '',
    phone      TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bookings (
    id          INTEGER PRIMARY KEY,
    space_id    INTEGER NOT NULL REFERENCES spaces(id),
    user_id     INTEGER NOT NULL REFERENCES users(tg_id),
    date        TEXT NOT NULL,                 -- YYYY-MM-DD (filial vaqti bo'yicha)
    start_hour  INTEGER NOT NULL,
    end_hour    INTEGER NOT NULL,              -- eksklyuziv
    status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
    created_at  TEXT NOT NULL,
    CHECK (end_hour > start_hour)
);
CREATE INDEX IF NOT EXISTS idx_bookings_space_date ON bookings(space_id, date, status);
CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id, status);
"""


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def connect(path: str | None = None) -> sqlite3.Connection:
    conn = sqlite3.connect(path or settings.db_path, isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


@contextmanager
def write_tx(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """BEGIN IMMEDIATE: bir vaqtda ikki kishi bir joyni band qila olmasligi uchun."""
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise


def init_db(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA)


# ---------- foydalanuvchilar ----------

def upsert_user(conn, tg_id: int, first_name="", last_name="", username="") -> None:
    conn.execute(
        """INSERT INTO users (tg_id, first_name, last_name, username, created_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(tg_id) DO UPDATE SET first_name=excluded.first_name,
               last_name=excluded.last_name, username=excluded.username""",
        (tg_id, first_name or "", last_name or "", username or "", now_iso()),
    )


# ---------- filiallar va joylar ----------

def list_branches(conn) -> list[dict]:
    rows = conn.execute(
        "SELECT id, slug, name, address, open_hour, close_hour FROM branches WHERE is_active=1 ORDER BY id"
    ).fetchall()
    return [dict(r) for r in rows]


def get_branch(conn, branch_id: int) -> dict | None:
    row = conn.execute("SELECT * FROM branches WHERE id=? AND is_active=1", (branch_id,)).fetchone()
    if not row:
        return None
    d = dict(row)
    d["layout"] = json.loads(d.pop("layout_json"))
    return d


def list_spaces(conn, branch_id: int) -> list[dict]:
    rows = conn.execute(
        "SELECT * FROM spaces WHERE branch_id=? AND is_active=1 ORDER BY kind DESC, zone, id", (branch_id,)
    ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["shape"] = json.loads(d.pop("shape_json"))
        out.append(d)
    return out


def get_space(conn, space_id: int) -> dict | None:
    row = conn.execute(
        """SELECT s.*, b.name AS branch_name, b.open_hour, b.close_hour
           FROM spaces s JOIN branches b ON b.id = s.branch_id
           WHERE s.id=? AND s.is_active=1 AND b.is_active=1""",
        (space_id,),
    ).fetchone()
    return dict(row) if row else None


# ---------- bronlar ----------

def busy_hours(conn, branch_id: int, date: str) -> dict[int, list[list[int]]]:
    """{space_id: [[start, end], ...]} — berilgan kundagi band oraliqlar."""
    rows = conn.execute(
        """SELECT b.space_id, b.start_hour, b.end_hour FROM bookings b
           JOIN spaces s ON s.id = b.space_id
           WHERE s.branch_id=? AND b.date=? AND b.status='active'
           ORDER BY b.start_hour""",
        (branch_id, date),
    ).fetchall()
    out: dict[int, list[list[int]]] = {}
    for r in rows:
        out.setdefault(r["space_id"], []).append([r["start_hour"], r["end_hour"]])
    return out


class BookingConflict(Exception):
    pass


def create_booking(conn, space_id: int, user_id: int, date: str, start: int, end: int) -> int:
    with write_tx(conn):
        clash = conn.execute(
            """SELECT 1 FROM bookings WHERE space_id=? AND date=? AND status='active'
               AND start_hour < ? AND end_hour > ? LIMIT 1""",
            (space_id, date, end, start),
        ).fetchone()
        if clash:
            raise BookingConflict
        cur = conn.execute(
            """INSERT INTO bookings (space_id, user_id, date, start_hour, end_hour, created_at)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (space_id, user_id, date, start, end, now_iso()),
        )
        return cur.lastrowid


def _booking_select() -> str:
    return """SELECT bk.id, bk.date, bk.start_hour, bk.end_hour, bk.status, bk.user_id,
                     s.id AS space_id, s.code AS space_code, s.name AS space_name, s.kind, s.zone,
                     br.id AS branch_id, br.name AS branch_name,
                     u.first_name, u.last_name, u.username
              FROM bookings bk
              JOIN spaces s ON s.id = bk.space_id
              JOIN branches br ON br.id = s.branch_id
              JOIN users u ON u.tg_id = bk.user_id"""


def get_booking(conn, booking_id: int) -> dict | None:
    row = conn.execute(_booking_select() + " WHERE bk.id=?", (booking_id,)).fetchone()
    return dict(row) if row else None


def user_bookings(conn, user_id: int, from_date: str) -> list[dict]:
    rows = conn.execute(
        _booking_select() + " WHERE bk.user_id=? AND bk.status='active' AND bk.date>=?"
        " ORDER BY bk.date, bk.start_hour",
        (user_id, from_date),
    ).fetchall()
    return [dict(r) for r in rows]


def bookings_on(conn, date: str, branch_id: int | None = None) -> list[dict]:
    sql = _booking_select() + " WHERE bk.date=? AND bk.status='active'"
    args: list = [date]
    if branch_id:
        sql += " AND br.id=?"
        args.append(branch_id)
    sql += " ORDER BY br.id, bk.start_hour, s.code"
    return [dict(r) for r in conn.execute(sql, args).fetchall()]


def cancel_booking(conn, booking_id: int) -> None:
    conn.execute("UPDATE bookings SET status='cancelled' WHERE id=?", (booking_id,))


# ---------- admin: filial va joylarni tahrirlash ----------

SPACE_FIELDS = ("code", "name", "kind", "zone", "capacity", "is_active")
BRANCH_FIELDS = ("name", "address", "open_hour", "close_hour", "is_active")


def list_all_branches(conn) -> list[dict]:
    rows = conn.execute(
        "SELECT id, slug, name, address, open_hour, close_hour, is_active FROM branches ORDER BY id"
    ).fetchall()
    return [dict(r) for r in rows]


def get_branch_admin(conn, branch_id: int) -> dict | None:
    row = conn.execute("SELECT * FROM branches WHERE id=?", (branch_id,)).fetchone()
    if not row:
        return None
    d = dict(row)
    d["layout"] = json.loads(d.pop("layout_json"))
    rows = conn.execute("SELECT * FROM spaces WHERE branch_id=? ORDER BY kind DESC, zone, id", (branch_id,)).fetchall()
    d["spaces"] = []
    for r in rows:
        s = dict(r)
        s["shape"] = json.loads(s.pop("shape_json"))
        d["spaces"].append(s)
    return d


def create_branch(conn, slug: str, name: str, address: str, open_hour: int, close_hour: int) -> int:
    layout = {"viewBox": [0, 0, 980, 565], "outline": "M10,10 L970,10 L970,555 L10,555 Z",
              "walls": [], "columns": [], "furniture": [], "labels": []}
    cur = conn.execute(
        "INSERT INTO branches (slug, name, address, open_hour, close_hour, layout_json) VALUES (?,?,?,?,?,?)",
        (slug, name, address, open_hour, close_hour, json.dumps(layout)),
    )
    return cur.lastrowid


def update_branch(conn, branch_id: int, data: dict) -> None:
    sets = {k: data[k] for k in BRANCH_FIELDS if k in data}
    if not sets:
        return
    cols = ", ".join(f"{k}=?" for k in sets)
    conn.execute(f"UPDATE branches SET {cols} WHERE id=?", (*sets.values(), branch_id))


def create_space(conn, branch_id: int, data: dict) -> int:
    cur = conn.execute(
        """INSERT INTO spaces (branch_id, code, name, kind, zone, capacity, shape_json, is_active)
           VALUES (?,?,?,?,?,?,?,?)""",
        (branch_id, data["code"], data["name"], data["kind"], data["zone"], data.get("capacity", 1),
         json.dumps(data["shape"]), int(data.get("is_active", 1))),
    )
    return cur.lastrowid


def update_space(conn, space_id: int, data: dict) -> None:
    sets = {k: data[k] for k in SPACE_FIELDS if k in data}
    if "shape" in data:
        sets["shape_json"] = json.dumps(data["shape"])
    if not sets:
        return
    cols = ", ".join(f"{k}=?" for k in sets)
    conn.execute(f"UPDATE spaces SET {cols} WHERE id=?", (*sets.values(), space_id))


def space_has_future_bookings(conn, space_id: int, from_date: str) -> bool:
    return conn.execute(
        "SELECT 1 FROM bookings WHERE space_id=? AND status='active' AND date>=? LIMIT 1", (space_id, from_date)
    ).fetchone() is not None


def delete_space(conn, space_id: int) -> None:
    """Bronlari bo'lmagan joy butunlay o'chiriladi, aks holda faqat o'chirib qo'yiladi."""
    if conn.execute("SELECT 1 FROM bookings WHERE space_id=? LIMIT 1", (space_id,)).fetchone():
        conn.execute("UPDATE spaces SET is_active=0 WHERE id=?", (space_id,))
    else:
        conn.execute("DELETE FROM spaces WHERE id=?", (space_id,))
