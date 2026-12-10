import os
from dataclasses import dataclass, field
from pathlib import Path


def _load_dotenv(path: Path) -> None:
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip())


_load_dotenv(Path(__file__).resolve().parent.parent / ".env")


@dataclass(frozen=True)
class Settings:
    bot_token: str = os.getenv("BOT_TOKEN", "")
    webapp_url: str = os.getenv("WEBAPP_URL", "")
    admin_ids: frozenset[int] = field(
        default_factory=lambda: frozenset(
            int(x) for x in os.getenv("ADMIN_IDS", "").replace(" ", "").split(",") if x
        )
    )
    db_path: str = os.getenv("DB_PATH", "coworking.db")
    timezone: str = os.getenv("TIMEZONE", "Asia/Tashkent")
    port: int = int(os.getenv("PORT", "8080"))
    dev_mode: bool = os.getenv("DEV_MODE", "0") == "1"
    booking_days_ahead: int = int(os.getenv("BOOKING_DAYS_AHEAD", "14"))
    max_hours_per_booking: int = int(os.getenv("MAX_HOURS_PER_BOOKING", "12"))


settings = Settings()
