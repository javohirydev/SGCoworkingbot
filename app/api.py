"""FastAPI: Mini App uchun REST API va statik fayllar."""
import asyncio
import logging
from datetime import date as date_cls, datetime, timedelta
from pathlib import Path
import re
import sqlite3
from typing import Any, Awaitable, Literal, Protocol
from zoneinfo import ZoneInfo

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import db
from .auth import AuthError, validate_init_data
from .config import Settings, settings as default_settings
from .texts import booking_line

log = logging.getLogger(__name__)
WEBAPP_DIR = Path(__file__).resolve().parent.parent / "webapp"


class Notifier(Protocol):
    async def to_user(self, user_id: int, text: str) -> None: ...
    async def to_admins(self, text: str) -> None: ...


class NullNotifier:
    async def to_user(self, user_id: int, text: str) -> None:
        log.info("notify user %s: %s", user_id, text)

    async def to_admins(self, text: str) -> None:
        log.info("notify admins: %s", text)


class BookingIn(BaseModel):
    space_id: int
    date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    start_hour: int = Field(ge=0, le=23)
    end_hour: int = Field(ge=1, le=24)


class ShapeIn(BaseModel):
    model_config = {"extra": "forbid"}
    x: float | None = None
    y: float | None = None
    w: float | None = Field(default=None, gt=0)
    h: float | None = Field(default=None, gt=0)
    cx: float | None = None
    cy: float | None = None
    r: float | None = Field(default=None, gt=0)

    def to_dict(self, kind: str) -> dict[str, Any]:
        if kind == "room":
            if None in (self.x, self.y, self.w, self.h):
                raise HTTPException(400, "Xona uchun x, y, w, h kerak")
            return {"x": round(self.x), "y": round(self.y), "w": round(self.w), "h": round(self.h)}
        if None in (self.cx, self.cy):
            raise HTTPException(400, "O'rin uchun cx, cy kerak")
        return {"cx": round(self.cx), "cy": round(self.cy), "r": round(self.r or 13)}


class SpaceIn(BaseModel):
    code: str = Field(min_length=1, max_length=20)
    name: str = Field(min_length=1, max_length=80)
    kind: Literal["seat", "room"]
    zone: str = Field(min_length=1, max_length=40)
    capacity: int = Field(default=1, ge=1, le=500)
    is_active: bool = True
    shape: ShapeIn


class SpacePatch(BaseModel):
    code: str | None = Field(default=None, min_length=1, max_length=20)
    name: str | None = Field(default=None, min_length=1, max_length=80)
    zone: str | None = Field(default=None, min_length=1, max_length=40)
    capacity: int | None = Field(default=None, ge=1, le=500)
    is_active: bool | None = None
    shape: ShapeIn | None = None


class BranchIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    address: str = Field(default="", max_length=200)
    open_hour: int = Field(default=9, ge=0, le=23)
    close_hour: int = Field(default=22, ge=1, le=24)


class BranchPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    address: str | None = Field(default=None, max_length=200)
    open_hour: int | None = Field(default=None, ge=0, le=23)
    close_hour: int | None = Field(default=None, ge=1, le=24)
    is_active: bool | None = None


def create_app(conn=None, cfg: Settings = default_settings, notifier: Notifier | None = None) -> FastAPI:
    # Barcha handlerlar async: SQLite ulanishi faqat bitta event-loop oqimidan ishlatiladi,
    # shuning uchun BEGIN IMMEDIATE tranzaksiyalari bir-biriga aralashmaydi.
    app = FastAPI(title="Coworking booking API")
    app.add_middleware(GZipMiddleware, minimum_size=1000)
    conn = conn or db.connect(cfg.db_path)
    db.init_db(conn)
    app.state.conn = conn
    app.state.notifier = notifier or NullNotifier()
    tz = ZoneInfo(cfg.timezone)
    background: set[asyncio.Task] = set()

    def now() -> datetime:
        return datetime.now(tz)

    def fire(coro: Awaitable) -> None:
        task = asyncio.ensure_future(coro)
        background.add(task)
        task.add_done_callback(background.discard)

    async def current_user(authorization: str = Header(default="")) -> dict:
        scheme, _, value = authorization.partition(" ")
        if cfg.dev_mode and scheme == "dev" and value.isdigit():
            user = {"id": int(value), "first_name": f"Dev {value}"}
        elif scheme == "tma":
            try:
                user = validate_init_data(value, cfg.bot_token)
            except AuthError as exc:
                raise HTTPException(401, f"Avtorizatsiya xatosi: {exc}")
        else:
            raise HTTPException(401, "Mini App orqali oching")
        db.upsert_user(conn, user["id"], user.get("first_name", ""), user.get("last_name", ""),
                       user.get("username", ""))
        return user

    def parse_date(value: str) -> date_cls:
        try:
            d = date_cls.fromisoformat(value)
        except ValueError:
            raise HTTPException(400, "Sana noto'g'ri")
        today = now().date()
        if d < today:
            raise HTTPException(400, "O'tgan sanani band qilib bo'lmaydi")
        if d > today + timedelta(days=cfg.booking_days_ahead):
            raise HTTPException(400, f"Faqat {cfg.booking_days_ahead} kun oldinga band qilish mumkin")
        return d

    # ---------- ochiq ma'lumotlar ----------

    @app.get("/api/branches")
    async def branches():
        return db.list_branches(conn)

    @app.get("/api/branches/{branch_id}")
    async def branch(branch_id: int):
        b = db.get_branch(conn, branch_id)
        if not b:
            raise HTTPException(404, "Filial topilmadi")
        b["spaces"] = db.list_spaces(conn, branch_id)
        return b

    @app.get("/api/branches/{branch_id}/availability")
    async def availability(branch_id: int, date: str):
        b = db.get_branch(conn, branch_id)
        if not b:
            raise HTTPException(404, "Filial topilmadi")
        d = parse_date(date)
        n = now()
        return {
            "date": d.isoformat(),
            "open_hour": b["open_hour"],
            "close_hour": b["close_hour"],
            "first_bookable_hour": max(b["open_hour"], n.hour) if d == n.date() else b["open_hour"],
            "busy": db.busy_hours(conn, branch_id, d.isoformat()),
        }

    @app.get("/api/config")
    async def config():
        return {"days_ahead": cfg.booking_days_ahead, "max_hours": cfg.max_hours_per_booking,
                "today": now().date().isoformat()}

    # ---------- foydalanuvchi ----------

    @app.get("/api/me")
    async def me(user: dict = Depends(current_user)):
        return {"id": user["id"], "first_name": user.get("first_name", ""),
                "is_admin": user["id"] in cfg.admin_ids}

    @app.get("/api/me/bookings")
    async def my_bookings(user: dict = Depends(current_user)):
        return db.user_bookings(conn, user["id"], now().date().isoformat())

    @app.post("/api/bookings", status_code=201)
    async def create_booking(body: BookingIn, user: dict = Depends(current_user)):
        space = db.get_space(conn, body.space_id)
        if not space:
            raise HTTPException(404, "Joy topilmadi")
        d = parse_date(body.date)
        if body.end_hour <= body.start_hour:
            raise HTTPException(400, "Tugash vaqti boshlanishdan keyin bo'lishi kerak")
        if body.start_hour < space["open_hour"] or body.end_hour > space["close_hour"]:
            raise HTTPException(400, f"Ish vaqti {space['open_hour']:02d}:00–{space['close_hour']:02d}:00")
        if body.end_hour - body.start_hour > cfg.max_hours_per_booking:
            raise HTTPException(400, f"Bir bron {cfg.max_hours_per_booking} soatdan oshmasin")
        n = now()
        if d == n.date() and body.start_hour < n.hour:
            raise HTTPException(400, "Bu vaqt allaqachon o'tib ketgan")
        try:
            booking_id = db.create_booking(conn, space["id"], user["id"], d.isoformat(),
                                           body.start_hour, body.end_hour)
        except db.BookingConflict:
            raise HTTPException(409, "Bu vaqtda joy band. Boshqa vaqt yoki joy tanlang.")
        bk = db.get_booking(conn, booking_id)
        fire(app.state.notifier.to_user(user["id"], "✅ Bron tasdiqlandi\n\n" + booking_line(bk)))
        fire(app.state.notifier.to_admins("🆕 Yangi bron\n\n" + booking_line(bk, with_user=True)))
        return bk

    @app.post("/api/bookings/{booking_id}/cancel")
    async def cancel(booking_id: int, user: dict = Depends(current_user)):
        bk = db.get_booking(conn, booking_id)
        is_admin = user["id"] in cfg.admin_ids
        if not bk or (bk["user_id"] != user["id"] and not is_admin):
            raise HTTPException(404, "Bron topilmadi")
        if bk["status"] != "active":
            raise HTTPException(400, "Bron allaqachon bekor qilingan")
        start = datetime.fromisoformat(bk["date"]).replace(hour=bk["start_hour"], tzinfo=tz)
        if start <= now() and not is_admin:
            raise HTTPException(400, "Boshlangan bronni bekor qilib bo'lmaydi")
        db.cancel_booking(conn, booking_id)
        bk["status"] = "cancelled"
        fire(app.state.notifier.to_admins("❌ Bron bekor qilindi\n\n" + booking_line(bk, with_user=True)))
        if bk["user_id"] != user["id"]:
            fire(app.state.notifier.to_user(bk["user_id"], "❌ Broningiz administrator tomonidan bekor qilindi\n\n"
                                            + booking_line(bk)))
        return bk

    # ---------- admin panel ----------

    async def admin_user(user: dict = Depends(current_user)) -> dict:
        if user["id"] not in cfg.admin_ids:
            raise HTTPException(403, "Faqat administratorlar uchun")
        return user

    @app.get("/api/admin/branches")
    async def admin_branches(_: dict = Depends(admin_user)):
        return db.list_all_branches(conn)

    @app.post("/api/admin/branches", status_code=201)
    async def admin_create_branch(body: BranchIn, _: dict = Depends(admin_user)):
        if body.close_hour <= body.open_hour:
            raise HTTPException(400, "Yopilish vaqti ochilishdan keyin bo'lishi kerak")
        slug = re.sub(r"[^a-z0-9]+", "-", body.name.lower()).strip("-") or "filial"
        base, i = slug, 2
        while conn.execute("SELECT 1 FROM branches WHERE slug=?", (slug,)).fetchone():
            slug, i = f"{base}-{i}", i + 1
        branch_id = db.create_branch(conn, slug, body.name, body.address, body.open_hour, body.close_hour)
        return db.get_branch_admin(conn, branch_id)

    @app.get("/api/admin/branches/{branch_id}")
    async def admin_branch(branch_id: int, _: dict = Depends(admin_user)):
        b = db.get_branch_admin(conn, branch_id)
        if not b:
            raise HTTPException(404, "Filial topilmadi")
        return b

    @app.patch("/api/admin/branches/{branch_id}")
    async def admin_update_branch(branch_id: int, body: BranchPatch, _: dict = Depends(admin_user)):
        b = db.get_branch_admin(conn, branch_id)
        if not b:
            raise HTTPException(404, "Filial topilmadi")
        data = body.model_dump(exclude_none=True)
        if data.get("close_hour", b["close_hour"]) <= data.get("open_hour", b["open_hour"]):
            raise HTTPException(400, "Yopilish vaqti ochilishdan keyin bo'lishi kerak")
        if "is_active" in data:
            data["is_active"] = int(data["is_active"])
        db.update_branch(conn, branch_id, data)
        return db.get_branch_admin(conn, branch_id)

    @app.post("/api/admin/branches/{branch_id}/spaces", status_code=201)
    async def admin_create_space(branch_id: int, body: SpaceIn, _: dict = Depends(admin_user)):
        if not db.get_branch_admin(conn, branch_id):
            raise HTTPException(404, "Filial topilmadi")
        data = body.model_dump()
        data["shape"] = body.shape.to_dict(body.kind)
        try:
            space_id = db.create_space(conn, branch_id, data)
        except sqlite3.IntegrityError:
            raise HTTPException(409, f"{body.code} kodi bu filialda allaqachon bor")
        return next(s for s in db.get_branch_admin(conn, branch_id)["spaces"] if s["id"] == space_id)

    @app.patch("/api/admin/spaces/{space_id}")
    async def admin_update_space(space_id: int, body: SpacePatch, _: dict = Depends(admin_user)):
        row = conn.execute("SELECT branch_id, kind FROM spaces WHERE id=?", (space_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Joy topilmadi")
        data = body.model_dump(exclude_none=True)
        if body.shape is not None:
            data["shape"] = body.shape.to_dict(row["kind"])
        if "is_active" in data:
            data["is_active"] = int(data["is_active"])
        try:
            db.update_space(conn, space_id, data)
        except sqlite3.IntegrityError:
            raise HTTPException(409, f"{body.code} kodi bu filialda allaqachon bor")
        return next(s for s in db.get_branch_admin(conn, row["branch_id"])["spaces"] if s["id"] == space_id)

    @app.delete("/api/admin/spaces/{space_id}")
    async def admin_delete_space(space_id: int, _: dict = Depends(admin_user)):
        if not conn.execute("SELECT 1 FROM spaces WHERE id=?", (space_id,)).fetchone():
            raise HTTPException(404, "Joy topilmadi")
        if db.space_has_future_bookings(conn, space_id, now().date().isoformat()):
            raise HTTPException(409, "Bu joyda kelgusi bronlar bor. Avval ularni bekor qiling yoki joyni faolsizlantiring.")
        db.delete_space(conn, space_id)
        return {"ok": True}

    @app.get("/api/admin/bookings")
    async def admin_bookings(date: str, branch_id: int | None = None, _: dict = Depends(admin_user)):
        try:
            date_cls.fromisoformat(date)
        except ValueError:
            raise HTTPException(400, "Sana noto'g'ri")
        return db.bookings_on(conn, date, branch_id)

    # ---------- Mini App ----------

    @app.get("/")
    async def index():
        return FileResponse(WEBAPP_DIR / "index.html")

    app.mount("/static", StaticFiles(directory=WEBAPP_DIR), name="static")
    return app
