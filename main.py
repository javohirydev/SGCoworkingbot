"""Bitta jarayonda API serveri (Mini App) va Telegram botni ishga tushiradi."""
import asyncio
import logging

import uvicorn
from aiogram import Bot

from app import db
from app.api import create_app
from app.bot import BotNotifier, build_dispatcher, setup_bot
from app.config import settings
from app.seed import seed


async def main() -> None:
    logging.basicConfig(level=logging.INFO)
    conn = db.connect(settings.db_path)
    seed(conn)

    bot = Bot(settings.bot_token) if settings.bot_token else None
    notifier = BotNotifier(bot, settings.admin_ids) if bot else None
    app = create_app(conn, settings, notifier)
    server = uvicorn.Server(uvicorn.Config(app, host="0.0.0.0", port=settings.port, log_level="info"))

    tasks = [server.serve()]
    if bot:
        await setup_bot(bot, settings)
        dp = build_dispatcher(conn, settings)
        tasks.append(dp.start_polling(bot))
    else:
        logging.warning("BOT_TOKEN berilmagan: faqat API/Mini App ishlaydi")
    await asyncio.gather(*tasks)


if __name__ == "__main__":
    asyncio.run(main())
