"""Bot va bildirishnomalar uchun matnlar (o'zbekcha)."""
from datetime import date

WEEKDAYS = ["Dushanba", "Seshanba", "Chorshanba", "Payshanba", "Juma", "Shanba", "Yakshanba"]
MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust",
          "sentabr", "oktabr", "noyabr", "dekabr"]


def fmt_date(iso: str) -> str:
    d = date.fromisoformat(iso)
    return f"{d.day}-{MONTHS[d.month - 1]}, {WEEKDAYS[d.weekday()]}"


def booking_line(bk: dict, with_user: bool = False) -> str:
    lines = [
        f"📍 {bk['branch_name']}",
        f"🪑 {bk['space_name']} ({bk['space_code']})",
        f"📅 {fmt_date(bk['date'])}",
        f"🕘 {bk['start_hour']:02d}:00 – {bk['end_hour']:02d}:00",
    ]
    if with_user:
        name = " ".join(x for x in (bk.get("first_name"), bk.get("last_name")) if x)
        uname = f" @{bk['username']}" if bk.get("username") else ""
        lines.append(f"👤 {name}{uname} (id {bk['user_id']})")
    lines.append(f"#bron{bk['id']}")
    return "\n".join(lines)
