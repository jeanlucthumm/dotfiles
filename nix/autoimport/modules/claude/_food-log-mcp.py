"""Food log tools for the food-log bot (food-log.nix): MCP over stdio.

FOODLOG_DIR/given.jsonl      what he sent, never changed
FOODLOG_DIR/estimates.jsonl  one line per reading of a meal; the last line for a meal counts
FOODLOG_PHOTOS/YYYY-MM/      his photos, named <local send time>_<message id>
FOODLOG_DB                   OpenNutrition SQLite database
"""

import datetime as dt
import json
import os
import shutil
import sqlite3
import sys
from pathlib import Path
from zoneinfo import ZoneInfo

DIR = Path(os.environ["FOODLOG_DIR"])
PHOTOS = Path(os.environ["FOODLOG_PHOTOS"])
MODEL = os.environ["FOODLOG_MODEL"]
GIVEN, ESTIMATES, ZONE = DIR / "given.jsonl", DIR / "estimates.jsonl", DIR / "zone"

LEVELS = ["exact", "told", "seen", "guess"]
TIME_LEVELS = ["exact", "about", "sent", "day"]
NUTRIENTS = ["calories", "protein", "carbohydrates", "dietary_fiber", "total_fat"]

db = sqlite3.connect(f"file:{os.environ['FOODLOG_DB']}?mode=ro&immutable=1", uri=True)


def rows(path):
    return [json.loads(line) for line in path.open()] if path.exists() else []


def append(path, row):
    with path.open("a") as f:
        f.write(json.dumps(row, ensure_ascii=False) + "\n")


def zone():
    return ZoneInfo(ZONE.read_text().strip() if ZONE.exists() else "America/Los_Angeles")


def meals():
    return {e["meal"]: e for e in rows(ESTIMATES)}


def describe(e):
    foods = ", ".join(f"{f['name']} {f['g']:g}g" for f in e["foods"])
    return f"{e['meal']}: {e['eaten']['at'][:16]} ({e['eaten']['level']}) {foods or 'nothing eaten'}"


def check_saved(ids):
    missing = set(ids) - {g["id"] for g in rows(GIVEN)}
    if missing:
        raise ValueError(f"not saved yet: {sorted(missing)}")


# Nutrition database

COLUMNS = "id, name, type, serving, nutrition_100g"


def food_row(r):
    nutrition, serving = json.loads(r[4] or "{}"), json.loads(r[3] or "{}")
    common, metric = serving.get("common") or {}, serving.get("metric") or {}
    return {
        "food_id": r[0],
        "name": r[1],
        "type": r[2],
        "per_100g": {k: round(nutrition.get(k) or 0, 1) for k in NUTRIENTS},
        "serving": f"{common.get('quantity')} {common.get('unit')} = {metric.get('quantity')} {metric.get('unit')}",
    }


def lookup(query):
    words = query.lower().split()
    if len(words) == 1 and words[0].isdigit() and len(words[0]) >= 8:
        found = db.execute(f"SELECT {COLUMNS} FROM foods WHERE ean_13 = ?", [words[0].zfill(13)])
    else:
        where = " AND ".join("lower(name || ' ' || coalesce(alternate_names, '')) LIKE ?" for _ in words)
        in_name = " AND ".join("lower(name) LIKE ?" for _ in words)
        found = db.execute(
            f"""SELECT {COLUMNS} FROM foods WHERE {where}
                ORDER BY CASE type WHEN 'everyday' THEN 0 WHEN 'restaurant' THEN 1
                         WHEN 'prepared' THEN 2 ELSE 3 END, ({in_name}) DESC, length(name)
                LIMIT 6""",
            [f"%{w}%" for w in words] * 2,
        )
    return [food_row(r) for r in found] or "nothing found; try fewer or plainer words"


# The log


def save(message_id, sent, words=None, photo=None):
    if any(g["id"] == message_id for g in rows(GIVEN)):
        return f"already saved as {message_id}"
    local = dt.datetime.fromisoformat(sent).astimezone(zone())
    row = {"id": message_id, "sent": sent, "words": words, "photo": None}
    if photo:
        kept = PHOTOS / f"{local:%Y-%m}" / f"{local:%Y-%m-%d_%H-%M}_{message_id}{Path(photo).suffix}"
        kept.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(photo, kept)
        row["photo"] = str(kept)
    append(GIVEN, row)
    return {
        "saved": message_id,
        "sent_local": local.isoformat(),
        "weekday": f"{local:%A}",
        "photo_moved_to": row["photo"],
        "recent_meals": [describe(e) for e in list(meals().values())[-6:]],
    }


def eaten(at, level):
    if level not in TIME_LEVELS:
        raise ValueError(f"eaten_level is one of {TIME_LEVELS}")
    if level == "day":
        dt.date.fromisoformat(at)
    elif dt.datetime.fromisoformat(at).tzinfo is None:
        raise ValueError("eaten_at needs its UTC offset")
    return {"at": at, "level": level}


def food(name, food_level, g, amount_level, food_id=None, per_100g=None, numbers_from="model"):
    if food_level not in LEVELS or amount_level not in LEVELS:
        raise ValueError(f"levels are {LEVELS}")
    if food_id:
        found = db.execute(f"SELECT {COLUMNS} FROM foods WHERE id = ?", [food_id]).fetchone()
        if not found:
            raise ValueError(f"unknown food_id {food_id}")
        per_100g, numbers_from = food_row(found)["per_100g"], f"opennutrition-2025.1/{food_id}"
    elif not per_100g:
        raise ValueError(f"{name}: give food_id or per_100g")
    return {
        "name": name,
        "food_level": food_level,
        "g": g,
        "amount_level": amount_level,
        **{k: round(per_100g[k] * g / 100, 1) for k in NUTRIENTS},
        "numbers_from": numbers_from,
        "by": MODEL,
    }


def numbers(f):
    """The food() arguments that give a logged food its nutrition again."""
    source, _, food_id = f["numbers_from"].partition("/")
    if source.startswith("opennutrition"):
        return {"food_id": food_id}
    return {"per_100g": {k: f[k] / f["g"] * 100 for k in NUTRIENTS}, "numbers_from": f["numbers_from"]}


def put(e):
    e["made"] = dt.datetime.now(dt.UTC).isoformat(timespec="seconds")
    append(ESTIMATES, e)
    return {
        "meal": e["meal"],
        "foods": [{"n": n, **{k: f[k] for k in ("name", "g", "calories")}} for n, f in enumerate(e["foods"], 1)],
        "total_g": round(sum(f["g"] for f in e["foods"])),
    }


def log_meal(message_ids, eaten_at, eaten_level, foods, note=None):
    check_saved(message_ids)
    # One message can hold several meals: the second is <id>-2.
    taken, meal, n = meals(), message_ids[0], 1
    while meal in taken:
        n += 1
        meal = f"{message_ids[0]}-{n}"
    return put({
        "meal": meal,
        "from": message_ids,
        "eaten": eaten(eaten_at, eaten_level),
        "foods": [food(**f) for f in foods],
        "note": note,
    })


def fix_meal(meal, message_ids, change=(), add=(), remove=(), eaten_at=None, eaten_level=None, note=None):
    check_saved(message_ids)
    if meal not in meals():
        raise ValueError(f"no meal {meal}; there are {list(meals())}")
    e = meals()[meal]
    for new in change:
        n = new.pop("n")
        if not 1 <= n <= len(e["foods"]):
            raise ValueError(f"no food {n} in {describe(e)}")
        old = e["foods"][n - 1]
        if "g" in new and "amount_level" not in new:
            raise ValueError("new grams need an amount_level")
        base = {k: old[k] for k in ("name", "food_level", "g", "amount_level")}
        if "food_id" not in new and "per_100g" not in new:
            if "name" in new:
                raise ValueError("a different food needs its own food_id or per_100g")
            base |= numbers(old)
        e["foods"][n - 1] = food(**{**base, **new})
    e["foods"] = [f for n, f in enumerate(e["foods"], 1) if n not in remove] + [food(**f) for f in add]
    e["from"] += [i for i in message_ids if i not in e["from"]]
    if eaten_at or eaten_level:
        e["eaten"] = eaten(eaten_at, eaten_level)
    e["note"] = note or e["note"]
    return put(e)


def show(date=None):
    words = {g["id"]: g["words"] for g in rows(GIVEN)}
    return [
        {
            "meal": e["meal"],
            "eaten": e["eaten"],
            "foods": [
                {"n": n, **{k: f[k] for k in ("name", "g", "amount_level", *NUTRIENTS)}}
                for n, f in enumerate(e["foods"], 1)
            ],
            "note": e["note"],
            "his_words": [words[i] for i in e["from"]],
        }
        for e in meals().values()
        if not date or e["eaten"]["at"].startswith(date)
    ]


def set_zone(zone):
    ZoneInfo(zone)
    ZONE.write_text(zone)
    return "ok, from the next message on"


# Tool descriptions

STR, NUM = {"type": "string"}, {"type": "number"}


def text(description):
    return {"type": "string", "description": description}


def array(items, **extra):
    return {"type": "array", "items": items, **extra}


def obj(properties, required=()):
    return {"type": "object", "properties": properties, "required": list(required)}


FOOD = {
    "name": STR,
    "food_level": {
        "enum": LEVELS,
        "description": "exact: specific product known. told: he said what it is. seen: from the photo. guess: neither",
    },
    "g": {"type": "number", "description": "grams he ate"},
    "amount_level": {
        "enum": LEVELS,
        "description": "exact: he gave grams, or printed. told: he gave a count or measure. seen: judged from the photo. guess: neither. Weakest link wins",
    },
    "food_id": text("from lookup"),
    "per_100g": obj(dict.fromkeys(NUTRIENTS, NUM), NUTRIENTS),
    "numbers_from": text("without food_id: label, web or model"),
}
FOODS = array(obj(FOOD, ["name", "food_level", "g", "amount_level"]))
MESSAGE_IDS = array(STR, description="every message this rests on")
EATEN = {
    "eaten_at": text("local time with offset, or just the date"),
    "eaten_level": {
        "enum": TIME_LEVELS,
        "description": "exact: he gave the clock time. about: he hinted. sent: nothing known, send time used. day: only the date",
    },
}
NOTE = text("anything you assumed")

TOOLS = {
    "save": (
        save,
        "Save one of his messages exactly as sent. Do this first. Returns its local time and the recent meals.",
        obj(
            {
                "message_id": STR,
                "sent": text("ts from the message"),
                "words": {"type": ["string", "null"], "description": "his exact text, or null when he sent only a photo"},
                "photo": {"type": ["string", "null"], "description": "image_path. If he sent a file, download it first and give its path. It is moved into the log"},
            },
            ["message_id", "sent", "words"],
        ),
    ),
    "lookup": (
        lookup,
        "Nutrition database search. Short plain names work best. Also takes a barcode number.",
        obj({"query": STR}, ["query"]),
    ),
    "log_meal": (
        log_meal,
        "Record a new meal. The tool does the arithmetic.",
        obj(
            {"message_ids": MESSAGE_IDS, **EATEN, "foods": FOODS, "note": NOTE},
            ["message_ids", "eaten_at", "eaten_level", "foods"],
        ),
    ),
    "fix_meal": (
        fix_meal,
        "Change a logged meal, whenever he says more about food already in the log. Foods you do not mention stay as they are; the old version is kept. Removing every food means it does not count.",
        obj(
            {
                "meal": STR,
                "message_ids": MESSAGE_IDS,
                "change": array(obj({"n": {"type": "integer", "description": "number of the food in the meal"}, **FOOD}, ["n"])),
                "add": FOODS,
                "remove": array({"type": "integer"}),
                **EATEN,
                "note": NOTE,
            },
            ["meal", "message_ids"],
        ),
    ),
    "show": (show, "What is logged: everything, or one local date (YYYY-MM-DD).", obj({"date": STR})),
    "set_zone": (set_zone, "Set the time zone he is in now, e.g. Europe/Berlin.", obj({"zone": STR}, ["zone"])),
}


def call(name, arguments):
    try:
        result, error = TOOLS[name][0](**arguments), False
    except Exception as e:
        result, error = f"error: {e}", True
    content = result if isinstance(result, str) else json.dumps(result, ensure_ascii=False)
    return {"content": [{"type": "text", "text": content}], "isError": error}


def answer(method, params):
    match method:
        case "initialize":
            return {
                "protocolVersion": params["protocolVersion"],
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "food", "version": "1"},
            }
        case "tools/list":
            return {"tools": [{"name": n, "description": d, "inputSchema": s} for n, (_, d, s) in TOOLS.items()]}
        case "tools/call":
            return call(params["name"], params.get("arguments") or {})
        case "ping":
            return {}


def main():
    DIR.mkdir(parents=True, exist_ok=True)
    for line in sys.stdin:
        message = json.loads(line)
        if "id" not in message:
            continue
        result = answer(message["method"], message.get("params"))
        reply = {"error": {"code": -32601, "message": "unknown method"}} if result is None else {"result": result}
        print(json.dumps({"jsonrpc": "2.0", "id": message["id"], **reply}), flush=True)


main()
