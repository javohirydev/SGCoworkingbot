# Coworking bron qilish boti

Telegram bot va Telegram Mini App: foydalanuvchilar filial rejasidan joy yoki xonani tanlab, soatbay band qiladi.

## Imkoniyatlar

**Foydalanuvchi (Mini App)**
- Filial tanlash (bir nechta filial qo'llab-quvvatlanadi)
- 14 kun oldinga sana tanlash, boshlanish soati va davomiylik (ish vaqti 09:00–22:00)
- Filialning interaktiv xaritasi: bo'sh joylar yashil, band joylar qizil
- 2D va 3D ko'rinish almashtirgichi: 3D xarita Three.js'da, Ravoq dizayn faylidagi ranglarda (aylantirish, yaqinlashtirish, joyni bosib tanlash)
- Dizayn faylidagi 3D renderlar galereyasi
- Joy yoki xona kunlik bandlik jadvali, bir bosishda bron
- "Bronlarim": faol bronlar va bekor qilish

**Bot**
- `/start` — Mini Appni ochish tugmasi (menyu tugmasi ham avtomatik o'rnatiladi)
- `/mybookings` — bronlar ro'yxati va bekor qilish
- Bron tasdiqlanganda foydalanuvchiga, yangi bron yoki bekor qilishda adminlarga xabar
- Admin: `/today`, `/tomorrow` — kunlik bronlar

**Admin panel (Mini App ichidagi "Admin" bo'limi, faqat `ADMIN_IDS` uchun)**
- Joylarni tahrirlash: kod, nom, zona, sig'im, faol/faol emas
- Joyni xaritada surib ko'chirish, xona o'lchamini o'zgartirish
- Yangi o'rin yoki xona qo'shish, o'chirish (kelgusi broni bo'lsa o'chirilmaydi)
- Yangi filial qo'shish, filial nomi, manzili va ish vaqtini o'zgartirish
- Kun bo'yicha bronlar ro'yxati va bekor qilish

Toshkent filiali Ravoq rejasidan ("План меблировки") olingan: Coworking (27 o'rin), Inkubator zonasi (7 o'rin), O'quv xonasi (24 kishi), Muzokaralar xonasi (8 kishi), Startap xonasi (4 kishi).

## Texnologiyalar

Python 3.11+, aiogram 3, FastAPI, SQLite, oddiy HTML/JS (Telegram WebApp SDK).

## Ishga tushirish

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # BOT_TOKEN, WEBAPP_URL, ADMIN_IDS ni to'ldiring
python main.py
```

Mini App faqat HTTPS orqali ochiladi. Lokal sinov uchun `ngrok http 8080` ishlating va berilgan manzilni `WEBAPP_URL` ga yozing.

Brauzerda Telegramsiz sinash: `.env` da `DEV_MODE=1` qo'ying va `http://localhost:8080/?dev=<telegram_id>` ni oching (bu rejimni serverda yoqmang).

## Testlar

```bash
pip install pytest httpx
python -m pytest -q
```

## Tuzilma

```
main.py          API serveri va botni bitta jarayonda ishga tushiradi
app/config.py    .env sozlamalari
app/db.py        SQLite sxemasi va so'rovlar
app/seed.py      Toshkent filiali xaritasi va joylari
app/auth.py      Telegram initData imzosini tekshirish
app/api.py       REST API (foydalanuvchi va admin)
app/bot.py       aiogram bot
webapp/          Mini App (index.html, app.js, style.css, map3d.js)
webapp/vendor/   Three.js r170 (MIT) va OrbitControls
webapp/renders/  PDF dizayn faylidagi 3D ko'rinishlar
tests/           API testlari
```
