"""Build lancer-pilot-import/data/lancer-core.json from massif-press/lancer-data (GPL-3.0).

Keeps only what the importer needs: stats, bonuses, names, weapon profiles, tags and rules text.
Lore/flavour descriptions on frames and equipment are dropped.

    python3 build_core_data.py path/to/lancer-data/lib path/to/lancer-pilot-import/data/lancer-core.json
"""
import json, sys, os

src, out = sys.argv[1], sys.argv[2]
L = lambda n: json.load(open(os.path.join(src, n + ".json"), encoding="utf-8"))

def pick(d, keys):
    return {k: d[k] for k in keys if k in d and d[k] not in (None, "", [], {})}

ACTION_KEYS = ["name", "activation", "trigger", "detail", "frequency", "cost"]
def actions(lst):
    return [pick(a, ACTION_KEYS) for a in (lst or []) if isinstance(a, dict)]

def bonuses(lst):
    return [pick(b, ["id", "val", "replace"]) for b in (lst or []) if "val" in b]

def equip(d, extra):
    o = pick(d, ["id", "name", "source", "sp", "tags", "effect", "type", "mount", "damage", "range",
                 "on_hit", "on_crit", "on_attack", "profiles", "allowed_types", "skirmish", "barrage", "no_core_bonus"] + extra)
    if d.get("actions"): o["actions"] = actions(d["actions"])
    if d.get("bonuses"): o["bonuses"] = bonuses(d["bonuses"])
    if d.get("deployables"): o["deployables"] = [pick(x, ["name", "type", "size", "hp", "armor", "evasion", "edef", "heatcap", "speed", "save", "detail"]) for x in d["deployables"]]
    for p in o.get("profiles", []):
        for k in list(p):
            if k not in ("name", "damage", "range", "tags", "effect", "on_hit", "on_crit", "on_attack"):
                del p[k]
    return o

frames = []
for f in L("frames"):
    cs = f["core_system"]
    frames.append({
        "id": f["id"], "name": f["name"], "source": f["source"], "mechtype": f.get("mechtype", []),
        "mounts": f.get("mounts", []), "stats": f["stats"],
        "traits": [{**pick(t, ["name", "description", "use"]),
                    **({"bonuses": bonuses(t["bonuses"])} if t.get("bonuses") else {}),
                    **({"actions": actions(t["actions"])} if t.get("actions") else {})} for t in f.get("traits", [])],
        "core_system": {**pick(cs, ["name", "active_name", "active_effect", "passive_name", "passive_effect", "use", "activation", "deactivation"]),
                        **({"passive_bonuses": bonuses(cs["passive_bonuses"])} if cs.get("passive_bonuses") else {})},
    })

data = {
    "format": "ringbearer-pilot-import/core-1",
    "frames": frames,
    "weapons": [equip(w, ["cost"]) for w in L("weapons")],
    "systems": [equip(s, []) for s in L("systems")],
    "mods": [equip(m, ["added_tags", "added_damage", "added_range"]) for m in L("mods")],
    "core_bonuses": [{**pick(c, ["id", "name", "source", "effect"]), **({"bonuses": bonuses(c["bonuses"])} if c.get("bonuses") else {})} for c in L("core_bonuses")],
    "talents": [{"id": t["id"], "name": t["name"], "ranks": [{**pick(r, ["name", "description"]), **({"bonuses": bonuses(r["bonuses"])} if r.get("bonuses") else {})} for r in t["ranks"]]} for t in L("talents")],
    "skills": [pick(s, ["id", "name", "description"]) for s in L("skills")],
    "pilot_gear": [{**pick(g, ["id", "name", "type", "tags", "damage", "range", "effect", "description"]), **({"bonuses": bonuses(g["bonuses"])} if g.get("bonuses") else {})} for g in L("pilot_gear")],
    "tags": [pick(t, ["id", "name", "description", "hidden"]) for t in L("tags")],
}
os.makedirs(os.path.dirname(out), exist_ok=True)
json.dump(data, open(out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print(out, os.path.getsize(out), "bytes", {k: len(v) for k, v in data.items() if isinstance(v, list)})
