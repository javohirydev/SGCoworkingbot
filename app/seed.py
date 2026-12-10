"""Toshkent filiali: PDF (Ravoq, "План меблировки", 2-sahifa) asosidagi joylar xaritasi.

Koordinatalar rejadagi rasm pikselidan olinib, SVG viewBox (0..980 x 0..565) ga o'tkazilgan.
Joylarni keyin admin paneldan tahrirlash mumkin.
"""
import json

from . import db

SCALE = 0.6
OX, OY = 150, 275  # rejadagi bino chap-yuqori burchagi


def P(x: float, y: float) -> tuple[int, int]:
    return round((x - OX) * SCALE), round((y - OY) * SCALE)


def R(x1, y1, x2, y2, **extra) -> dict:
    a, b = P(x1, y1), P(x2, y2)
    return {"x": a[0], "y": a[1], "w": b[0] - a[0], "h": b[1] - a[1], **extra}


def C(cx, cy, r=13, **extra) -> dict:
    p = P(cx, cy)
    return {"cx": p[0], "cy": p[1], "r": r, **extra}


def L(x1, y1, x2, y2) -> dict:
    a, b = P(x1, y1), P(x2, y2)
    return {"x1": a[0], "y1": a[1], "x2": b[0], "y2": b[1]}


def toshkent_layout() -> dict:
    outline = [P(155, 290), P(1780, 290), P(1780, 1205), P(420, 1205)]
    curve_ctrl, curve_end = P(155, 1205), P(155, 940)
    path = (
        f"M{outline[0][0]},{outline[0][1]} L{outline[1][0]},{outline[1][1]} "
        f"L{outline[2][0]},{outline[2][1]} L{outline[3][0]},{outline[3][1]} "
        f"Q{curve_ctrl[0]},{curve_ctrl[1]} {curve_end[0]},{curve_end[1]} Z"
    )
    training_desks = [
        R(x, y, x + 93, y + 40) for x in (267, 414, 562) for y in (733, 830, 930, 1028)
    ]
    return {
        "viewBox": [0, 0, 980, 565],
        "outline": path,
        "walls": [
            L(210, 582, 660, 582), L(663, 582, 663, 1200), L(710, 300, 710, 582),
            L(663, 950, 935, 950), L(950, 950, 950, 1200),
            L(955, 950, 1160, 950), L(1160, 950, 1160, 1200),
        ],
        "columns": [
            R(212, 580, 264, 737), R(662, 585, 712, 737), R(1117, 580, 1170, 737),
            R(1580, 580, 1632, 737), R(218, 950, 258, 990), R(397, 1148, 436, 1188),
            R(1123, 950, 1163, 990), R(1587, 950, 1625, 990), R(1123, 1148, 1163, 1188),
            R(1587, 1148, 1625, 1188), R(663, 1148, 700, 1188), R(663, 950, 700, 990),
        ],
        "furniture": [
            R(1157, 407, 1612, 507, label="Resepshn"),
            R(1170, 612, 1448, 712),           # uzun stol
            R(793, 515, 843, 885),             # bar stoli
            R(938, 612, 1110, 737),            # inkubator stoli
            R(1335, 985, 1440, 1125, rx=30),   # oval stol
            R(1067, 818, 1220, 945, label="Dam olish"),
            R(1325, 830, 1445, 980, label="Zina"),
            R(1553, 740, 1620, 773), R(1553, 843, 1620, 910), R(1553, 1035, 1620, 1100),
            C(1307, 915, r=10), C(1462, 915, r=10),
            R(732, 1037, 902, 1109),           # muzokara stoli
            C(1057, 1072, r=18),               # startap stoli
            *training_desks,
        ],
        "labels": [
            {**dict(zip(("x", "y"), P(1375, 790))), "text": "Coworking"},
            {**dict(zip(("x", "y"), P(985, 770))), "text": "Inkubator zonasi"},
            {**dict(zip(("x", "y"), P(430, 440))), "text": "Xizmat xonasi"},
            {**dict(zip(("x", "y"), P(1030, 320))), "text": "Kirish", "small": True},
        ],
    }


def toshkent_spaces() -> list[dict]:
    spaces: list[dict] = []

    def seat(code, name, zone, shape):
        spaces.append(dict(code=code, name=name, kind="seat", zone=zone, capacity=1, shape=shape))

    # Coworking: uzun stol, 12 o'rin
    xs = (1195, 1238, 1288, 1330, 1380, 1422)
    for i, x in enumerate(xs):
        seat(f"C{i + 1}", f"Uzun stol, {i + 1}-o'rin", "Coworking", C(x, 590))
    for i, x in enumerate(xs):
        seat(f"C{i + 7}", f"Uzun stol, {i + 7}-o'rin", "Coworking", C(x, 733))
    # Zina atrofi: 10 o'rin
    for i, (x, y) in enumerate([(1283, 885), (1283, 940), (1487, 885), (1487, 940),
                                (1310, 1015), (1310, 1068), (1462, 1015), (1462, 1068),
                                (1340, 1133), (1430, 1133)]):
        seat(f"S{i + 1}", f"Zina yonidagi stol, {i + 1}-o'rin", "Coworking", C(x, y))
    # Devor yonidagi stollar: 5 o'rin
    for i, y in enumerate([790, 825, 930, 1015, 1120]):
        seat(f"W{i + 1}", f"Deraza yonidagi stol, {i + 1}-o'rin", "Coworking", C(1588, y))
    # Inkubator: bar (4) + stol (3)
    for i, y in enumerate([551, 645, 737, 830]):
        seat(f"B{i + 1}", f"Bar stoli, {i + 1}-o'rin", "Inkubator", C(771, y))
    for i, (x, y) in enumerate([(962, 628), (962, 725), (1085, 684)]):
        seat(f"I{i + 1}", f"Inkubator stoli, {i + 1}-o'rin", "Inkubator", C(x, y))

    # Xonalar: butunlay band qilinadi
    spaces += [
        dict(code="ROOM-TRAIN", name="O'quv xonasi", kind="room", zone="Xonalar", capacity=24, shape=R(160, 585, 660, 1200)),
        dict(code="ROOM-MEET", name="Muzokaralar xonasi", kind="room", zone="Xonalar", capacity=8, shape=R(665, 952, 948, 1200)),
        dict(code="ROOM-START", name="Startap xonasi", kind="room", zone="Xonalar", capacity=4, shape=R(952, 952, 1158, 1200)),
    ]
    return spaces


def seed(conn) -> None:
    db.init_db(conn)
    if conn.execute("SELECT 1 FROM branches WHERE slug='toshkent'").fetchone():
        return
    with db.write_tx(conn):
        cur = conn.execute(
            "INSERT INTO branches (slug, name, address, open_hour, close_hour, layout_json) VALUES (?,?,?,?,?,?)",
            ("toshkent", "Toshkent filiali", "Manzil kiritilmagan", 9, 22, json.dumps(toshkent_layout())),
        )
        branch_id = cur.lastrowid
        for s in toshkent_spaces():
            conn.execute(
                """INSERT INTO spaces (branch_id, code, name, kind, zone, capacity, shape_json)
                   VALUES (?,?,?,?,?,?,?)""",
                (branch_id, s["code"], s["name"], s["kind"], s["zone"], s["capacity"],
                 json.dumps(s["shape"])),
            )


if __name__ == "__main__":
    c = db.connect()
    seed(c)
    print("OK:", db.list_branches(c))
