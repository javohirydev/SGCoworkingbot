"""aiogram 3 bot: Mini Appni ochish, bronlar ro'yxati, admin buyruqlari."""
import logging
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from aiogram import Bot, Dispatcher, F, Router
from aiogram.filters import Command, CommandStart
from aiogram.types import (CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup, MenuButtonWebApp,
                           Message, WebAppInfo)

from . import db
from .config import Settings
from .texts import booking_line, fmt_date

log = logging.getLogger(__name__)


class BotNotifier:
    def __init__(self, bot: Bot, admin_ids):
        self.bot, self.admin_ids = bot, admin_ids

    async def to_user(self, user_id: int, text: str) -> None:
        try:
            await self.bot.send_message(user_id, text)
        except Exception:  # foydalanuvchi botni bloklagan bo'lishi mumkin
            log.exception("to_user failed")

    async def to_admins(self, text: str) -> None:
        for admin_id in self.admin_ids:
            try:
                await self.bot.send_message(admin_id, text)
            except Exception:
                log.exception("to_admins failed")


def build_dispatcher(conn, cfg: Settings) -> Dispatcher:
    router = Router()
    tz = ZoneInfo(cfg.timezone)

    def open_kb() -> InlineKeyboardMarkup:
        return InlineKeyboardMarkup(inline_keyboard=[[
            InlineKeyboardButton(text="🗓 Joy band qilish", web_app=WebAppInfo(url=cfg.webapp_url))
        ]])

    def is_admin(m) -> bool:
        return m.from_user and m.from_user.id in cfg.admin_ids

    @router.message(CommandStart())
    async def start(m: Message):
        u = m.from_user
        db.upsert_user(conn, u.id, u.first_name, u.last_name or "", u.username or "")
        text = (f"Assalomu alaykum, {u.first_name}! 👋\n\n"
                "Bu bot orqali coworking joylarimizni soatbay band qilishingiz mumkin.\n"
                "Pastdagi tugmani bosing, filial rejasidan joy va vaqtni tanlang.\n\n"
                "/mybookings — mening bronlarim")
        if is_admin(m):
            text += "\n\nAdmin: /today, /tomorrow — kunlik bronlar"
        await m.answer(text, reply_markup=open_kb())

    @router.message(Command("mybookings"))
    async def my_bookings(m: Message):
        items = db.user_bookings(conn, m.from_user.id, datetime.now(tz).date().isoformat())
        if not items:
            await m.answer("Sizda faol bron yo'q.", reply_markup=open_kb())
            return
        for bk in items:
            kb = InlineKeyboardMarkup(inline_keyboard=[[
                InlineKeyboardButton(text="Bekor qilish", callback_data=f"cancel:{bk['id']}")
            ]])
            await m.answer(booking_line(bk), reply_markup=kb)

    @router.callback_query(F.data.startswith("cancel:"))
    async def cancel_cb(c: CallbackQuery):
        booking_id = int(c.data.split(":", 1)[1])
        bk = db.get_booking(conn, booking_id)
        admin = c.from_user.id in cfg.admin_ids
        if not bk or (bk["user_id"] != c.from_user.id and not admin) or bk["status"] != "active":
            await c.answer("Bron topilmadi yoki allaqachon bekor qilingan", show_alert=True)
            return
        start = datetime.fromisoformat(bk["date"]).replace(hour=bk["start_hour"], tzinfo=tz)
        if start <= datetime.now(tz) and not admin:
            await c.answer("Boshlangan bronni bekor qilib bo'lmaydi", show_alert=True)
            return
        db.cancel_booking(conn, booking_id)
        bk["status"] = "cancelled"
        await c.message.edit_text("❌ Bekor qilindi\n\n" + booking_line(bk))
        await c.answer("Bekor qilindi")
        notifier = BotNotifier(c.bot, cfg.admin_ids)
        await notifier.to_admins("❌ Bron bekor qilindi\n\n" + booking_line(bk, with_user=True))

    async def day_report(m: Message, offset: int):
        if not is_admin(m):
            return
        day = (datetime.now(tz).date() + timedelta(days=offset)).isoformat()
        items = db.bookings_on(conn, day)
        if not items:
            await m.answer(f"{fmt_date(day)}: bron yo'q.")
            return
        lines = [f"📋 {fmt_date(day)} — {len(items)} ta bron\n"]
        for bk in items:
            who = bk["first_name"] + (f" @{bk['username']}" if bk["username"] else "")
            lines.append(f"{bk['start_hour']:02d}–{bk['end_hour']:02d}  {bk['space_code']}  {who}  #bron{bk['id']}")
        await m.answer("\n".join(lines))

    @router.message(Command("today"))
    async def today(m: Message):
        await day_report(m, 0)

    @router.message(Command("tomorrow"))
    async def tomorrow(m: Message):
        await day_report(m, 1)

    dp = Dispatcher()
    dp.include_router(router)
    return dp


async def setup_bot(bot: Bot, cfg: Settings) -> None:
    if cfg.webapp_url:
        await bot.set_chat_menu_button(
            menu_button=MenuButtonWebApp(text="Band qilish", web_app=WebAppInfo(url=cfg.webapp_url))
        )
