"""Regenerates the committed fixtures under scripts/validate/fixtures/.

The curves here use synthetic constants on purpose, so no fixture copies the
real content. After regenerating, refresh each fail fixture's expected.txt
with:  python3 scripts/validate/run.py --refresh-expected
and read the diff before committing it.

Usage: python3 scripts/validate/make_fixtures.py
"""
import json, math, os, sys
F = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures")
def rhu(x): return int(math.floor(x + 0.5))
def curve(ident, base=2000, ratio=1.04, end=5, power=2, rates=(0.71, 2.5, 6.7), xpd=5000, assumptions=None):
    c = dict(base=base, ratio=ratio, opening_end=end, opening_power=power)
    table, tot = [], 0
    for L in range(1, 100):
        cost = rhu(base * ratio ** (L - 1) * min(1.0, (L / end) ** power))
        table.append(dict(level=L, cost_to_next=cost, total_xp=tot)); tot += cost
    table.append(dict(level=100, cost_to_next=None, total_xp=tot))
    T = {r["level"]: r["total_xp"] for r in table}
    cps, el = [], 0.0
    for (a, b), m in zip(((1, 20), (20, 45), (45, 70)), rates):
        bx = T[b] - T[a]; days = bx / (xpd * m); el += days; tgt = 14 * len(cps) + 14
        cps.append(dict(level=b, total_xp=T[b], band="%d to %d" % (a, b), band_xp=bx,
            band_rate_multiplier=m, band_days_at_own_rate=round(days, 2), target_band_days=14,
            gap_days=round(days - 14, 2), elapsed_days=round(el, 2), target_elapsed_days=tgt,
            gap_elapsed_days=round(el - tgt, 2),
            elapsed_days_if_held_at_reference_rate=round(T[b] / xpd, 1)))
    return {
        "schema": "tuning.xp_curve/1", "id": ident, "revision": 1,
        "source": "Validator fixture. Not game content.",
        "applies_to": "Validator fixture.",
        "assumptions": assumptions or {"_note": "Fixture values.", "CHECKINS_PER_DAY": 3},
        "formula": {"shape": "fixture hybrid", "level_cost": "cost(L) = round_half_up(base * ratio^(L-1) * min(1, (L/opening_end)^opening_power))",
                    "total_xp": "sum of cost(k) for k < L", "join": "fixture", "constants": c,
                    "derived": True, "_derivation": "Fixture constants, chosen to differ from the real curve."},
        "reference_action": {"id": ident + "_ref", "action": "fixture action", "skill": "smithing",
                             "xp": 10, "seconds_per_action": 60, "purpose": "Fixture.", "derived": True},
        "band_checkpoints": {"main_skill_xp_per_day_at_reference_rate": xpd, "checkpoints": cps},
        "band_xp_rate_targets": {"band_1_to_20": rates[0], "band_20_to_45": rates[1], "band_45_to_70": rates[2]},
        "day2_check": {"noncombat_xp_each": 1, "noncombat_level_each": 1, "main_combat_xp": 1, "main_combat_level": 1,
                       "other_combat_xp_each": 1, "other_combat_level_each": 1, "untouched_skills_at_level_1": 6,
                       "total_level_at_48h": 16, "passes_50": False},
        "day7_check": {"main_combat_level_at_day_7": 5.0, "gap_levels": -7.0},
        "table": table,
    }
def row(ident, path, pointer=None, result="pass", waiver=None, revision=1, kind="tuning"):
    return {"id": ident, "type": kind, "path": path, "status": "drafted", "drafted_by": "draftsman",
            "model": None, "patch": None, "revision": revision, "work_order": "docs/work-orders/002-validators.md",
            "pointer": pointer,
            "validators": {"result": result, "run": "2026-10-21T22:00:00Z" if result in ("pass", "fail") else None,
                           "checks": ["schema", "provenance"] if result in ("pass", "fail") else None, "waiver": waiver},
            "review": None, "approved_by": None, "approved_at": None,
            "history": [{"at": "2026-10-21T22:00:00Z", "status": "drafted", "by": "draftsman"}],
            "retirement": None}
RETIRED_AT = "2026-10-24T12:00:00Z"
def retired(r, reason="Fixture: replaced by a new id.", by="jeremy"):
    """Row r moved to "retired" on Jeremy's word, with its retirement recorded."""
    r = dict(r, status="retired", retirement={"at": RETIRED_AT, "by": by, "reason": reason})
    r["history"] = r["history"] + [{"at": RETIRED_AT, "status": "retired", "by": by}]
    return r
def put(rel, obj):
    p = os.path.join(F, rel); os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w") as fh:
        if isinstance(obj, str): fh.write(obj)
        else: json.dump(obj, fh, indent=1); fh.write("\n")
W = {"by": "docs/work-orders/001-xp-curve.md", "reason": "Fixture waiver."}
CP = "content/tuning/curve.json"

# ---- schema
put("schema/pass/" + CP, curve("fixture.pass.xp_curve"))
put("schema/pass/content/provenance.json", {"schema": "provenance/3", "rows": [
    row("fixture.pass.xp_curve", CP), row("fixture.pass.xp_curve_ref", CP, "/reference_action")]})
put("schema/fail/content/tuning/broken.json", "{ \"schema\": \"tuning.xp_curve/1\", \n")
put("schema/fail/content/tuning/no-schema.json", {"id": "fixture.fail.no_schema"})
put("schema/fail/content/tuning/old.json", {"schema": "tuning.xp_curve/0", "id": "fixture.fail.old"})
put("schema/fail/content/tuning/unknown.json", {"schema": "monster/9", "id": "fixture.fail.unknown", "parts": [{"id": 7}]})
s = curve("fixture.fail.shape"); s["status"] = "drafted"; s["validators"] = "none"
s["formula"]["BASE"] = s["formula"]["constants"].pop("base")
put("schema/fail/content/tuning/shape.json", s)
d = curve("fixture.fail.shape"); d["reference_action"]["id"] = "fixture.fail.old"
put("schema/fail/content/tuning/dupe.json", d)
put("schema/fail/content/provenance.json", "{ \"schema\": \"provenance/3\", \"rows\": [ \n")

# ---- provenance
put("provenance/pass/" + CP, curve("fixture.pass.xp_curve"))
put("provenance/pass/content/provenance.json", {"schema": "provenance/3", "rows": [
    row("fixture.pass.xp_curve", CP, result="waived", waiver=W),
    row("fixture.pass.xp_curve_ref", CP, "/reference_action")]})
put("provenance/fail/" + CP, curve("fixture.fail.curve"))
put("provenance/fail/content/tuning/orphan.json", {"schema": "tuning.xp_curve/1", "id": "fixture.fail.orphan", "revision": 1})
put("provenance/fail/content/tuning/twice.json", {"schema": "tuning.xp_curve/1", "id": "fixture.fail.twice", "revision": 1})
put("provenance/fail/content/provenance.json", {"schema": "provenance/3", "rows": [
    row("fixture.fail.curve", CP, result="skipped"),
    row("fixture.fail.curve_ref", CP, "/nowhere", result="waived"),
    row("fixture.fail.twice", "content/tuning/twice.json", result="pass", waiver=W),
    row("fixture.fail.twice", "content/tuning/twice.json"),
    row("fixture.fail.ghost", "content/tuning/missing.json"),
    row("fixture.fail.revised", "content/tuning/revised.json", revision=2),
    row("fixture.fail.revised_part", "content/tuning/revised.json", "/part", revision=3),
    dict(row("fixture.fail.newline_run", CP, "/formula"),
         validators={"result": "pass", "run": "2026-10-21T22:00:00Z\n", "checks": ["schema"], "waiver": None})]})
put("provenance/fail/content/tuning/revised.json", {"schema": "tuning.xp_curve/1", "id": "fixture.fail.revised",
    "revision": 3, "part": {"id": "fixture.fail.revised_part", "revision": 5}})

# ---- xp_curve
put("xp_curve/pass/" + CP, curve("fixture.pass.xp_curve"))
X = "xp_curve/fail/content/tuning/"
put(X + "old.json", {"schema": "tuning.xp_curve/0", "id": "fixture.fail.old"})
s = curve("fixture.fail.shape"); del s["table"]; put(X + "shape.json", s)
g = curve("fixture.fail.gaps"); g["table"] = [r for r in g["table"] if r["level"] != 45]; g["table"][0]["total_xp"] = 5
put(X + "gaps.json", g)
put(X + "falls.json", curve("fixture.fail.falls", ratio=0.99, rates=(0.5, 0.5, 0.5)))
t = curve("fixture.fail.sum"); t["table"][29]["total_xp"] = t["table"][28]["total_xp"]; t["table"][99]["cost_to_next"] = 5
put(X + "sum.json", t)
r = curve("fixture.fail.recompute"); r["formula"]["constants"]["base"] = 2001; put(X + "recompute.json", r)
c = curve("fixture.fail.checkpoint"); cp = c["band_checkpoints"]["checkpoints"]
cp[0]["band_days_at_own_rate"] = 99.0; cp[0]["band_rate_multiplier"] = 2.0; cp[1]["band"] = "21 to 45"; cp[1]["total_xp"] = 1; c["band_xp_rate_targets"]["band_70_to_100"] = 9.0
del cp[2]; put(X + "checkpoint.json", c)
put(X + "slow.json", curve("fixture.fail.slow", rates=(0.5, 2.5, 6.7)))
put(X + "fast.json", curve("fixture.fail.fast", rates=(10.0, 30.0, 80.0)))

# ---- work order 003: items and actions
# Fixture item and action files. Zone "global" (a permitted zone) with names
# prefixed fixture_, so no fixture copies real content. Numbers are synthetic and set against the fixture curve above.
def items(*entries, schema="item/1"):
    return {"schema": schema, "items": [dict(id=i, name=n, flavour=f) for i, n, f in entries]}
def act(ident, skill, level, seconds, xp, inputs=(), outputs=()):
    return dict(id=ident, skill=skill, level_required=level, seconds=seconds, xp=xp,
                inputs=[dict(item=i, qty=q) for i, q in inputs],
                outputs=[dict(item=i, qty=q) for i, q in outputs])
def actions(*entries, schema="action/1"):
    return {"schema": schema, "actions": list(entries)}
ORE, INGOT = "item.global.fixture_copper_ore", "item.global.fixture_brass_ingot"
GOOD_ITEMS = items((ORE, "Copper Ore", "Fixture ore, dug for a validator."),
                   (INGOT, "Brass Ingot", "Fixture ingot, smelted for a validator."))
GOOD_ACTIONS = actions(act("action.global.fixture_dig_ore", "prospecting", 1, 54, 10, outputs=[(ORE, 1)]),
                       act("action.global.fixture_smelt_ingot", "smithing", 1, 54, 10, [(ORE, 2)], [(INGOT, 1)]))
IP, AP = "content/items/fixture.json", "content/actions/fixture.json"

# schema: item/1 and action/1 accepted where they belong, refused elsewhere.
put("schema/pass/" + IP, GOOD_ITEMS)
put("schema/pass/" + AP, GOOD_ACTIONS)
S = "schema/fail/content/"
put(S + "items/bad.json", {"schema": "item/1", "price": 5, "items": [
    dict(id="items.fixture.bad_prefix", name="Bad Prefix", flavour="Fine."),
    dict(id="item.global.fixture_long_flavour", name="Long Flavour",
         flavour="one two three four five six seven eight nine ten eleven twelve thirteen "
                 "fourteen fifteen sixteen seventeen eighteen nineteen twenty twentyone"),
    dict(id="item.global.fixture_two_lines", name="Two Lines", flavour="First line.\nSecond line."),
    dict(id="item.global.fixture_trailing_newline", name="Trailing\n", flavour="Ends in a newline.\n"),
    dict(id="item.global.fixture_no_name", flavour="No name.", stats={"hp": 1}),
    dict(id="item.fixture.unknown_zone", name="Unknown Zone", flavour="Zone not on the list.")]})
put(S + "actions/bad.json", {"schema": "action/1", "actions": [
    act("action.global.fixture_bad_skill", "alchemy", 1, 10, 1),
    act("action.global.fixture_dashed_skill", "tea-blending", 1, 10, 1),
    act("action.global.fixture_level_zero", "smithing", 0, 10, 1),
    act("action.global.fixture_level_high", "smithing", 101, 10, 1),
    act("action.global.fixture_level_fraction", "smithing", 2.5, 10, 1),
    act("action.global.fixture_no_time", "smithing", 1, 0, 1),
    act("action.global.fixture_negative_xp", "smithing", 1, 10, -1),
    act("action.global.fixture_zero_qty", "smithing", 1, 10, 1, [(ORE, 0)]),
    act("action.global.fixture_bad_ref", "smithing", 1, 10, 1, outputs=[("action.global.fixture_bad_skill", 1)]),
    act("action.global.fixture_combat", "melee", 1, 10, 1),
    act("action.global.fixture_combat_2", "aetherics", 1, 10, 1),
    act("action.foundry.fixture_unknown_zone", "smithing", 1, 10, 1, [("item.foundry.fixture_ore", 1)]),
    dict(id="action.Fixture.bad_id", skill="smithing", level_required=1, seconds=10, xp=1,
         inputs=[{"item": ORE}], outputs=None, crowns=3)]})
put(S + "actions/misplaced.json", items(("item.global.fixture_misplaced", "Misplaced", "Item file in the actions directory.")))
put(S + "tuning/stray.json", actions(act("action.global.fixture_stray", "smithing", 1, 10, 1)))

# provenance: item and action rows with pointers pass; an item with no row fails.
put("provenance/pass/" + IP, GOOD_ITEMS)
put("provenance/pass/" + AP, GOOD_ACTIONS)
put("provenance/pass/content/provenance.json", {"schema": "provenance/3", "rows": [
    row("fixture.pass.xp_curve", CP, result="waived", waiver=W),
    row("fixture.pass.xp_curve_ref", CP, "/reference_action"),
    row(ORE, IP, "/items/0", revision=None, kind="item"),
    row(INGOT, IP, "/items/1", revision=None, kind="item"),
    row("action.global.fixture_dig_ore", AP, "/actions/0", revision=None, kind="action"),
    row("action.global.fixture_smelt_ingot", AP, "/actions/1", revision=None, kind="action")]})
put("provenance/fail/content/items/orphan.json",
    items(("item.global.fixture_orphan", "Orphan", "An item with no register row.")))

# references: every named item exists under content/items/.
put("references/pass/" + IP, GOOD_ITEMS)
put("references/pass/" + AP, GOOD_ACTIONS)
R = "references/fail/content/"
put(R + "items/fixture.json", GOOD_ITEMS)
put(R + "tuning/stray-items.json", items(("item.global.fixture_stray", "Stray", "Defined outside content/items/.")))
put(R + "actions/fixture.json", actions(
    act("action.global.fixture_ok", "smithing", 1, 54, 10, [(ORE, 2)], [(INGOT, 1)]),
    act("action.global.fixture_ghost_input", "smithing", 1, 54, 10, [("item.global.fixture_ghost", 1)], [(INGOT, 1)]),
    act("action.global.fixture_stray_output", "tinkering", 1, 54, 10, [(INGOT, 1)], [("item.global.fixture_stray", 1)]),
    act("action.global.fixture_action_as_item", "tinkering", 1, 54, 10, [("action.global.fixture_ok", 1)])))

# pacing: fixture curve (band XP 49,482 / 175,485 / 467,809) with fixture
# assumptions of 10 h a day at a 0.5 share, so 5 band-skill hours a day,
# deliberately not the real curve's 12 x 0.70.
PA = {"_note": "Fixture values.", "BAND_SKILL_QUEUE_HOURS_PER_DAY": 10, "MAIN_COMBAT_SKILL_SHARE": 0.5}
PC = curve("fixture.pacing.curve", assumptions=PA)
put("pacing/pass/" + CP, PC)
put("pacing/pass/" + AP, actions(
    # smithing: band 1 climbs from slightly under to over the reference, band 2
    # has its own action at level 20, band 3 has none (NOTE).
    act("action.global.fixture_smelt_a", "smithing", 1, 54, 9.5),
    act("action.global.fixture_smelt_b", "smithing", 12, 54, 11.5),
    act("action.global.fixture_smelt_c", "smithing", 20, 54, 37.6),
    # prospecting: one level-1 action across band 1.
    act("action.global.fixture_dig_a", "prospecting", 1, 60, 11.8)))
put("pacing/fail/" + CP, PC)
put("pacing/fail/" + AP, actions(
    act("action.global.fixture_slow", "smithing", 1, 54, 5),                 # about 28 days
    act("action.global.fixture_fast", "tinkering", 1, 54, 30),               # about 5 days
    act("action.global.fixture_late_start", "tailoring", 3, 54, 10),         # band 1: WARN
    act("action.global.fixture_cook_a", "cooking", 1, 54, 10.6),             # band 1 passes
    act("action.global.fixture_cook_b", "cooking", 30, 54, 50)))             # band 2 too slow: 20-29 on cook_a
put("pacing/fail/content/actions/broken.json", actions(act("action.global.fixture_broken", "smithing", 0, 54, 10)))
put("pacing/fail/content/actions/future.json", actions(act("action.global.fixture_future", "smithing", 1, 54, 10), schema="action/2"))
put("pacing/fail-no-curve/" + AP, actions(act("action.global.fixture_no_curve", "smithing", 1, 54, 10)))
put("pacing/fail-assumptions/" + CP, curve("fixture.pacing.curve",
    assumptions={"_note": "Fixture values.", "BAND_SKILL_QUEUE_HOURS_PER_DAY": 0}))
put("pacing/fail-assumptions/" + AP, actions(act("action.global.fixture_no_rate", "smithing", 1, 54, 10)))
put("pacing/fail-many-curves/" + CP, PC)
put("pacing/fail-many-curves/content/tuning/curve-2.json", curve("fixture.pacing.curve_2", assumptions=PA))
put("pacing/fail-many-curves/" + AP, actions(act("action.global.fixture_two_curves", "smithing", 1, 54, 10)))

# Q8: "$" means end of string (ECMA-262), so a trailing newline is refused.
n = curve("fixture.fail.newline\n"); n["reference_action"]["id"] = "fixture.fail.newline_ref"
put("schema/fail/content/tuning/newline.json", n)

# ---- work order 005: monsters and combat pacing
# Zone "global" with names prefixed fixture_, so no fixture copies real
# content. Numbers are synthetic and set against the fixture pacing curve PC
# (5 band-skill hours a day, reference 600 XP/h).
def mon(ident, level, xp, seconds, boss=False, weakness="melee", name=None, flavour="Fixture monster, kept for a validator."):
    return dict(id=ident, name=name or ident.rsplit(".", 1)[1].replace("_", " ").title(), flavour=flavour,
                level=level, boss=boss, weakness=weakness, xp=xp, seconds_per_kill=seconds)
def monsters(*entries, schema="monster/1"):
    return {"schema": schema, "monsters": list(entries)}
MP = "content/monsters/fixture.json"

# schema: monster/1 accepted under content/monsters/, refused elsewhere.
put("schema/pass/" + MP, monsters(
    mon("monster.global.fixture_rat", 1, 6, 36),
    mon("monster.global.fixture_gull", 8, 8, 36, weakness="marksmanship"),
    mon("monster.global.fixture_jaw", 15, 400, 300, boss=True, weakness="aetherics")))
put(S + "monsters/bad.json", {"schema": "monster/1", "drops": [], "monsters": [
    mon("monsters.global.fixture_bad_prefix", 1, 1, 10),
    mon("monster.foundry.fixture_unknown_zone", 1, 1, 10),
    mon("monster.global.fixture_long_flavour", 1, 1, 10,
        flavour="one two three four five six seven eight nine ten eleven twelve thirteen "
                "fourteen fifteen sixteen seventeen eighteen nineteen twenty twentyone"),
    mon("monster.global.fixture_two_lines", 1, 1, 10, flavour="First line.\nSecond line."),
    mon("monster.global.fixture_level_zero", 0, 1, 10),
    mon("monster.global.fixture_level_high", 101, 1, 10),
    mon("monster.global.fixture_level_fraction", 2.5, 1, 10),
    mon("monster.global.fixture_boss_string", 1, 1, 10, boss="yes"),
    mon("monster.global.fixture_bad_weakness", 1, 1, 10, weakness="pressure"),
    mon("monster.global.fixture_capital_weakness", 1, 1, 10, weakness="Melee"),
    mon("monster.global.fixture_zero_xp", 1, 0, 10),
    mon("monster.global.fixture_negative_time", 1, 1, -5),
    dict(mon("monster.global.fixture_hit_points", 1, 1, 10), hp=12),
    {k: v for k, v in mon("monster.global.fixture_no_time", 1, 1, 10).items() if k != "seconds_per_kill"}]})
put(S + "monsters/misplaced.json", items(("item.global.fixture_misplaced_in_monsters", "Misplaced", "Item file in the monsters directory.")))
put(S + "tuning/stray-monsters.json", monsters(mon("monster.global.fixture_stray", 1, 1, 10)))

# pacing pass: band 1 climbs from slightly under the reference (600 XP/h) to
# slightly over; band 2 has its own monster at level 20; band 3 has none
# (NOTE). The level-1 boss pays far more per hour than anything else: if
# bosses counted, band 1 would be about 2 days and fail.
put("pacing/pass/" + MP, monsters(
    mon("monster.global.fixture_rat", 1, 5.5, 36),
    mon("monster.global.fixture_big_rat", 8, 7.5, 36, weakness="marksmanship"),
    mon("monster.global.fixture_wraith", 20, 25, 36, weakness="aetherics"),
    mon("monster.global.fixture_rat_king", 1, 500, 60, boss=True)))
# pacing fail-combat: band 1 is WARN (no non-boss monster at level 1; the
# level-1 boss does not cover it); band 2 runs on the level-2 monster until 25
# and is far too slow, and a fast level-20 boss does not rescue it; a file of
# monster/2 and a file that does not match monster/1 are not-checkable.
FC = "pacing/fail-combat/"
put(FC + CP, PC)
put(FC + MP, monsters(
    mon("monster.global.fixture_late_rat", 2, 6, 36),
    mon("monster.global.fixture_slow_wraith", 25, 10, 36, weakness="aetherics"),
    mon("monster.global.fixture_first_boss", 1, 500, 60, boss=True),
    mon("monster.global.fixture_fast_boss", 20, 5000, 60, boss=True)))
put(FC + "content/monsters/future.json", monsters(mon("monster.global.fixture_future", 1, 10, 36), schema="monster/2"))
put(FC + "content/monsters/broken.json", monsters(mon("monster.global.fixture_broken", 0, 10, 36)))

# ---- work order 007: drops, zone economy, Ledger Pages, Crown faucet
# (with Jeremy's answers to its Q1, Q6, Q7, Q8, Q11 and Q12).
# Ledger Page fixtures use thunderhead and cinderworks, since the rules skip
# "global"; every name is prefixed fixture_, so no fixture copies real
# content. Numbers are synthetic; the faucet figures are set against the
# fixture pacing curve PC (10 combat hours a day, deliberately not the real 12).
def table(monster, cmin, cmax, entries=(), first_kill=()):
    return dict(monster=monster, crowns=dict(min=cmin, max=cmax),
                entries=[dict(item=i, chance=c, qty_min=a, qty_max=b) for i, c, a, b in entries],
                first_kill=list(first_kill))
def drops(ident, *tables, pity=(), schema="drops/1"):
    return {"schema": schema, "id": ident, "tables": list(tables),
            "zone_pity": [dict(item=i, kills=k) for i, k in pity]}
def econ(zone, rows, schema="tuning.economy/1", ident=None):
    return {"schema": schema, "id": ident or "tuning.%s.economy" % zone, "zone": zone,
            "items": {i: dict(bound=b, collector_price=p, collector_weekly_cap=c) for i, b, p, c in rows},
            "anchors": {"_note": "Fixture values, not game content."}}
DP = "content/drops/fixture.json"
TEP, GEP = "content/tuning/economy-thunderhead.json", "content/tuning/economy-global.json"
PAGE = ["item.thunderhead.fixture_ledger_page_%d" % n for n in range(1, 6)]
GPAGE = "item.global.fixture_ledger_page_free"
MEMO = "item.thunderhead.fixture_harpy_memo"
CLEAVER = "item.thunderhead.fixture_rat_king_cleaver"
RAT, BIG, WRAITH, MOTH, KING = ("monster.thunderhead.fixture_rat", "monster.thunderhead.fixture_big_rat",
    "monster.thunderhead.fixture_wraith", "monster.thunderhead.fixture_moth", "monster.thunderhead.fixture_rat_king")
GRUB = "monster.global.fixture_grub"
LEDGER_ITEMS = items(*([(ORE, "Copper Ore", "Fixture ore, dug for a validator."),
                        (INGOT, "Brass Ingot", "Fixture ingot, smelted for a validator."),
                        (MEMO, "Harpy Memo", "Fixture curio, chewed for a validator."),
                        (CLEAVER, "Rat King Cleaver", "Fixture boss drop, kept for a validator."),
                        (GPAGE, "Free Page", "Fixture page in the global zone, which the page rules skip.")]
                       + [(p, "Ledger Page %d" % n, "Fixture page, torn for a validator.")
                          for n, p in enumerate(PAGE, 1)]))
LEDGER_MONSTER_LIST = [
    mon(RAT, 1, 5.5, 36), mon(BIG, 8, 7.5, 36, weakness="marksmanship"),
    mon(WRAITH, 20, 25, 36, weakness="aetherics"), mon(MOTH, 30, 40, 36),
    mon(KING, 1, 500, 60, boss=True), mon(GRUB, 50, 1, 3600)]
LEDGER_MONSTERS = monsters(*LEDGER_MONSTER_LIST)
# Faucet (100 kills an hour each, 70 combat hours a week): rat 3 Crowns a kill,
# 300/h, 21,000/week, levels 1-7; big rat 5.5, 550/h, 38,500/week, levels
# 8-19; wraith 10, 1,000/h, 70,000/week, levels 20-29; moth has no table,
# levels 30-44; the global grub (level 50, 1 XP an hour) puts band 45 to 70
# in the report, but the moth still pays more XP an hour, so the moth is the
# pick there too (as in pacing) and the band reads "no drop table". Bosses,
# each on its own line: the rat king 65 Crowns per winning attempt (50 to
# 80), the global grub king 9. Collectors (thunderhead): 40 x 5 +
# 12 x 10 = 320; global: 3 x 50 = 150.
LEDGER_TABLES = [
    table(RAT, 2, 4, [(ORE, 0.5, 1, 2), (PAGE[0], 0.002, 1, 1), (PAGE[1], 0.002, 1, 1)]),
    table(BIG, 4, 7, [(PAGE[2], 0.002, 1, 1), (MEMO, 0.05, 1, 1)]),
    table(WRAITH, 10, 10, [(PAGE[3], 0.001, 1, 1)]),
    # The boss's signature item sits in first_kill beside its one page and
    # also in its entries; this passes.
    table(KING, 50, 80, [(INGOT, 1.0, 1, 3), (CLEAVER, 0.05, 1, 1)], first_kill=[CLEAVER, PAGE[4]])]
# Ordered, on one shared zone timer (GDD section 5, revised): page 3 first,
# then 1, 2, 4. Page 4 sits exactly on the 1,000-kill limit.
LEDGER_PITY = [(PAGE[2], 600), (PAGE[0], 800), (PAGE[1], 900), (PAGE[3], 1000)]
LEDGER_DROPS = drops("drops.thunderhead.fixture", *LEDGER_TABLES, pity=LEDGER_PITY)
# global: the page rules do not apply, so an unbound global page that drops
# from two tables with no pity passes.
GLOBAL_DROPS = drops("drops.global.fixture",
    table(GRUB, 2, 2, [(GPAGE, 0.5, 1, 1)]),
    table("monster.global.fixture_grub_king", 9, 9, [(GPAGE, 1.0, 1, 1)], first_kill=[GPAGE]))
GLOBAL_MONSTER = mon("monster.global.fixture_grub_king", 60, 1, 3600, boss=True)
LEDGER_ECON = econ("thunderhead", [(p, True, None, None) for p in PAGE]
                   + [(MEMO, False, 40, 5), (ORE, False, None, None), (INGOT, False, 12, 10)])
# Q12: an "id" in anchors is not a content id, so this one, which repeats an
# item id, is neither a duplicate nor an id the register must hold.
GLOBAL_ECON = econ("global", [(ORE, False, 3, 50)])
GLOBAL_ECON["anchors"] = {"_note": "Fixture values.", "example": {"id": ORE}}

# schema: drops/1 under content/drops/, tuning.economy/1 under content/tuning/.
put("schema/pass/" + DP, drops("drops.global.fixture",
    table("monster.global.fixture_rat", 0, 3, [(ORE, 1, 1, 2), (INGOT, 0.01, 1, 1)]),
    table("monster.global.fixture_jaw", 40, 40, first_kill=[INGOT]), pity=[(INGOT, 200)]))
put("schema/pass/" + GEP, GLOBAL_ECON)
bad = drops("drop.global.fixture_bad",
    table("monsters.global.fixture_bad_prefix", -1, 2.5),
    table("monster.global.fixture_rat", 0, 1, [(ORE, 0, 0, 1), (INGOT, 1.5, 1, 1.5), ("action.global.fixture_x", 0.5, 1, 1)],
          first_kill=[7]),
    {"monster": "monster.global.fixture_no_max", "crowns": {"min": 0}, "entries": [], "first_kill": [],
     "pity": [{"item": ORE, "kills": 10}]}, pity=[(ORE, 0)])
put(S + "drops/bad.json", bad)
put(S + "drops/no-id.json", {"schema": "drops/1", "tables": []})
put(S + "tuning/economy-bad.json", {"schema": "tuning.economy/1", "id": "tuning.foundry.economy", "zone": "foundry",
    "price_list": [], "items": {
    ORE: dict(bound="yes", collector_price=0, collector_weekly_cap=2.5),
    INGOT: dict(bound=False, collector_price=None)}})
put(S + "tuning/economy-no-id.json", {"schema": "tuning.economy/1", "zone": "global", "items": {}, "anchors": {}})
# Q12 is narrow: "anchors" in any other schema is not exempt, so this id
# duplicates the curve's.
put(S + "tuning/anchored.json", {"schema": "monster/9", "anchors": {"id": "fixture.fail.old"}})
put(S + "tuning/stray-drops.json", drops("drops.global.fixture_stray", table("monster.global.fixture_stray_drop", 0, 0)))
put(S + "drops/misplaced.json", items(("item.global.fixture_misplaced_in_drops", "Misplaced", "Item file in the drops directory.")))
put(S + "actions/stray-economy.json", econ("global", [(ORE, False, None, None)], ident="tuning.global.economy_stray"))

# provenance: drop and economy files carry ids the register must hold; an id
# inside an economy file's anchors does not need a row.
put("provenance/pass/" + DP, drops("drops.global.fixture", table("monster.global.fixture_rat", 1, 1)))
put("provenance/pass/" + GEP, GLOBAL_ECON)
put("provenance/pass/content/provenance.json", {"schema": "provenance/3", "rows": [
    row("fixture.pass.xp_curve", CP, result="waived", waiver=W),
    row("fixture.pass.xp_curve_ref", CP, "/reference_action"),
    row(ORE, IP, "/items/0", revision=None, kind="item"),
    row(INGOT, IP, "/items/1", revision=None, kind="item"),
    row("action.global.fixture_dig_ore", AP, "/actions/0", revision=None, kind="action"),
    row("action.global.fixture_smelt_ingot", AP, "/actions/1", revision=None, kind="action"),
    row("drops.global.fixture", DP, revision=None, kind="drops"),
    row("tuning.global.economy", GEP, revision=None)]})
put("provenance/fail/" + DP, drops("drops.global.fixture_orphan", table("monster.global.fixture_rat", 1, 1)))
put("provenance/fail/" + GEP, econ("global", []))

# references: drop tables and zone_pity name monsters and items that exist;
# economy files name items that exist.
put("references/pass/" + MP, LEDGER_MONSTERS)
put("references/pass/" + DP, drops("drops.thunderhead.fixture", table(RAT, 1, 2, [(ORE, 0.5, 1, 1)]),
                                   table(KING, 9, 9, first_kill=[INGOT]), pity=[(ORE, 10)]))
put("references/pass/" + TEP, econ("thunderhead", [(ORE, False, 2, 10), (INGOT, False, None, None)]))
put(R + "monsters/fixture.json", LEDGER_MONSTERS)
put(R + "drops/fixture.json", drops("drops.thunderhead.fixture",
    table(RAT, 1, 2, [(ORE, 0.5, 1, 1)]),
    table("monster.thunderhead.fixture_ghost_monster", 1, 2),
    table("monster.global.fixture_stray_monster", 1, 2),
    table(BIG, 1, 2, [("item.thunderhead.fixture_ghost_entry", 0.5, 1, 1)]),
    table(KING, 9, 9, first_kill=["item.thunderhead.fixture_ghost_first", INGOT]),
    pity=[("item.thunderhead.fixture_ghost_pity", 10)]))
put(R + "tuning/stray-monsters.json", monsters(mon("monster.global.fixture_stray_monster", 1, 1, 10)))
put(R + "tuning/economy-thunderhead.json", econ("thunderhead", [(ORE, False, 2, 10),
    ("item.thunderhead.fixture_ghost_priced", False, 3, 1), (RAT, False, None, None)]))

# drops pass: thunderhead keeps every rule; global breaks the page rules,
# which do not apply to it. The faucet NOTE lines are pinned in
# expected-notes.txt.
put("drops/pass/" + CP, PC)
put("drops/pass/" + IP, LEDGER_ITEMS)
put("drops/pass/" + MP, monsters(*(LEDGER_MONSTER_LIST + [GLOBAL_MONSTER])))
put("drops/pass/" + DP, LEDGER_DROPS)
put("drops/pass/content/drops/global.json", GLOBAL_DROPS)
put("drops/pass/" + TEP, LEDGER_ECON)
put("drops/pass/" + GEP, GLOBAL_ECON)
# Created empty once; run.py --refresh-expected fills it. Never overwritten
# here, so regenerating keeps the pinned figures for the diff to show.
if not os.path.exists(os.path.join(F, "drops/pass/expected-notes.txt")):
    put("drops/pass/expected-notes.txt", "")

# drops fail: the drop-table, zone_pity and economy rules, on top of a zone
# that keeps the Ledger Page rules, plus files that are not checkable.
DF = "drops/fail/"
CRAB = "monster.thunderhead.fixture_crab"
put(DF + CP, PC)
put(DF + IP, LEDGER_ITEMS)
put(DF + MP, monsters(*(LEDGER_MONSTER_LIST + [mon(CRAB, 3, 6, 36)])))
put(DF + DP, drops("drops.thunderhead.fixture", *(LEDGER_TABLES + [
    table(CRAB, 5, 2, [(ORE, 0.5, 3, 1)], first_kill=[INGOT])]),
    # INGOT drops only from the boss; MEMO from no table in this file.
    pity=LEDGER_PITY + [(INGOT, 50)]))
put(DF + "content/drops/dupe.json", drops("drops.thunderhead.fixture_dupe", table(RAT, 1, 1, [(MEMO, 0.1, 1, 1)]),
                                         pity=[(MEMO, 20), (ORE, 20)]))
put(DF + "content/drops/future.json", drops("drops.global.fixture_future", table("monster.global.fixture_future", 1, 1), schema="drops/2"))
put(DF + "content/drops/broken.json", drops("drops.global.fixture_broken", table("monster.global.fixture_broken", 1, 1, [(ORE, 0, 1, 1)])))
put(DF + TEP, econ("thunderhead", [(p, True, None, None) for p in PAGE]
                  + [(MEMO, False, 40, None), (ORE, True, 5, 5), (INGOT, False, None, 10)]))
put(DF + "content/tuning/economy-thunderhead-2.json", econ("thunderhead", [], ident="tuning.cinderworks.economy"))
b = econ("cinderworks", []); del b["anchors"]
put(DF + "content/tuning/economy-broken.json", b)

# drops fail-ledger: every Ledger Page rule broken, across thunderhead,
# cinderworks and rustmoor (fixture names only).
DL = "drops/fail-ledger/"
T = ["item.thunderhead.fixture_ledger_page_t%d" % n for n in range(1, 8)]
LOOSE = "item.thunderhead.fixture_ledger_page_loose"
C = ["item.cinderworks.fixture_ledger_page_c%d" % n for n in range(1, 6)]
HARPY, GULL, BARON = ("monster.thunderhead.fixture_harpy", "monster.thunderhead.fixture_gull",
                      "monster.thunderhead.fixture_baron")
SOOT, BELLOWS = "monster.cinderworks.fixture_soot", "monster.cinderworks.fixture_bellows"
SCRAP = "monster.rustmoor.fixture_scrap_rat"
put(DL + IP, items(*[(p, "Page", "Fixture page, torn for a validator.") for p in T + [LOOSE] + C]))
put(DL + MP, monsters(mon(HARPY, 45, 90, 36), mon(GULL, 50, 90, 36), mon(BARON, 60, 900, 60, boss=True),
                      mon(SOOT, 20, 25, 36), mon(BELLOWS, 40, 900, 60, boss=True),
                      mon(SCRAP, 2, 6, 36)))
put(DL + "content/drops/thunderhead.json", drops("drops.thunderhead.fixture",
    # t1 to t3 drop from non-boss tables (3 pages, not 4); t2 has no zone_pity;
    # t3's is 1,001, one over the limit. t3 also drops from the gull (two tables). t4 is in the
    # boss's entries; the boss gives two pages on first kill, t5 and t1 (t1
    # now in two tables as well).
    table(HARPY, 1, 2, [(T[0], 0.002, 1, 1), (T[1], 0.002, 1, 1), (T[2], 0.002, 1, 1)]),
    table(GULL, 1, 2, [(T[2], 0.002, 1, 1)]),
    table(BARON, 9, 9, [(T[3], 0.01, 1, 1)], first_kill=[T[4], T[0]]),
    pity=[(T[0], 400), (T[2], 1001)]))
put(DL + "content/drops/cinderworks.json", drops("drops.cinderworks.fixture",
    # five pages drop, each with pity; the boss has no table. c1 also drops
    # in rustmoor (two zones).
    table(SOOT, 1, 2, [(p, 0.001, 1, 1) for p in C]),
    pity=[(p, 100) for p in C]))
put(DL + "content/drops/rustmoor.json", drops("drops.rustmoor.fixture",
    # rustmoor: one page (another zone's), with pity; no boss.
    table(SCRAP, 1, 2, [(C[0], 0.001, 1, 1)]), pity=[(C[0], 100)]))
put(DL + TEP, econ("thunderhead", [(T[0], True, None, None), (T[1], False, None, None),
                                   (T[2], True, 30, 1), (T[3], True, None, None), (T[5], True, None, None),
                                   (T[6], True, None, None)]))

# ---- work order 010: combat model, monster/2, gear/1, the combat check
# A synthetic model (every constant differs from content/tuning/combat.json),
# set against the fixture pacing curve PC. Monster stats are solved here, by
# this file's own arithmetic, from combat.json's solving_for_011 and boss
# target, so the check's arithmetic is not checked against itself. Zone
# "global", names prefixed fixture_, so no fixture copies real content.
CMV = dict(PLAYER_ATTACK_INTERVAL_S=2.5, BETWEEN_KILLS_S=5, KNOCKOUT_RESPAWN_S=30,
           REFERENCE_RATION_TRIGGER_HP_FRACTION=0.5, HP_BASE=500, HP_PER_VITALITY=50,
           DAMAGE_PER_STYLE_LEVEL=8, PRESSURE_DAMAGE_PER_LEVEL=0.02, HIT_CHANCE_BASE=0.7,
           HIT_CHANCE_PER_POINT=0.03, HIT_CHANCE_MIN=0.1, HIT_CHANCE_MAX=0.9,
           CRIT_CHANCE_PER_PRECISION=0.01, CRIT_CHANCE_CAP=0.4, CRIT_MULTIPLIER=2.0,
           ARMOUR_HALF_POINT=50, WEAKNESS_MULTIPLIER=1.5, REFERENCE_DAMAGE_SHARE_PER_KILL=0.3,
           BOSS_TARGET_WIN_CHANCE=0.5, BOSS_RATION_CAP_PER_ATTEMPT=2, MAIN_COMBAT_SKILL_SHARE=0.4,
           OTHER_COMBAT_SKILLS_SHARE_EACH=0.1, CALIBRATION_STEP=None, RATION_HEAL_HP=250)
def model(ident="tuning.global.fixture_combat", schema="tuning.combat/1", cap=0.8, **override):
    v = dict(CMV, **override)
    consts = {k: {"value": x, "basis": "open" if x is None else "proposal", "note": "Fixture value."}
              for k, x in v.items() if x is not ...}
    prose = {"_note": "Fixture; the formulas are the ones tuning.combat/1 fixes."}
    return {"schema": schema, "id": ident, "revision": 1,
            "source": "Validator fixture. Not game content.", "applies_to": "Validator fixture.",
            "basis_key": {"proposal": "fixture"}, "units": {"HP_DAMAGE_SCALE": 10, "basis": "proposal"},
            "constants": consts, "skills": prose, "player_formulas": prose, "gear": prose,
            "monster_stats_shape": prose, "reference_player": prose, "weakness": prose,
            "kill_time": dict(prose, floor={"KILL_TIME_CAP_FRACTION": {"value": cap, "basis": "proposal"}}),
            "rations": prose, "boss": prose, "combat_xp_split": prose,
            "settled_points": [], "open_questions": []}
CM = model()
def with_worth(value, m=None):
    """A model whose cold kills come to a whole one `value` at a time (work order 055)."""
    m = json.loads(json.dumps(m or model()))
    m["kill_time"]["worth"] = {"COLD_KILLS_PER_WHOLE": {"value": value, "basis": "proposal"}}
    return m
CMP = "content/tuning/combat.json"
GP = "content/gear/fixture.json"
PCT = dict((r["level"], r["total_xp"]) for r in PC["table"])
def sec_level(L):
    allowed = PCT[L] * CMV["OTHER_COMBAT_SKILLS_SHARE_EACH"] / CMV["MAIN_COMBAT_SKILL_SHARE"]
    return max(s for s in PCT if PCT[s] <= allowed)
def ref(L, power, acc, matched, armour_pts, evasion=None):
    """The reference player's figures at level L, by combat.json's formulas."""
    v, S = CMV, sec_level(L)
    max_hp = v["HP_BASE"] + v["HP_PER_VITALITY"] * S
    crit = min(v["CRIT_CHANCE_CAP"], v["CRIT_CHANCE_PER_PRECISION"] * S)
    accuracy = L + S + acc
    ev = accuracy if evasion is None else evasion
    hit = min(v["HIT_CHANCE_MAX"], max(v["HIT_CHANCE_MIN"], v["HIT_CHANCE_BASE"] + v["HIT_CHANCE_PER_POINT"] * (accuracy - ev)))
    mx = (power + v["DAMAGE_PER_STYLE_LEVEL"] * L) * (1 + v["PRESSURE_DAMAGE_PER_LEVEL"] * S) * (v["WEAKNESS_MULTIPLIER"] if matched else 1)
    mean = hit * mx / 2 * (1 + (v["CRIT_MULTIPLIER"] - 1) * crit)
    arm = S + armour_pts
    taken = 1 - arm / (arm + v["ARMOUR_HALF_POINT"])
    return dict(S=S, max_hp=max_hp, mean=mean, taken=taken, evasion=ev)
def solve_kill(ident, L, spk, weakness, power, acc, armour_pts, hit_chance=0.6, interval=2.0, xp=10, **extra):
    v, r = CMV, ref(L, power, acc, True, armour_pts)
    fight = spk - v["BETWEEN_KILLS_S"]
    m_dps = v["REFERENCE_DAMAGE_SHARE_PER_KILL"] * r["max_hp"] / fight
    max_hit = rhu(m_dps * interval / (hit_chance * r["taken"] / 2))
    m_dps = hit_chance * max_hit * r["taken"] / 2 / interval  # after rounding
    f = m_dps * v["PLAYER_ATTACK_INTERVAL_S"] / v["RATION_HEAL_HP"]
    hp = rhu(r["mean"] / v["PLAYER_ATTACK_INTERVAL_S"] * fight * (1 - f))
    return dict(mon(ident, L, xp, spk, weakness=weakness), hp=hp, max_hit=max_hit, hit_chance=hit_chance,
                attack_interval_s=interval, evasion=r["evasion"], **extra)
def solve_boss(ident, L, spk, weakness, power, acc, armour_pts, hit_chance=0.7, interval=3.0, xp=400):
    v, r = CMV, ref(L, power, acc, True, armour_pts)
    n, ai = v["BOSS_RATION_CAP_PER_ATTEMPT"], v["PLAYER_ATTACK_INTERVAL_S"]
    m_p = spk - v["BETWEEN_KILLS_S"]
    hp = rhu((m_p - n * ai) * r["mean"] / ai)
    pool = r["max_hp"] + n * v["RATION_HEAL_HP"]
    max_hit = rhu(2 * (interval * pool / m_p) / (hit_chance * r["taken"]))
    return dict(mon(ident, L, xp, spk, boss=True, weakness=weakness), hp=hp, max_hit=max_hit,
                hit_chance=hit_chance, attack_interval_s=interval, evasion=r["evasion"])
def wrow(n, power, acc): return dict(calibration=n, power=power, accuracy=acc)
def arow(n, armour): return dict(calibration=n, armour=armour)
def weapon(item, style, level, power, acc, rows=None):
    return dict(item=item, slot="weapon", style=style, level_required=level,
                stats_by_calibration=rows or [wrow(0, power, acc)] + [None] * 20)
def armour(item, level, points, rows=None):
    return dict(item=item, slot="armour", level_required=level,
                stats_by_calibration=rows or [arow(0, points)] + [None] * 20)
def gearfile(ident, *entries, schema="gear/1"):
    return {"schema": schema, "id": ident, "gear": list(entries)}
def monsters2(*entries): return monsters(*entries, schema="monster/2")
WPN = dict(melee=("item.global.fixture_spanner", 30, 2), marksmanship=("item.global.fixture_rifle", 20, 6),
           aetherics=("item.global.fixture_coil", 40, 0))
COAT = "item.global.fixture_coat"
# Ten: an aetherics monster at level 10. Boss: a marksmanship boss at 15.
# With the fixture shares (0.1 / 0.4), the secondary level is sec_level(L).
TEN = solve_kill("monster.global.fixture_tin_rat", 10, 120, "aetherics", 40, 0, 10)
BOSS = solve_boss("monster.global.fixture_jaw_king", 15, 200, "marksmanship", 20, 6, 10)
GOOD_GEAR = gearfile("gear.global.fixture",
    weapon(WPN["melee"][0], "melee", 1, *WPN["melee"][1:]),
    weapon(WPN["marksmanship"][0], "marksmanship", 5, *WPN["marksmanship"][1:],
           rows=[wrow(n, 20 + 2 * n, 6 + n) for n in range(21)]),
    weapon(WPN["aetherics"][0], "aetherics", 10, *WPN["aetherics"][1:]),
    # A weaker aetherics weapon: never the best, so the check must pick the coil.
    weapon("item.global.fixture_wand", "aetherics", 1, 5, 0),
    # Needs level 11: not available against a level-10 monster.
    weapon("item.global.fixture_big_coil", "aetherics", 11, 400, 50),
    armour(COAT, 1, 10),
    # Fortitude 60: above every reference player's Fortitude here, never worn.
    armour("item.global.fixture_plate", 60, 500))

# schema: tuning.combat/1, monster/2 and gear/1 accepted where they belong.
put("schema/pass/" + CMP, CM)
put("schema/pass/content/monsters/combat.json", monsters2(dict(TEN, id="monster.global.fixture_schema_tin_rat"), BOSS))
put("schema/pass/" + GP, GOOD_GEAR)
bm = model("tuning.global.fixture_combat_bad")
bm["constants"]["HP_BASE"]["value"] = None            # only the open values may be null
bm["constants"]["CRIT_MULTIPLIER"]["value"] = "1.5"   # a string is not machine-readable
del bm["constants"]["ARMOUR_HALF_POINT"]               # every formula constant is required
bm["constants"]["SPARE"] = {"value": 1, "basis": "proposal"}
bm["constants"]["HIT_CHANCE_MAX"]["basis"] = "guess"
bm["constants"]["RATION_HEAL_HP"]["value"] = 0
del bm["units"]["HP_DAMAGE_SCALE"]
bm["status"] = "drafted"                              # the register owns status
put(S + "tuning/combat-bad.json", bm)
put(S + "tuning/combat-no-heal.json", model("tuning.global.fixture_combat_no_heal", RATION_HEAL_HP=...))
# The revision-2 file's current header: tuning.combat/0 is not accepted.
put(S + "tuning/combat-old.json", model("tuning.global.fixture_combat_old", schema="tuning.combat/0"))
b2 = lambda i, **kw: dict(dict(TEN, id="monster.global.fixture_" + i), **kw)
nohp = b2("no_hp"); del nohp["hp"]
put(S + "monsters/bad-2.json", monsters2(nohp, b2("fraction_hp", hp=10.5), b2("zero_hit", hit_chance=0),
    b2("sure_hit", hit_chance=1.2), b2("no_interval", attack_interval_s=0), b2("zero_max_hit", max_hit=0),
    b2("negative_evasion", evasion=-1), b2("armoured", armour=5)))
put(S + "gear/bad.json", {"schema": "gear/1", "id": "gear.foundry.fixture_bad", "gear": [
    dict(weapon("item.global.fixture_short", "melee", 1, 1, 1), stats_by_calibration=[wrow(0, 1, 1)] * 20),
    dict(weapon("item.global.fixture_sling", "pressure", 0, 1, 1)),
    dict(armour("items.global.fixture_hat", 1, 1), slot="trinket"),
    dict(armour("item.global.fixture_cape", 1, 1), rows=None,
         stats_by_calibration=[dict(arow(0, 1), weight=3)] + [None] * 20),
    {"item": "item.global.fixture_no_rows", "slot": "armour", "level_required": 1}]})
put(S + "tuning/stray-gear.json", gearfile("gear.global.fixture_stray"))
put(S + "gear/misplaced.json", items(("item.global.fixture_misplaced_in_gear", "Misplaced", "Item file in the gear directory.")))

# pacing: monster/2 is read like monster/1. The slow crab pays far less per
# hour than the wraith, so the bands are unchanged.
put("pacing/pass/content/monsters/combat.json", monsters2(
    dict(solve_kill("monster.global.fixture_slow_crab", 20, 36, "melee", 30, 2, 10), xp=1)))
put(FC + "content/monsters/future.json", monsters(mon("monster.global.fixture_future", 1, 10, 36), schema="monster/3"))
nh = dict(TEN, id="monster.global.fixture_no_stats"); del nh["hp"]
put(FC + "content/monsters/broken-2.json", monsters2(nh))

# combat pass: the solved monster and boss, with a monster/1 file skipped;
# both are within tolerance, so every line is a NOTE, pinned in
# expected-notes.txt. Two far stronger weapons would break both targets if
# they counted: a thunderhead coil (another zone) and the boss's own
# first-kill rifle.
JAW_RIFLE = "item.global.fixture_jaw_rifle"
PASS_GEAR = dict(GOOD_GEAR, gear=GOOD_GEAR["gear"] + [
    weapon("item.thunderhead.fixture_far_coil", "aetherics", 1, 999, 50),
    weapon(JAW_RIFLE, "marksmanship", 1, 999, 50)])
# The hammer king (work order 025) is the jaw king under another id, listed in
# boss.reference_weapon with the plain rifle. Unlisted, its best weapon would
# be the jaw rifle (power 999; the jaw king's drop, not the hammer king's) and
# its win chance far off target, so passing shows the listed weapon is used.
HAMMER_KING = dict(BOSS, id="monster.global.fixture_hammer_king")
def ref_model(listed, **override):
    m = model(**override)
    m["boss"] = {"_note": "Fixture; the formulas are the ones tuning.combat/1 fixes.",
                 "reference_weapon": dict({"_note": "Fixture."}, **listed)}
    return m
put("combat/pass/" + CP, PC)
put("combat/pass/" + CMP, ref_model({HAMMER_KING["id"]: {"item": WPN["marksmanship"][0], "basis": "proposal"}}))
put("combat/pass/" + GP, PASS_GEAR)
put("combat/pass/" + DP, drops("drops.global.fixture", table(BOSS["id"], 1, 1, first_kill=[JAW_RIFLE])))
put("combat/pass/" + MP, monsters2(TEN, BOSS, HAMMER_KING))
put("combat/pass/content/monsters/old.json", monsters(mon("monster.global.fixture_old_rat", 1, 6, 36)))
if not os.path.exists(os.path.join(F, "combat/pass/expected-notes.txt")):
    put("combat/pass/expected-notes.txt", "")

# combat fail: every gear rule broken in one file, a gear/2 and a broken gear
# file, monsters on and off target (bracketing the 5% kill-time and 0.05
# win-chance tolerances), one whose only weakness gear is in another zone
# (no_rifle), a boss whose only weakness gear is its own drop,
# one the Ration cannot keep pace with, and a level-1 monster below the
# armour's Fortitude.
CF = "combat/fail/"
put(CF + CP, PC)
put(CF + CMP, CM)
put(CF + GP, gearfile("gear.global.fixture",
    weapon(WPN["melee"][0], "melee", 1, *WPN["melee"][1:]),
    weapon(WPN["aetherics"][0], "aetherics", 1, *WPN["aetherics"][1:]),
    armour(COAT, sec_level(10), 10)))
put(CF + "content/gear/broken-rules.json", gearfile("gear.global.fixture_broken_rules",
    {k: v for k, v in weapon("item.global.fixture_no_style", "melee", 1, 9, 9).items() if k != "style"},
    dict(armour("item.global.fixture_styled_coat", 1, 9), style="melee"),
    dict(weapon("item.global.fixture_null_zero", "marksmanship", 1, 9, 9), stats_by_calibration=[None] * 21),
    weapon("item.global.fixture_shuffled", "marksmanship", 1, 9, 9,
           rows=[wrow(0, 9, 9), wrow(2, 9, 9)] + [None] * 19),
    weapon("item.global.fixture_mixed", "marksmanship", 1, 9, 9,
           rows=[dict(calibration=0, power=9, armour=3)] + [None] * 20),
    armour("item.global.fixture_spiked", 1, 9, rows=[dict(calibration=0, armour=9, power=4)] + [None] * 20),
    # Twice in one file: one entry per item, and neither is used.
    weapon("item.global.fixture_twice", "marksmanship", 1, 99, 99),
    weapon("item.global.fixture_twice", "marksmanship", 1, 99, 99)))
put(CF + "content/gear/far.json", gearfile("gear.thunderhead.fixture_far",
    weapon("item.thunderhead.fixture_far_rifle", "marksmanship", 1, 20, 6)))
OWN = "item.global.fixture_own_wand"
# Level 15, so only the level-15 own king could use it.
put(CF + "content/gear/own.json", gearfile("gear.global.fixture_own", weapon(OWN, "marksmanship", 15, 20, 6)))
put(CF + DP, drops("drops.global.fixture", table("monster.global.fixture_own_king", 1, 1, [(OWN, 0.1, 1, 1)])))
put(CF + "content/gear/future.json", gearfile("gear.global.fixture_future", schema="gear/3"))
put(CF + "content/gear/broken.json", gearfile("gear.global.fixture_broken", weapon("item.global.fixture_short_rows", "melee", 1, 1, 1, rows=[wrow(0, 1, 1)])))
TK = solve_boss("monster.global.fixture_tough_king", 10, 200, "aetherics", 40, 0, 10)
ON = solve_kill("monster.global.fixture_on_target", 10, 120, "aetherics", 40, 0, 10)
put(CF + MP, monsters2(
    ON,
    dict(ON, id="monster.global.fixture_too_tough", hp=ON["hp"] * 2),
    # 3.8% slow: within the 5% tolerance (a NOTE). 6.7% slow: outside it.
    dict(ON, id="monster.global.fixture_bit_tough", hp=rhu(ON["hp"] * 1.04)),
    dict(ON, id="monster.global.fixture_rather_tough", hp=rhu(ON["hp"] * 1.07)),
    # Thunderhead: uses thunderhead's rifle (its own zone) and finds no
    # thunderhead armour. The global no_rifle above may not use that rifle.
    dict(ON, id="monster.thunderhead.fixture_far_rat", weakness="marksmanship"),
    # Its only rifle is its own drop.
    dict(solve_boss("monster.global.fixture_own_king", 15, 200, "marksmanship", 20, 6, 10)),
    # 10% more hp than its solved value: the win chance falls below 0.45.
    dict(TK, hp=rhu(TK["hp"] * 1.1)),
    # Dies in half the time: the floored time is exactly the target, the
    # computed time is not, and the comparison uses the computed time.
    dict(ON, id="monster.global.fixture_too_soft", hp=ON["hp"] // 2),
    dict(ON, id="monster.global.fixture_no_rifle", weakness="marksmanship"),
    dict(ON, id="monster.global.fixture_glutton", max_hit=ON["max_hit"] * 60),
    dict(solve_kill("monster.global.fixture_level_one", 1, 60, "melee", 30, 2, 0)),
    dict(solve_boss("monster.global.fixture_soft_king", 10, 200, "aetherics", 40, 0, 10), hp=50)))

nh2 = dict(ON, id="monster.global.fixture_no_evasion"); del nh2["evasion"]
put(CF + "content/monsters/broken.json", monsters2(nh2))

# combat fail-model: monster/2 monsters, but the only model declares
# tuning.combat/0, as content/tuning/combat.json revision 2 does today.
FM = "combat/fail-model/"
put(FM + CP, PC)
put(FM + CMP, model(schema="tuning.combat/0"))
put(FM + GP, GOOD_GEAR)
put(FM + MP, monsters2(TEN))

# combat fail-worth (work order 055): cold kills to a whole one must be a
# whole number; anything else would be read as 1 and pay cold kills whole.
FK = "combat/fail-worth/"
put(FK + CP, PC)
put(FK + CMP, with_worth(2.5))
put(FK + GP, GOOD_GEAR)
put(FK + MP, monsters2(TEN))

# pacing pass-worth: pacing/pass's own rats and wraith at a sixth of their
# times, xp as it was, with six cold kills to a whole one: the same bands.
# Read without the worth, both bands would come out six times too fast.
put("pacing/pass-worth/" + CP, PC)
put("pacing/pass-worth/" + CMP, with_worth(6))
put("pacing/pass-worth/" + MP, monsters(
    mon("monster.global.fixture_rat", 1, 5.5, 6),
    mon("monster.global.fixture_big_rat", 8, 7.5, 6, weakness="marksmanship"),
    mon("monster.global.fixture_wraith", 20, 25, 6, weakness="aetherics")))

# combat fail-ration-open: the model's RATION_HEAL_HP is null (open), so no stocked kill time or boss win chance is computed; the
# unrationed NOTE lines still are. The level-10 marksmanship monster has no
# rifle at its level.
FR = "combat/fail-ration-open/"
put(FR + CP, PC)
put(FR + CMP, model(RATION_HEAL_HP=None))
put(FR + GP, GOOD_GEAR)
put(FR + MP, monsters2(TEN, BOSS, dict(TEN, id="monster.global.fixture_rifle_shy", level=4, weakness="marksmanship")))

# combat fail-reference-weapon (work order 025): boss.reference_weapon lists
# a weapon breaking each rule, one breaking two at once, a non-boss, a
# monster that does not exist and an entry with no item. Every king is the
# level-15 marksmanship jaw king under another id.
FW = "combat/fail-reference-weapon/"
OWN_RIFLE = "item.global.fixture_own_rifle"
kings = dict((k, dict(BOSS, id="monster.global.fixture_%s_king" % k))
             for k in ("ghost", "wrong", "early", "own", "twice"))
put(FW + CP, PC)
put(FW + CMP, ref_model({
    kings["ghost"]["id"]: {"item": "item.global.fixture_ghost_rifle"},   # no gear entry
    kings["wrong"]["id"]: {"item": WPN["melee"][0]},                    # melee, not marksmanship
    kings["early"]["id"]: {"item": "item.global.fixture_late_rifle"},   # needs level 16
    kings["own"]["id"]: {"item": OWN_RIFLE},                            # its own drop
    kings["twice"]["id"]: {"item": "item.global.fixture_late_coil"},    # aetherics and level 16
    TEN["id"]: {"item": WPN["aetherics"][0]},                           # not a boss
    "monster.global.fixture_absent_king": {"item": WPN["marksmanship"][0]},  # no such monster
    "monster.global.fixture_shapeless_king": WPN["marksmanship"][0]}))  # no "item"
put(FW + GP, gearfile("gear.global.fixture",
    weapon(WPN["melee"][0], "melee", 1, *WPN["melee"][1:]),
    weapon(WPN["marksmanship"][0], "marksmanship", 5, *WPN["marksmanship"][1:]),
    weapon(WPN["aetherics"][0], "aetherics", 10, *WPN["aetherics"][1:]),
    weapon("item.global.fixture_late_rifle", "marksmanship", 16, 20, 6),
    weapon("item.global.fixture_late_coil", "aetherics", 16, 40, 0),
    weapon(OWN_RIFLE, "marksmanship", 1, 20, 6),
    armour(COAT, 1, 10)))
put(FW + DP, drops("drops.global.fixture", table(kings["own"]["id"], 1, 1, first_kill=[OWN_RIFLE])))
put(FW + MP, monsters2(TEN, *[kings[k] for k in sorted(kings)]))

# references: every gear entry's item is an item under content/items/
# (Jeremy, answer to work order 010).
put("references/pass/" + GP, gearfile("gear.global.fixture", weapon(INGOT, "melee", 1, 10, 0)))
put(R + "gear/fixture.json", gearfile("gear.global.fixture", weapon(INGOT, "melee", 1, 10, 0),
    armour("item.global.fixture_ghost_coat", 1, 5), armour("item.global.fixture_stray", 1, 5)))

# ---- work order 029: gear/2 (every slot, tools), the combat-level gate,
# kill_time.floor's cap and gear_ratio, and the pacing tool factor. Zone
# "global", names prefixed fixture_; numbers synthetic, set against the
# fixture model CM (cap 0.8, not the real 0.75) and curve PC.
def piece(item, slot, level, stat, rows=None):
    key = "accuracy" if slot == "charm" else "armour"
    return dict(item=item, slot=slot, level_required=level,
                stats_by_calibration=rows or [{"calibration": 0, key: stat}] + [None] * 20)
def tool(item, skill, level, speed, rows=None):
    return dict(item=item, slot="tool", skill=skill, level_required=level,
                stats_by_calibration=rows or [dict(calibration=0, speed_percent=speed)] + [None] * 20)
TOOL_SKILLS = ["prospecting", "scavenging", "lumbering", "smithing", "tinkering", "tailoring", "cooking", "tea_blending"]
def tools_model(per_level=2, made_by=None):
    prose = {"_note": "Fixture; the rules are the ones tuning.tools/1 fixes."}
    return {"schema": "tuning.tools/1", "id": "tuning.global.tools", "revision": 1,
            "source": "Validator fixture. Not game content.", "applies_to": "Validator fixture.",
            "slots": {"skills": TOOL_SKILLS}, "wear": prose,
            "makers": {"by_skill": dict((s, {"tool": "fixture tool", "made_by": (made_by or {}).get(s, "smithing")})
                                        for s in TOOL_SKILLS)},
            "constants": {"TOOL_SPEED_PERCENT_PER_LEVEL": {"value": per_level, "basis": "proposal"}},
            "speed": prose, "composition": prose, "go_start": prose, "pacing": prose}
TP = "content/tuning/tools.json"
G2 = "content/gear/fixture-2.json"

# schema: gear/2 holds every slot, the legacy armour slot and tools; it
# refuses an unknown slot or skill and a negative speed. gear/1 refuses the
# new slots. tuning.tools/1 refuses a gathering skill as a maker.
SLOTS_GEAR = gearfile("gear.global.fixture_slots",
    weapon("item.global.fixture_slot_coil", "aetherics", 1, 10, 0),
    piece("item.global.fixture_slot_guard", "off_hand", 1, 3),
    piece("item.global.fixture_slot_cap", "head", 1, 3),
    piece("item.global.fixture_slot_vest", "body", 1, 3),
    piece("item.global.fixture_slot_gloves", "hands", 1, 3),
    piece("item.global.fixture_slot_boots", "feet", 1, 3),
    piece("item.global.fixture_slot_locket", "charm", 1, 1),
    tool("item.global.fixture_slot_tongs", "smithing", 1, 2),
    armour("item.global.fixture_slot_coat", 1, 3), schema="gear/2")
put("schema/pass/" + G2, SLOTS_GEAR)
put("schema/pass/" + TP, tools_model())
put(S + "gear/bad-2.json", gearfile("gear.global.fixture_bad_2",
    piece("item.global.fixture_neck", "neck", 1, 3),
    tool("item.global.fixture_rod", "fishing", 1, 1),
    tool("item.global.fixture_slow_tongs", "smithing", 1, -1), schema="gear/2"))
put(S + "gear/new-in-1.json", gearfile("gear.global.fixture_new_in_1",
    piece("item.global.fixture_old_cap", "head", 1, 3)))
put(S + "tuning/tools-bad.json", dict(tools_model(made_by={"cooking": "prospecting"}), id="tuning.global.tools"))

# combat fail: every gear/2 shape rule broken once, in a gear/2 file.
put(CF + "content/gear/broken-rules-2.json", gearfile("gear.global.fixture_broken_rules_2",
    piece("item.global.fixture_armoured_charm", "charm", 1, 1,
          rows=[dict(calibration=0, accuracy=1, armour=2)] + [None] * 20),
    {k: v for k, v in tool("item.global.fixture_no_skill", "smithing", 1, 1).items() if k != "skill"},
    dict(piece("item.global.fixture_styled_cap", "head", 1, 3), style="melee"),
    tool("item.global.fixture_power_tongs", "smithing", 1, 1, rows=[dict(calibration=0, power=5)] + [None] * 20),
    dict(piece("item.global.fixture_skilled_guard", "off_hand", 1, 3), skill="smithing"),
    dict(weapon("item.global.fixture_skilled_spanner", "melee", 1, 9, 9), skill="smithing"),
    dict(tool("item.global.fixture_styled_tongs", "smithing", 1, 1), style="melee"),
    schema="gear/2"))

# combat fail-slots: KILL_TIME_CAP_FRACTION out of (0, 1] fails, and every
# floored time falls back to gear_ratio 1; the monster's slots are empty.
FS = "combat/fail-slots/"
put(FS + CP, PC)
put(FS + CMP, model(cap=1.5))
put(FS + GP, GOOD_GEAR)
put(FS + MP, monsters2(TEN))

# combat pass-slots: the reference player wears every slot by combat level.
# The slot rat (aetherics, level 10, Fortitude sec_level(10)) is solved
# against the coil, five armour pieces and the charm; the legacy coat by
# Fortitude counts too. Wrongly counted, any of these would break its 5%:
# the level-10 head (combat level 10, above Fortitude), the level-11 body
# (above combat level), the thunderhead helm (another zone). The coil's
# calibrated rows let an over-geared player reach the cap (capped at 0.8).
# The bolt rat (melee, level 5) has a spanner whose +1 row is a little
# better: its over-geared time falls in proportion, above the cap. The jaw
# king's six slots are empty (boss.reference_weapon._non_weapon_slots lists
# none), so it is solved with the coat alone.
PSL = "combat/pass-slots/"
SLOT_PTS = dict(head=6, body=4, hands=2, feet=2, off_hand=4)
COIL_ROWS = [wrow(n, 40 + 10 * n, 0) for n in range(21)]
SPANNER_ROWS = [wrow(0, 30, 2), wrow(1, 32, 2)] + [None] * 19
PASS_SLOTS = gearfile("gear.global.fixture_slots",
    weapon(WPN["aetherics"][0], "aetherics", 10, 40, 0, rows=COIL_ROWS),
    weapon(WPN["melee"][0], "melee", 1, 30, 2, rows=SPANNER_ROWS),
    weapon(WPN["marksmanship"][0], "marksmanship", 5, *WPN["marksmanship"][1:]),
    piece("item.global.fixture_slot_cap", "head", 10, SLOT_PTS["head"]),
    piece("item.global.fixture_slot_vest", "body", 3, SLOT_PTS["body"]),
    piece("item.global.fixture_slot_plate", "body", 11, 300),
    piece("item.global.fixture_slot_gloves", "hands", 1, SLOT_PTS["hands"]),
    piece("item.global.fixture_slot_boots", "feet", 1, SLOT_PTS["feet"]),
    piece("item.global.fixture_slot_guard", "off_hand", 5, SLOT_PTS["off_hand"]),
    piece("item.global.fixture_slot_locket", "charm", 8, 3),
    piece("item.thunderhead.fixture_far_helm", "head", 1, 400),
    armour(COAT, 1, 10),
    tool("item.global.fixture_slot_tongs", "smithing", 5, 10), schema="gear/2")
SLOT_RAT = solve_kill("monster.global.fixture_slot_rat", 10, 120, "aetherics", 40, 3, 10 + sum(SLOT_PTS.values()))
# Level 5: head (10) and charm (8) are above combat level 5.
BOLT_RAT = solve_kill("monster.global.fixture_bolt_rat", 5, 90, "melee", 30, 2,
                      10 + SLOT_PTS["body"] + SLOT_PTS["hands"] + SLOT_PTS["feet"] + SLOT_PTS["off_hand"])
# The slot king (work order 031) is a level-15 marksmanship boss whose
# boss.reference_weapon entry lists five pieces and leaves feet empty; it is
# solved against the rifle, those pieces, the locket's accuracy and the coat.
# Counted, the unlisted level-11 plate (300) or the boots would break it.
SLOT_KING_PIECES = {"off_hand": "item.global.fixture_slot_guard", "head": "item.global.fixture_slot_cap",
                    "body": "item.global.fixture_slot_vest", "hands": "item.global.fixture_slot_gloves",
                    "charm": "item.global.fixture_slot_locket"}
SLOT_KING = solve_boss("monster.global.fixture_slot_king", 15, 200, "marksmanship",
                       WPN["marksmanship"][1], WPN["marksmanship"][2] + 3,
                       10 + sum(SLOT_PTS[s] for s in ("off_hand", "head", "body", "hands")))
put(PSL + CP, PC)
put(PSL + CMP, ref_model({SLOT_KING["id"]: {"item": WPN["marksmanship"][0], "basis": "proposal",
                                            "pieces": SLOT_KING_PIECES}}))
put(PSL + GP, PASS_SLOTS)
put(PSL + MP, monsters2(SLOT_RAT, BOLT_RAT, BOSS, SLOT_KING))
if not os.path.exists(os.path.join(F, PSL + "expected-notes.txt")):
    put(PSL + "expected-notes.txt", "")

# combat fail-reference-pieces (work order 031): boss.reference_weapon lists
# pieces breaking each rule, one king per rule, each the slot king under
# another id: a piece in the wrong slot, one from another zone, the king's
# own drop, one above combat level 15, a slot that is not a combat-level slot
# and a "pieces" that is not an object.
FP = "combat/fail-reference-pieces/"
OWN_CAP, LATE_CAP = "item.global.fixture_own_cap", "item.global.fixture_late_cap"
pkings = dict((k, dict(SLOT_KING, id="monster.global.fixture_%s_king" % k))
              for k in ("slotless", "far", "own", "late", "necked", "listy"))
def listing(pieces): return {"item": WPN["marksmanship"][0], "pieces": pieces}
put(FP + CP, PC)
put(FP + CMP, ref_model({
    pkings["slotless"]["id"]: listing({"head": "item.global.fixture_slot_gloves"}),  # gloves are hands
    pkings["far"]["id"]: listing({"head": "item.thunderhead.fixture_far_helm"}),     # another zone
    pkings["own"]["id"]: listing({"head": OWN_CAP}),                                 # its own drop
    pkings["late"]["id"]: listing({"head": LATE_CAP}),                               # needs 16
    pkings["necked"]["id"]: listing({"neck": "item.global.fixture_slot_cap"}),       # no such slot
    pkings["listy"]["id"]: listing(["item.global.fixture_slot_cap"])}))              # not an object
put(FP + GP, dict(PASS_SLOTS, gear=PASS_SLOTS["gear"] + [
    piece(OWN_CAP, "head", 1, 6), piece(LATE_CAP, "head", 16, 6)]))
put(FP + DP, drops("drops.global.fixture", table(pkings["own"]["id"], 1, 1, first_kill=[OWN_CAP])))
put(FP + MP, monsters2(*[pkings[k] for k in sorted(pkings)]))

# pacing pass-tools: smithing holds a tool at levels 1, 5, 10 and 15 (2% a
# level in the fixture model). Without tools its band 1 would be about 17
# days, outside the 2-day tolerance; with them it is within it, so passing
# shows the with-tool days are the ones held to 14. Prospecting has no tool,
# so its line keeps the old form. Lumbering has a tool and no actions.
PT = "pacing/pass-tools/"
put(PT + CP, PC)
put(PT + TP, tools_model())
put(PT + AP, actions(
    act("action.global.fixture_tooled_smelt", "smithing", 1, 54, 8.6),
    act("action.global.fixture_untooled_dig", "prospecting", 1, 60, 11.8)))
put(PT + G2, gearfile("gear.global.fixture_tools",
    tool("item.global.fixture_tongs_1", "smithing", 1, 2),
    tool("item.global.fixture_tongs_5", "smithing", 5, 10),
    tool("item.global.fixture_tongs_10", "smithing", 10, 20),
    tool("item.global.fixture_tongs_15", "smithing", 15, 30),
    tool("item.global.fixture_axe_1", "lumbering", 1, 2), schema="gear/2"))
if not os.path.exists(os.path.join(F, PT + "expected-notes.txt")):
    put(PT + "expected-notes.txt", "")

# pacing fail-tools: a tool off its speed rule (tool-speed); tinkering paces within 14 days without tools but too fast with them
# (band-days on the with-tool figure).
PFT = "pacing/fail-tools/"
put(PFT + CP, PC)
put(PFT + TP, tools_model())
put(PFT + AP, actions(
    act("action.global.fixture_quick_tinker", "tinkering", 1, 54, 10.6)))
put(PFT + G2, gearfile("gear.global.fixture_tools",
    tool("item.global.fixture_wrong_roll", "tinkering", 1, 5),
    tool("item.global.fixture_roll_10", "tinkering", 10, 20),
    tool("item.global.fixture_big_roll", "tinkering", 15, 60), schema="gear/2"))

# pacing fail-tool-model: a tool and no tuning.tools/1 model.
PFM = "pacing/fail-tool-model/"
put(PFM + CP, PC)
put(PFM + AP, actions(act("action.global.fixture_modelless", "smithing", 1, 54, 10.6)))
put(PFM + G2, gearfile("gear.global.fixture_tools", tool("item.global.fixture_tongs_1", "smithing", 1, 2), schema="gear/2"))

# ---- work order 013: tuning.economy/2 (grocer_price), start/1, the grocer
# rule, the grocer sink report and the start check. Names prefixed fixture_;
# numbers are synthetic, set against the fixture curve PC and model CM.
def econ2(zone, rows, ident=None):
    """rows: (item, bound, collector_price, cap, grocer_price); grocer_price
    ... leaves the field out (it is optional)."""
    e = econ(zone, [r[:4] for r in rows], schema="tuning.economy/2", ident=ident)
    for r in rows:
        if r[4] is not ...:
            e["items"][r[0]]["grocer_price"] = r[4]
    return e
def start(stacks, crowns=0, schema="start/1", ident="start.global.inventory"):
    return {"schema": schema, "id": ident, "revision": 1,
            "inventory": [dict(item=i, qty=q, bound=b) for i, q, b in stacks], "crowns": crowns}
SP = "content/start.json"
MEAL, PORK, HERB, RATION = ("item.global.fixture_meal", "item.global.fixture_pork",
                            "item.global.fixture_herb", "item.global.fixture_ration")

# schema: tuning.economy/2 with grocer_price set, null and absent, beside
# /1; start/1 at content/start.json.
put("schema/pass/content/tuning/economy-cinderworks.json", dict(econ2("cinderworks", [
    (MEAL, False, None, None, 3), (PORK, False, 4, 10, 5), (HERB, False, None, None, None),
    (RATION, False, None, None, ...)]), ledger_pages_pending=["thunderhead"]))
put("schema/pass/" + SP, start([(INGOT, 50, False), (RATION, 342, True)], crowns=0))
put(S + "tuning/economy-grocer-bad.json", dict(econ2("rustmoor", [
    (MEAL, False, None, None, 0), (PORK, False, None, None, 2.5), (HERB, False, None, None, "3")]),
    ledger_pages_pending=["Cinder Works", 3]))  # work order 033: zone names only
# grocer_price is not a tuning.economy/1 field.
g1 = econ("thunderhead", [(MEAL, False, None, None)]); g1["items"][MEAL]["grocer_price"] = 3
put(S + "tuning/economy-grocer-v1.json", g1)
# content/start.json must declare start/*; start/* belongs only there.
put(S + "start.json", items(("item.global.fixture_misplaced_in_start", "Misplaced", "Item file at the start path.")))
sb = start([(INGOT, 0, False), (RATION, 2.5, "yes")], crowns=-1, ident="start.global.other")
sb["inventory"].append({"item": "items.global.fixture_bad", "qty": 1})
sb["inventory"].append({"item": ORE, "qty": 1, "bound": False, "note": "extra"})
sb["status"] = "drafted"
put(S + "tuning/start-bad.json", sb)

# references: every item a start file names exists.
put("references/pass/" + SP, start([(INGOT, 50, False), (ORE, 3, True)], crowns=10))
put(R + "start.json", start([(INGOT, 50, False), ("item.global.fixture_ghost_start", 342, True)]))

# drops pass: the global economy file moves to tuning.economy/2 beside the
# thunderhead /1 file, with a grocer_price one Crown above the collector's.
# The sink report then runs, and every figure is "not computed": the
# monsters are monster/1 and the tree has no combat model or Cooking action.
DROPS_GLOBAL_ECON = econ2("global", [(ORE, False, 3, 50, 4)])
DROPS_GLOBAL_ECON["anchors"] = GLOBAL_ECON["anchors"]
put("drops/pass/" + GEP, DROPS_GLOBAL_ECON)

# drops pass-grocer: the grocer sink computed end to end. Two solved
# monster/2 monsters (combat.json solving_for_011, as for the combat
# fixtures): a melee rat at level 1 (600 XP an hour, picked at levels 1-9)
# and an aetherics tin rat at level 10 (1,200 XP an hour, picked at 10-19).
# Cooking: level 1, 1 meal makes 1 Ration; level 5, 1 pork and 1 herb make 2.
# The meal's lowest grocer price is 2 (global), not 3 (rustmoor); the herb
# has none and is counted at 0. Pork's collector pays 4 against a grocer
# price of 5, which passes. Hand-checked figures are in expected-notes.txt.
GR = "drops/pass-grocer/"
G_RAT = solve_kill("monster.global.fixture_sink_rat", 1, 60, "melee", 30, 2, 10)
G_TIN = solve_kill("monster.global.fixture_sink_tin_rat", 10, 120, "aetherics", 40, 0, 10, xp=40)
put(GR + CP, PC)
put(GR + CMP, CM)
put(GR + GP, GOOD_GEAR)
put(GR + MP, monsters2(G_RAT, G_TIN))
put(GR + IP, items((MEAL, "Meal", "Fixture meal, sold for a validator."),
                   (PORK, "Pork", "Fixture pork, sold for a validator."),
                   (HERB, "Herb", "Fixture herb, picked for a validator."),
                   (RATION, "Ration", "Fixture ration, eaten by a validator.")))
put(GR + AP, actions(
    act("action.global.fixture_cook_meal", "cooking", 1, 60, 10, [(MEAL, 1)], [(RATION, 1)]),
    act("action.global.fixture_cook_pork", "cooking", 5, 60, 15, [(PORK, 1), (HERB, 1)], [(RATION, 2)])))
put(GR + DP, drops("drops.global.fixture_sink",
    table(G_RAT["id"], 2, 4), table(G_TIN["id"], 8, 12)))
put(GR + "content/tuning/economy-rustmoor.json", econ2("rustmoor", [
    (MEAL, False, None, None, 3), (PORK, False, 4, 10, 5), (RATION, False, None, None, None)]))
put(GR + GEP, econ2("global", [(MEAL, False, None, None, 2)]))
if not os.path.exists(os.path.join(F, GR + "expected-notes.txt")):
    put(GR + "expected-notes.txt", "")

# drops fail-grocer: a collector pays the grocer's price in the same row
# (meal, 5 and 5), and more than it in another file (pork: grocer 3 in
# rustmoor, collector 7 in cinderworks); the herb (collector 4, grocer 5)
# passes. A /2 file that does not match, and a /3 file, are not checkable.
FG = "drops/fail-grocer/"
put(FG + "content/tuning/economy-rustmoor.json", econ2("rustmoor", [
    (MEAL, False, 5, 10, 5), (PORK, False, None, None, 3), (HERB, False, 4, 10, 5)]))
put(FG + "content/tuning/economy-cinderworks.json", econ2("cinderworks", [(PORK, False, 7, 10, None)]))
put(FG + TEP, econ2("thunderhead", [(MEAL, False, None, None, 0)]))
put(FG + GEP, econ("global", [], schema="tuning.economy/3"))

# ---- work order 033: Ledger Pages pending, declared in the global economy
# file's ledger_pages_pending. Fixture names only.
PB, PS, PK = ("monster.cinderworks.fixture_pending_bellows", "monster.cinderworks.fixture_pending_soot",
              "monster.rustmoor.fixture_pending_king")
PSCRAP = "monster.rustmoor.fixture_pending_scrap"
PCPAGE, PRPAGE = "item.cinderworks.fixture_ledger_page_early", "item.rustmoor.fixture_ledger_page_early"
def pending_econ(zones, rows=()):
    e = econ2("global", list(rows)); e["ledger_pages_pending"] = list(zones)
    return e

# drops pass-pending: thunderhead keeps every page rule; cinderworks has a
# non-boss and a boss table with no Ledger Page, and is listed as pending, so
# ledger-drop-count and ledger-boss-page are skipped and a NOTE says so
# (pinned in expected-notes.txt). Without the list it would fail both.
PP = "drops/pass-pending/"
put(PP + IP, LEDGER_ITEMS)
put(PP + MP, monsters(*(LEDGER_MONSTER_LIST + [mon(PS, 20, 25, 36), mon(PB, 40, 900, 60, boss=True)])))
put(PP + DP, LEDGER_DROPS)
put(PP + "content/drops/cinderworks.json", drops("drops.cinderworks.fixture_pending",
    table(PS, 1, 2, [(ORE, 0.5, 1, 1)]), table(PB, 9, 9, [(INGOT, 1.0, 1, 1)], first_kill=[INGOT])))
put(PP + TEP, LEDGER_ECON)
put(PP + GEP, pending_econ(["cinderworks"], [(ORE, False, 3, 50, 4)]))
if not os.path.exists(os.path.join(F, PP + "expected-notes.txt")):
    put(PP + "expected-notes.txt", "")

# drops fail-pending: cinderworks is pending but a page already drops from a
# non-boss table (with its pity entry); rustmoor is pending but its boss
# gives a page on first kill; "foundry" is no zone and "global" has no
# pages; and the thunderhead economy file carries the list, which only the
# global file may. Every page is bound in its zone's economy file, so no
# other page rule fails, and the two count rules stay skipped for both zones.
FP = "drops/fail-pending/"
put(FP + IP, items((PCPAGE, "Page", "Fixture page, torn for a validator."),
                   (PRPAGE, "Page", "Fixture page, torn for a validator.")))
put(FP + MP, monsters(mon(PS, 20, 25, 36), mon(PB, 40, 900, 60, boss=True),
                      mon(PSCRAP, 2, 6, 36), mon(PK, 15, 500, 60, boss=True)))
put(FP + "content/drops/cinderworks.json", drops("drops.cinderworks.fixture_pending",
    table(PS, 1, 2, [(PCPAGE, 0.001, 1, 1)]), table(PB, 9, 9), pity=[(PCPAGE, 500)]))
put(FP + "content/drops/rustmoor.json", drops("drops.rustmoor.fixture_pending",
    table(PSCRAP, 1, 2), table(PK, 9, 9, first_kill=[PRPAGE])))
put(FP + "content/tuning/economy-cinderworks.json", econ2("cinderworks", [(PCPAGE, True, None, None, ...)]))
put(FP + "content/tuning/economy-rustmoor.json", econ2("rustmoor", [(PRPAGE, True, None, None, ...)]))
th = econ2("thunderhead", []); th["ledger_pages_pending"] = ["thunderhead"]
put(FP + TEP, th)
put(FP + GEP, pending_econ(["cinderworks", "rustmoor", "foundry", "global"]))

# start pass: 50 ingots and a bound crate of Rations; start fail: a Ledger
# Page in the inventory, a start/0 file and a start/1 file that does not
# match.
put("start/pass/" + SP, start([(INGOT, 50, False), (RATION, 342, True)], crowns=0))
put("start/fail/" + SP, start([(INGOT, 50, False), ("item.rustmoor.fixture_ledger_page_1", 1, True),
                               (RATION, 342, True)], crowns=25))
put("start/fail/content/tuning/start-old.json", start([], schema="start/0", ident="start.global.old"))
put("start/fail/content/tuning/start-bad.json", start([(GPAGE, 0, True)], ident="start.global.bad"))

# ---- work order 015: storylet/1, letter/1 and the qualities, story_graph,
# reveal and style checks. Every quality, location and storylet name is
# prefixed fixture_; no fixture copies real content or canon. Each fixture
# root carries its own docs/canon/qualities.json (and style.md for the style
# check), since these checks read canon from the root they check.
def oc(text, changes):
    return {"text": text, "changes": changes}
def opt(label, success, requires=None, challenge=None, failure=None):
    o = {"label": label}
    if requires is not None: o["requires"] = requires
    if challenge is not None: o["challenge"] = {"quality": challenge[0], "difficulty": challenge[1]}
    o["success"] = success
    if failure is not None: o["failure"] = failure
    return o
def storylet(ident, act, loc, layer, requires, options, nerve=1, desc="You stand in a fixture yard.", schema="storylet/1"):
    return {"schema": schema, "id": ident, "revision": 1, "act": act, "location": loc, "reveal_layer": layer,
            "requires": requires, "nerve": nerve, "description": desc, "options": options}
def letter(ident, act, loc, layer, requires, options, sender="A fixture neighbour", weight=1, schema="letter/1", **kw):
    l = storylet(ident, act, loc, layer, requires, options, schema=schema, **kw)
    l["sender"] = sender; l["weight"] = weight
    return l
REG = {"schema": "qualities/1", "source": "Validator fixture. Not canon.",
       "types": {"skill": {"range": [1, 100], "set_by": "fixture: the idle loop"},
                 "item": {"range": [0, None], "set_by": "fixture: drops"},
                 "favour": {"range": [0, 7], "set_by": "fixture: work orders"},
                 "needle": {"range": [0, 8], "set_by": "fixture: storylets"},
                 "progress": {"range": [0, 100], "set_by": "fixture: storylets"},
                 "lore": {"range": [0, 24], "set_by": "fixture: storylets, drops"},
                 "flag": {"range": [0, 1], "set_by": "fixture: choices"},
                 "record": {"range": [0, None], "set_by": "fixture: the engine, never by a storylet"}},
       "qualities": {"skill": ["smithing", "tinkering"], "favour": ["favour.fixture_guild"],
                     "needle": ["needle.fixture_scald", "needle.fixture_haze"],
                     "progress": ["progress.fixture_one", "progress.fixture_two", "progress.fixture_loop"],
                     "lore": ["lore.fixture_notes"], "nerve": ["nerve"],
                     "flag": ["flag.fixture_seen", "flag.fixture_never"],
                     "record": ["record.fixture_visits"]}}
RECORD = "record.fixture_visits"
REGP, STYP = "docs/canon/qualities.json", "docs/canon/style.md"
STYLE_MD = ('# Fixture house style\n\nValidator fixture. Not canon.\n\n## Banned\n\n'
            '"tapestry", "testament to", "delve", "a sense of", "little did you know", '
            'and any sentence that explains its own joke.\n\n## Options\n\nFixture.\n')
GAUGE = "item.global.fixture_gauge"
STP, LTP = "content/storylets/", "content/letters/"
FIX_ITEMS = items((GAUGE, "Gauge", "A fixture gauge, read by a validator."))
# A well-formed pair: a prologue storylet with a certain and a challenge
# option, and an act 1 letter with one option.
GOOD_PROLOGUE = storylet("prologue.fixture_yard.door", 0, "fixture_yard", 0, {}, [
    opt("Ring the bell", oc("You ring. Someone answers.", {"progress.fixture_one": "+10", "flag.fixture_seen": 1})),
    opt("Force the door", oc("It gives.", {"progress.fixture_one": "+10"}), challenge=("smithing", 15),
        failure=oc("It does not give.", {"needle.fixture_scald": "+2"}))])
GOOD_LETTER = letter("act1.fixture_yard.note", 1, "fixture_yard", 1, {"progress.fixture_one": ">=10"}, [
    opt("Reply", oc("You reply.", {"favour.fixture_guild": "+1", "needle.fixture_scald": "-1"}))], weight=2.5)

# schema pass: both new schemas, at home.
put("schema/pass/" + STP + "door.json", GOOD_PROLOGUE)
put("schema/pass/" + LTP + "note.json", GOOD_LETTER)
# schema fail-story: shapes, homes and the id-form rule.
SS = "schema/fail-story/content/"
bad = storylet("act9.Fixture Yard.bad", 4, "fixture yard", 5, {"progress.fixture_one": "at least 3"}, [
    opt("Only one", oc("Changed.", {"progress.fixture_one": "10", "flag.fixture_seen": -1}),
        challenge=("smithing", 0))], nerve=0)
bad["tags"] = ["reveal"]
put(SS + "storylets/bad.json", bad)
put(SS + "storylets/options.json", storylet("act1.fixture_yard.options", 1, "fixture_yard", 0, {}, [
    opt("Failure with no challenge", oc("Yes.", {"flag.fixture_seen": 1}), failure=oc("No.", {})),
    {"label": "No outcome", "requires": {}},
    opt("Outcome with no text", {"changes": {"flag.fixture_seen": 1}}),
    opt("", oc("", {}))]))
put(SS + "storylets/mismatch.json", storylet("act2.fixture_docks.mismatch", 1, "fixture_yard", 0, {}, [
    opt("A", oc("A.", {"flag.fixture_seen": 1})), opt("B", oc("B.", {"flag.fixture_seen": 0}))]))
put(SS + "storylets/prologue-as-act.json", storylet("act0.fixture_yard.zero", 0, "fixture_yard", 0, {}, [
    opt("A", oc("A.", {"flag.fixture_seen": 1})), opt("B", oc("B.", {"flag.fixture_seen": 0}))]))
put(SS + "storylets/a-letter.json", letter("act1.fixture_yard.stray_letter", 1, "fixture_yard", 0, {}, [
    opt("A", oc("A.", {"flag.fixture_seen": 1}))]))
lb = letter("act1.fixture_yard.bad_letter", 1, "fixture_yard", 0, {}, [
    opt("A", oc("A.", {"flag.fixture_seen": 1})), opt("B", oc("B.", {"flag.fixture_seen": 1})),
    opt("C", oc("C.", {"flag.fixture_seen": 1}))], weight=0)
del lb["sender"]
put(SS + "letters/bad.json", lb)
put(SS + "letters/old.json", letter("act1.fixture_yard.old_letter", 1, "fixture_yard", 0, {}, [
    opt("A", oc("A.", {"flag.fixture_seen": 1}))], schema="letter/0"))
put(SS + "letters/a-storylet.json", storylet("act1.fixture_yard.stray_storylet", 1, "fixture_yard", 0, {}, [
    opt("A", oc("A.", {"flag.fixture_seen": 1})), opt("B", oc("B.", {"flag.fixture_seen": 0}))]))

# Storylet cooldowns (work order 019, settled after the district re-walk):
# storylet/1 takes an optional whole-hour cooldown_hours of at least 1;
# letter/1 does not take it (a letter is one-shot once answered).
def cooled(ident, hours):
    s = storylet(ident, 1, "fixture_yard", 0, {}, [
        opt("A", oc("A.", {"flag.fixture_seen": 1})), opt("B", oc("B.", {"flag.fixture_seen": 0}))])
    s["cooldown_hours"] = hours
    return s
put("schema/pass/" + STP + "daily.json", cooled("act1.fixture_yard.daily", 24))
put(SS + "storylets/cooldown-zero.json", cooled("act1.fixture_yard.cooldown_zero", 0))
put(SS + "storylets/cooldown-fraction.json", cooled("act1.fixture_yard.cooldown_fraction", 1.5))
lc = letter("act1.fixture_yard.cooled_letter", 1, "fixture_yard", 0, {}, [
    opt("A", oc("A.", {"flag.fixture_seen": 1}))])
lc["cooldown_hours"] = 24
put(SS + "letters/cooled.json", lc)

# qualities pass: skills, favour, needle, progress, flag and an item id.
QP = "qualities/pass/"
put(QP + REGP, REG)
put(QP + IP, FIX_ITEMS)
put(QP + STP + "door.json", GOOD_PROLOGUE)
put(QP + LTP + "note.json", GOOD_LETTER)
put(QP + STP + "gauge.json", storylet("act1.fixture_yard.gauge", 1, "fixture_yard", 1,
    {"favour.fixture_guild": ">=1", GAUGE: ">=1"}, [
    opt("Read the gauge", oc("You read it.", {"lore.fixture_notes": "+1"}), challenge=("tinkering", 10),
        failure=oc("You misread it.", {"needle.fixture_scald": "+1"})),
    opt("Pocket it", oc("You pocket it.", {GAUGE: "-1"}), requires={"flag.fixture_seen": "==1"})]))
# qualities fail: unknown names in every place a name can sit, and in a
# letter; a dashed skill and an item id no item file defines. The file with a
# shape error is still read.
QF = "qualities/fail/"
put(QF + REGP, REG)
put(QF + IP, FIX_ITEMS)
put(QF + STP + "unknown.json", storylet("act1.fixture_yard.unknown", 1, "fixture_yard", 0,
    {"favour.fixture_nobody": ">=1"}, [
    opt("Brew", oc("Brewed.", {"item.global.fixture_ghost": "+1"}), challenge=("alchemy", 10),
        failure=oc("Spilled.", {"needle.fixture_scald": "+1"})),
    opt("Read", oc("Read.", {"flag.fixture_seen": 1}), requires={"item.fixture_pressure_gauge": ">=1"})]))
put(QF + LTP + "unknown.json", letter("act1.fixture_yard.unknown_letter", 1, "fixture_yard", 0,
    {"tea-blending": ">=1"}, [opt("Agree", oc("Agreed.", {"flag.fixture_unlisted": 1}))]))
qs = storylet("act1.fixture_yard.misshapen", 1, "fixture_yard", 0, {"smithing": ">=1"}, [
    opt("Only", oc("Done.", {"progress.fixture_nowhere": "+1"}))], nerve=9)
put(QF + STP + "misshapen.json", qs)
# qualities pass: a record is read in a requires and as a challenge, never changed.
put(QP + STP + "wait.json", storylet("act1.fixture_yard.wait", 1, "fixture_yard", 0, {RECORD: ">=2"}, [
    opt("Wait", oc("You wait.", {"flag.fixture_seen": 1}), requires={RECORD: ">=3"}),
    opt("Count", oc("You count.", {"lore.fixture_notes": "+1"}), challenge=(RECORD, 2),
        failure=oc("You lose count.", {"needle.fixture_scald": "+1"}))]))
# qualities fail: outcomes that change a record (set-by-engine-only), by
# adjustment and by set, on success and failure, and in a letter.
put(QF + STP + "record.json", storylet("act1.fixture_yard.record", 1, "fixture_yard", 0, {RECORD: ">=1"}, [
    opt("Sign the book", oc("You sign.", {RECORD: "+1", "flag.fixture_seen": 1})),
    opt("Tear the page", oc("It tears.", {"lore.fixture_notes": "+1"}), challenge=("smithing", 5),
        failure=oc("You are caught.", {RECORD: 0}))]))
put(QF + LTP + "record.json", letter("act1.fixture_yard.record_letter", 1, "fixture_yard", 0, {}, [
    opt("Visit", oc("You visit.", {RECORD: "+2"}))]))
# qualities fail: a storylet outcome that changes a skill (set-by-idle-loop-only);
# the skill read in its requires and as a challenge is not a failure.
put(QF + STP + "skill.json", storylet("act1.fixture_yard.skill", 1, "fixture_yard", 0, {"smithing": ">=1"}, [
    opt("Practise at the anvil", oc("Your arm learns.", {"smithing": "+1"})),
    opt("Look on", oc("You watch.", {"flag.fixture_seen": 1}), challenge=("smithing", 5),
        failure=oc("You look away.", {"needle.fixture_scald": "+1"}))]))
# qualities fail-registry: no docs/canon/qualities.json under the root.
put("qualities/fail-registry/" + STP + "door.json", GOOD_PROLOGUE)

# story_graph pass: the prologue sets progress one and the seen flag; the
# letter needs progress one; the gauge storylet needs a game-set favour and
# item and an option needs the flag; a needle requirement is met fresh and
# also moved by outcomes.
GP_ = "story_graph/pass/"
put(GP_ + REGP, REG)
put(GP_ + IP, FIX_ITEMS)
put(GP_ + STP + "door.json", GOOD_PROLOGUE)
put(GP_ + LTP + "note.json", GOOD_LETTER)
put(GP_ + STP + "gauge.json", storylet("act1.fixture_yard.gauge", 1, "fixture_yard", 1,
    {"favour.fixture_guild": ">=1", GAUGE: ">=1", "progress.fixture_one": ">=20"}, [
    opt("Read the gauge", oc("You read it.", {"lore.fixture_notes": "+1", "progress.fixture_two": 50}),
        challenge=("tinkering", 10), failure=oc("You misread it.", {"needle.fixture_scald": "+1"})),
    opt("Pocket it", oc("You pocket it.", {GAUGE: "-1"}), requires={"flag.fixture_seen": "==1"})]))
put(GP_ + STP + "calm.json", storylet("act1.fixture_yard.calm", 1, "fixture_yard", 0,
    {"needle.fixture_scald": "<=3", "progress.fixture_two": "==50"}, [
    opt("Rest", oc("You rest.", {"needle.fixture_scald": "-1"})),
    opt("Work", oc("You work.", {"progress.fixture_two": "+1"}), requires={"smithing": ">=5"})]))
# story_graph pass: a letter outcome that changes nothing (a free refusal) is
# not leads-nowhere, since letters are one-shot once answered (work order 018).
put(GP_ + LTP + "refusal.json", letter("act1.fixture_yard.refusal", 1, "fixture_yard", 0, {}, [
    opt("Accept", oc("You accept.", {"lore.fixture_notes": "+1"})),
    opt("Decline", oc("Noted.", {}))]))
# story_graph pass: a record requirement no outcome sets is met, since the
# engine sets records (not set-by-unknown, not never-set, not unreachable).
put(GP_ + STP + "wait.json", storylet("act1.fixture_yard.wait", 1, "fixture_yard", 0, {RECORD: ">=2"}, [
    opt("Wait", oc("You wait.", {"lore.fixture_notes": "+1"}), requires={RECORD: ">=5"}),
    opt("Leave", oc("You leave.", {"flag.fixture_seen": 1}))]))
# story_graph fail: never set; a flag no outcome sets (set-by-unknown); a
# storylet that only it can unlock; an option needing a needle (haze) that
# outcomes only ever lower; an outcome that changes nothing; a storylet/0 and a misshapen
# storylet/1 (not-checkable).
GF = "story_graph/fail/"
put(GF + REGP, REG)
put(GF + IP, FIX_ITEMS)
put(GF + STP + "door.json", GOOD_PROLOGUE)
put(GF + STP + "never.json", storylet("act1.fixture_yard.never", 1, "fixture_yard", 0,
    {"progress.fixture_two": ">=10", "flag.fixture_never": "==1"}, [
    opt("A", oc("A.", {"lore.fixture_notes": "+1"})), opt("B", oc("B.", {"lore.fixture_notes": "+1"}))]))
put(GF + STP + "loop.json", storylet("act1.fixture_yard.loop", 1, "fixture_yard", 0,
    {"progress.fixture_loop": ">=10"}, [
    opt("A", oc("A.", {"progress.fixture_loop": "+10"})), opt("B", oc("B.", {"lore.fixture_notes": "+1"}))]))
put(GF + STP + "dead.json", storylet("act1.fixture_yard.dead", 1, "fixture_yard", 0, {}, [
    opt("Shrug", oc("Nothing happens.", {})),
    opt("Listen at the pipe", oc("The hum fades.", {"needle.fixture_haze": "-1"}),
        requires={"needle.fixture_haze": ">=5"}),
    opt("Try", oc("It works.", {"lore.fixture_notes": "+1"}), challenge=("smithing", 5),
        failure=oc("It does not.", {}))]))
# A storylet needing a record and the unset flag: only the flag is named as
# blocking, so the record is held to be met.
put(GF + STP + "gated.json", storylet("act1.fixture_yard.gated", 1, "fixture_yard", 0,
    {RECORD: ">=2", "flag.fixture_never": "==1"}, [
    opt("A", oc("A.", {"lore.fixture_notes": "+1"})), opt("B", oc("B.", {"lore.fixture_notes": "+1"}))]))
put(GF + STP + "old.json", storylet("act1.fixture_yard.old", 1, "fixture_yard", 0, {}, [], schema="storylet/0"))
put(GF + LTP + "misshapen.json", letter("act1.fixture_yard.misshapen", 1, "fixture_yard", 0, {}, [], weight=-1))

# reveal pass: every layer at its own act or later.
RVP = "reveal/pass/"
put(RVP + STP + "door.json", GOOD_PROLOGUE)
put(RVP + LTP + "note.json", GOOD_LETTER)
A2 = [opt("A", oc("A.", {"flag.fixture_seen": 1})), opt("B", oc("B.", {"flag.fixture_seen": 0}))]
put(RVP + STP + "late.json", storylet("act3.fixture_yard.late", 3, "fixture_yard", 2, {}, A2))
put(RVP + STP + "top.json", storylet("act3.fixture_yard.top", 3, "fixture_yard", 3, {}, A2))
put(RVP + LTP + "second.json", letter("act2.fixture_yard.second", 2, "fixture_yard", 2, {}, A2[:1]))
# Every "knock" form (knockers too) is allowed from act 2; "knockabout" is not a knock form
# and is allowed in act 1.
put(RVP + STP + "knock.json", storylet("act2.fixture_yard.knock", 2, "fixture_yard", 2, {}, [
    opt("Answer the knocker", oc("It knocks. It knocked.", {"flag.fixture_seen": 1})),
    opt("Wait", oc("Knocking, still. Knockers.", {"flag.fixture_seen": 0}))], desc="Something KNOCKS below."))
put(RVP + LTP + "knockabout.json", letter("act1.fixture_yard.knockabout", 1, "fixture_yard", 1, {}, [
    opt("Reply", oc("A knockabout day at the yard.", {"flag.fixture_seen": 1}))]))
# reveal fail: a layer above its act (Prologue and act 1), layers 4 and 5,
# and a file with no reveal_layer.
RVF = "reveal/fail/"
put(RVF + STP + "door.json", GOOD_PROLOGUE)
put(RVF + STP + "early.json", storylet("act1.fixture_yard.early", 1, "fixture_yard", 2, {}, A2))
put(RVF + STP + "prologue.json", storylet("prologue.fixture_yard.early", 0, "fixture_yard", 1, {}, A2))
put(RVF + STP + "four.json", storylet("act3.fixture_yard.four", 3, "fixture_yard", 4, {}, A2))
put(RVF + LTP + "five.json", letter("act2.fixture_yard.five", 2, "fixture_yard", 5, {}, A2[:1]))
# A "knock" form in every prose field of an act 1 storylet and a Prologue
# letter, in any case; "Knockers" is a listed form. "knockabout" (in the pass
# fixture) is not: the rule matches the listed forms as whole words only.
put(RVF + STP + "knock.json", storylet("act1.fixture_yard.knock", 1, "fixture_yard", 1, {}, [
    opt("Answer the KNOCKER", oc("Nothing knocks. A knockabout day.", {"flag.fixture_seen": 1})),
    opt("Wait", oc("Fine.", {"flag.fixture_seen": 0}), challenge=("smithing", 5),
        failure=oc("It knocked twice, then knocked again.", {"flag.fixture_seen": 0}))],
    desc="Something is Knocking below."))
# Work order 054: the longer tellings are read too.
fk = storylet("act1.fixture_yard.full_knock", 1, "fixture_yard", 1, {}, A2); fk["full"] = "It knocks."
put(RVF + STP + "full_knock.json", fk)
put(RVF + LTP + "knocker.json", letter("prologue.fixture_yard.knocker", 0, "fixture_yard", 0, {}, [
    opt("Read it", oc("Knockers, it says, and a knock.", {"flag.fixture_seen": 1}))]))
nl = letter("act2.fixture_yard.unlayered", 2, "fixture_yard", 0, {}, A2[:1]); del nl["reveal_layer"]
put(RVF + LTP + "unlayered.json", nl)

# style pass: every field exactly at its limit; "delved" is not "delve";
# "players" is not "the player".
def words(n, word="brass"):
    return " ".join([word] * n)
SYP = "style/pass/"
put(SYP + STYP, STYLE_MD)
put(SYP + STP + "door.json", GOOD_PROLOGUE)
put(SYP + STP + "limits.json", storylet("act1.fixture_yard.limits", 1, "fixture_yard", 0, {}, [
    opt(words(25), oc(words(150), {"flag.fixture_seen": 1})),
    opt("You delved, and the players cheered.", oc("Tapestries hang. Delved.", {"flag.fixture_seen": 0}),
        challenge=("smithing", 5), failure=oc(words(150, "rust"), {"flag.fixture_seen": 0}))],
    desc=words(120)))
put(SYP + LTP + "note.json", GOOD_LETTER)
# Work order 054: a shortened scene at the new limits, its longer tellings at the old ones.
def told(scene, full):
    """The scene with `full` as its longer telling and every outcome's (work order 054)."""
    scene = json.loads(json.dumps(scene)); scene["full"] = full
    for option in scene["options"]:
        for key in ("success", "failure"):
            if key in option:
                option[key]["full"] = full
    return scene
put(SYP + STP + "short.json", dict(told(storylet("act1.fixture_yard.short", 1, "fixture_yard", 0, {}, [
    opt(words(12), oc(words(40), {"flag.fixture_seen": 1})),
    opt("Look", oc("Fine.", {"flag.fixture_seen": 0}), challenge=("smithing", 5),
        failure=oc(words(40, "rust"), {"flag.fixture_seen": 0}))], desc=words(45)), words(150)), full=words(120)))
# style fail: one word over each limit; every banned phrase, in any case and
# across a line break; "the player" in a letter.
SYF = "style/fail/"
put(SYF + STYP, STYLE_MD)
put(SYF + STP + "long.json", storylet("act1.fixture_yard.long", 1, "fixture_yard", 0, {}, [
    opt(words(26), oc(words(151), {"flag.fixture_seen": 1})),
    opt("Look", oc("Fine.", {"flag.fixture_seen": 0}), challenge=("smithing", 5),
        failure=oc(words(151, "rust"), {"flag.fixture_seen": 0}))], desc=words(121)))
# Work order 054: a shortened scene one word over each limit, old and new, with
# a banned word in a longer telling; and one that kept no longer telling of an outcome.
put(SYF + STP + "short.json", dict(told(storylet("act1.fixture_yard.short", 1, "fixture_yard", 0, {}, [
    opt(words(13), oc(words(41), {"flag.fixture_seen": 1})),
    opt("Look", oc("Fine.", {"flag.fixture_seen": 0}))], desc=words(46)), words(150) + " delve"), full=words(121)))
lost = told(storylet("act1.fixture_yard.lost", 1, "fixture_yard", 0, {}, [
    opt("Look", oc("Fine.", {"flag.fixture_seen": 1})), opt("Wait", oc("Fine.", {"flag.fixture_seen": 0}))], desc="Short."), "Long.")
del lost["options"][1]["success"]["full"]
put(SYF + STP + "lost.json", lost)
put(SYF + STP + "banned.json", storylet("act1.fixture_yard.banned", 1, "fixture_yard", 0, {}, [
    opt("Delve into the TAPESTRY", oc("A testament\nto brass.", {"flag.fixture_seen": 1})),
    opt("Wait", oc("Little did you know.", {"flag.fixture_seen": 0}))],
    desc="You feel a Sense of dread. A sense of it."))
put(SYF + LTP + "player.json", letter("act1.fixture_yard.player", 1, "fixture_yard", 0, {}, [
    opt("Answer", oc("The player answers.", {"flag.fixture_seen": 1}))]))
# style fail-canon: style.md has no Banned section.
put("style/fail-canon/" + STYP, "# Fixture house style\n\n## Limits\n\nFixture.\n")
put("style/fail-canon/" + STP + "door.json", GOOD_PROLOGUE)

# ---- work order 021, part 1: guide/1, the first-session guide. The text is
# fixture prose, not the guide; the step ids are the work order's, since the
# schema fixes them. Every fixture guide sits at content/guide/first_session.json
# unless it is there to be in the wrong place.
GUIDE_ID = "prologue.sprocket_row.first_session_guide"
GUIDE_STEPS = ("boiler", "queue_spanners", "who_you_are", "first_spanner", "rats_in_the_workshop", "equip",
               "rats", "come_back", "pips_bill", "pay_bill", "first_armour", "brass_plate",
               "sale_done", "rations", "first_haul")
# Work order of 25 November 2026: eight more entries, all required. The seven
# named speakers are fixed by the schema, and cogs has no speaker.
GUIDE_LATER = ("opened_exchange", "opened_prospecting", "opened_smithing", "opened_cooking", "opened_scavenging",
               "opened_guild", "new_job", "cogs")
GUIDE_LATER_SPEAKER = "Professor Brassbuckle"
GUIDE_BUTTONS = ("boiler", "come_back")
GDP = "content/guide/first_session.json"
def gstep(ident, line="A fixture card says where to press.", button=None, speaker="A fixture professor"):
    st = {"id": ident, "speaker": speaker, "line": line}
    if button is not None: st["button"] = button
    return st
def later_step(ident, line="A fixture line says where to go."):
    st = gstep(ident, line=line, speaker=GUIDE_LATER_SPEAKER)
    if ident == "cogs": del st["speaker"]
    return st
LATER_STEPS = [later_step(i) for i in GUIDE_LATER]
def guide(steps=None, ident=GUIDE_ID):
    if steps is None:
        steps = [gstep(i, button="Fixture button" if i in GUIDE_BUTTONS else None) for i in GUIDE_STEPS] + LATER_STEPS
    return {"schema": "guide/1", "id": ident, "revision": 1, "steps": steps}
GOOD_GUIDE = guide()

# schema pass: the guide at its one path.
put("schema/pass/" + GDP, GOOD_GUIDE)
# schema fail-guide-cogs: a speaker on cogs, and nothing else wrong.
put("schema/fail-guide-cogs/" + GDP, guide(GOOD_GUIDE["steps"][:22] + [
    dict(later_step("cogs"), speaker=GUIDE_LATER_SPEAKER)]))
# schema fail-guide-partial: seven of the eight; fail-guide-fifteen: the old
# fifteen, none of the eight. Both are in order, so only the count is wrong.
put("schema/fail-guide-partial/" + GDP, guide(GOOD_GUIDE["steps"][:22]))
put("schema/fail-guide-fifteen/" + GDP, guide(GOOD_GUIDE["steps"][:15]))
# schema fail-guide-later: another speaker (opened_exchange); a button
# (opened_prospecting); two entries swapped; a line break; no speaker
# (opened_guild); no line (new_job); a button on cogs; a twenty-fourth entry.
put("schema/fail-guide-later/" + GDP, guide(GOOD_GUIDE["steps"][:15] + [
    gstep("opened_exchange"),
    dict(later_step("opened_prospecting"), button="Fixture button"),
    later_step("opened_cooking"), later_step("opened_smithing"),
    later_step("opened_scavenging", line="Two lines,\nnot one."),
    {"id": "opened_guild", "line": "A fixture line says where to go."},
    {"id": "new_job", "speaker": GUIDE_LATER_SPEAKER},
    dict(later_step("cogs"), button="Fixture button"),
    gstep("fixture_extra")]))
# schema fail-guide: a wrong file id; a missing button (boiler); two steps out
# of order; a button where none is allowed (equip); a blank speaker and a
# blank line; a field the schema does not know; a missing line; a button on a
# goal line (sale_done); a blank line on the last goal line (rations); a
# twenty-fourth step; a guide/1 file under content/letters/ (and with no steps); a non-guide file
# under content/guide/.
GS = "schema/fail-guide/"
put(GS + GDP, guide([
    gstep("boiler"),
    gstep("who_you_are"), gstep("queue_spanners"),
    gstep("first_spanner"),
    gstep("rats_in_the_workshop"),
    gstep("equip", button="Equip it"),
    gstep("rats", speaker=" "),
    {"id": "come_back", "speaker": "A fixture professor", "button": "Fixture button"},
    gstep("pips_bill"),
    gstep("pay_bill", line=""),
    gstep("first_armour"),
    dict(gstep("brass_plate"), glow="workbench"),
    gstep("sale_done", button="Fixture button"),
    gstep("rations", line=" "),
    gstep("first_haul")] + LATER_STEPS + [gstep("fixture_extra")], ident="prologue.sprocket_row.fixture_guide"))
# schema fail-guide-lines: a card is one line, so a line or a button with a
# line break (\n or \r) fails; a speaker with one does not.
put("schema/fail-guide-lines/" + GDP, guide([
    gstep(i, line="Two lines,\nnot one." if i in ("pips_bill", "rations") else ("Carriage\rreturn." if i == "rats" else
          "A fixture card says where to press."),
          button=("Go\non" if i == "boiler" else "Fixture button") if i in GUIDE_BUTTONS else None,
          speaker="A fixture\nprofessor" if i == "equip" else "A fixture professor")
    for i in GUIDE_STEPS] + LATER_STEPS))
put(GS + "content/letters/guide.json", guide([], ident="prologue.sprocket_row.fixture_stray_guide"))
# schema fail-guide-short: the old twelve steps, in order, with everything
# after brass_plate missing; and fail-guide-swapped: all twenty-three with
# those two goal lines swapped. Both goal lines are required, in their order.
put("schema/fail-guide-short/" + GDP, guide(GOOD_GUIDE["steps"][:12]))
put("schema/fail-guide-swapped/" + GDP, guide(GOOD_GUIDE["steps"][:12] + [gstep("rations"), gstep("sale_done"), gstep("first_haul")] + LATER_STEPS))
put(GS + "content/guide/notes.json", {"schema": "start/1", "id": "start.global.inventory", "inventory": [], "crowns": 0})

# style pass: every line exactly 40 words and both buttons exactly 4;
# "delved" is not "delve", "players" is not "the player"; a banned word in the
# speaker is not checked. The storylet and letter are there so the old rules
# still run beside the new ones.
def full_guide(line_words=40, button_words=4, extra=None):
    steps = []
    for i in GUIDE_STEPS:
        st = gstep(i, line=words(line_words), button=words(button_words, "press") if i in GUIDE_BUTTONS else None)
        steps.append(st)
    steps += [later_step(i, line=words(line_words)) for i in GUIDE_LATER]
    for index, field, text in (extra or ()):
        steps[index][field] = text
    return guide(steps)
put(SYP + GDP, full_guide(extra=[(3, "line", "You delved, and the players cheered."),
                                 (4, "speaker", "A tapestry of a professor")]))
# style fail-guide: one word over each limit; banned phrases in a line and in
# a button, in any case and across a line break; "the player" in a line; the
# speaker still unchecked. The two goal lines added last are held to the same
# limits: one word over on sale_done, a banned word on rations. So are the
# eight further entries, cogs (which has no speaker) among them.
SYG = "style/fail-guide/"
put(SYG + STYP, STYLE_MD)
put(SYG + GDP, full_guide(extra=[
    (0, "line", words(41)), (0, "button", words(5, "press")),
    (3, "line", "A Testament\nto the brass."), (8, "button", "Delve deeper"),
    (5, "line", "The player goes to the Row."), (4, "speaker", "A tapestry of a professor"),
    (12, "line", words(41)), (13, "line", "Rations are a tapestry of crumbs."),
    (15, "line", words(41)), (21, "line", "The player has a new job."), (22, "line", words(41) + " tapestry")]))

# reveal pass: the guide is act 0, so "knockabout" (not a guarded form) passes.
put(RVP + GDP, full_guide(line_words=3, button_words=2, extra=[(2, "line", "A knockabout day at the yard.")]))
# reveal fail-guide: guarded forms in a line and a button, in any case, and in
# the two goal lines added last, and in the first and last of the eight further
# entries (cogs has no speaker); the speaker is not read.
RVG = "reveal/fail-guide/"
put(RVG + GDP, full_guide(line_words=3, button_words=2, extra=[
    (1, "line", "Something is Knocking below."), (8, "button", "Answer the KNOCK"),
    (6, "speaker", "Mr Knocker"), (12, "line", "The window heard a knock."), (13, "line", "Rations knocked from the crate."),
    (15, "line", "The window knocks back."), (22, "line", "Cogs that knock.")]))

# provenance pass: the guide takes one row, for its file id; its step ids
# are not content ids (lib.ID_EXEMPT_KEYS, Jeremy's answer to work order 021).
GROWS = [row(GUIDE_ID, GDP, kind="guide")]
put("provenance/pass/" + GDP, GOOD_GUIDE)
with open(os.path.join(F, "provenance/pass/content/provenance.json")) as fh:
    PREG = json.load(fh)
PREG["rows"] += GROWS
put("provenance/pass/content/provenance.json", PREG)
# provenance fail-guide: the guide's file id with two rows, and a row at a
# guide path that does not exist.
PVG = "provenance/fail-guide/"
put(PVG + GDP, GOOD_GUIDE)
put(PVG + "content/provenance.json", {"schema": "provenance/3", "rows": [
    row(GUIDE_ID, GDP, kind="guide"), row(GUIDE_ID, GDP, kind="guide"),
    row("fixture.guide.ghost", "content/guide/second_session.json", kind="guide")]})
# provenance fail-guide-orphan: the guide with no row at all. Only the file id
# is reported; the step ids are not.
PVO = "provenance/fail-guide-orphan/"
put(PVO + GDP, GOOD_GUIDE)
put(PVO + "content/provenance.json", {"schema": "provenance/3", "rows": []})

# references pass: the guide is read and counted, and names nothing.
put("references/pass/" + GDP, GOOD_GUIDE)

# ---- work order 022, part 1: work_order/1, tuning.work_orders/1 and the
# work_orders check. Rustmoor is the one zone with Work Order skills
# (ORDER_SKILLS), so the fixtures use it, with every item, action, monster and
# order name prefixed fixture_; no fixture copies real content. The seals are
# the registry ids work order 022 names; each fixture root carries its own
# docs/canon/qualities.json. Numbers are synthetic.
WO_ORE, WO_INGOT, WO_PIN = ("item.rustmoor.fixture_wo_ore", "item.rustmoor.fixture_wo_ingot",
                            "item.rustmoor.fixture_wo_pin")
WO_MEAL, WO_RATION, WO_SCRAP = ("item.rustmoor.fixture_wo_meal", "item.rustmoor.fixture_wo_ration",
                                "item.rustmoor.fixture_wo_scrap")
WO_PAGE, WO_CURIO, WO_CLOTH = ("item.rustmoor.fixture_wo_ledger_page", "item.rustmoor.fixture_wo_curio",
                               "item.rustmoor.fixture_wo_cloth")
WO_FAR, WO_TROPHY, WO_TOOTH = ("item.rustmoor.fixture_wo_far_made", "item.rustmoor.fixture_wo_trophy",
                               "item.rustmoor.fixture_wo_tooth")
WO_UNLISTED, WO_CHARM, WO_HARD = ("item.rustmoor.fixture_wo_unlisted", "item.rustmoor.fixture_wo_charm",
                                  "item.rustmoor.fixture_wo_hard_ingot")
WO_RIVET = "item.rustmoor.fixture_wo_rivet"
WO_RAT, WO_GAFFER, WO_BOSS = ("monster.rustmoor.fixture_wo_rat", "monster.rustmoor.fixture_wo_gaffer",
                              "monster.rustmoor.fixture_wo_boss")
WO_ITEMS = items(*[(i, i.rsplit(".", 1)[1].replace("_", " ").title(), "Fixture goods, handed in to a validator.")
                   for i in (WO_ORE, WO_INGOT, WO_PIN, WO_MEAL, WO_RATION, WO_SCRAP, WO_PAGE, WO_CURIO,
                             WO_CLOTH, WO_FAR, WO_TROPHY, WO_TOOTH, WO_UNLISTED, WO_CHARM, WO_HARD, WO_RIVET)])
WO_ACTIONS = actions(
    act("action.rustmoor.fixture_wo_dig", "prospecting", 1, 60, 10, outputs=[(WO_ORE, 1)]),
    act("action.rustmoor.fixture_wo_smelt", "smithing", 3, 60, 10, [(WO_ORE, 2)], [(WO_INGOT, 1)]),
    act("action.rustmoor.fixture_wo_pin", "tinkering", 8, 60, 10, [(WO_INGOT, 1)], [(WO_PIN, 4)]),
    # A Ration from a grocer meal: the grocer is never locked, so level 1.
    act("action.rustmoor.fixture_wo_cook", "cooking", 1, 60, 10, [(WO_MEAL, 1)], [(WO_RATION, 1)]),
    # Not a source: tailoring is not a Rustmoor Work Order skill.
    act("action.rustmoor.fixture_wo_sew", "tailoring", 1, 60, 10, outputs=[(WO_CLOTH, 1)]),
    # Not a source for a Rustmoor order: a global action.
    act("action.global.fixture_wo_far", "smithing", 1, 60, 10, outputs=[(WO_FAR, 1)]),
    # A level-6 ingot, and a level-1 rivet made from it: the rivet needs 6.
    act("action.rustmoor.fixture_wo_hard_smelt", "smithing", 6, 60, 10, [(WO_ORE, 1)], [(WO_HARD, 1)]),
    act("action.rustmoor.fixture_wo_rivet", "smithing", 1, 60, 10, [(WO_HARD, 1)], [(WO_RIVET, 2)]),
    # Made at level 1, but only from a Curio, which nothing makes or drops.
    act("action.rustmoor.fixture_wo_charm", "tinkering", 1, 60, 10, [(WO_CURIO, 1)], [(WO_CHARM, 1)]),
    act("action.rustmoor.fixture_wo_unlisted", "tinkering", 1, 60, 10, [(WO_ORE, 1)], [(WO_UNLISTED, 1)]))
WO_MONSTERS = monsters(mon(WO_RAT, 2, 6, 36), mon(WO_GAFFER, 10, 9, 36), mon(WO_BOSS, 12, 400, 300, boss=True))
WO_DROPS = drops("drops.rustmoor.fixture_wo",
    table(WO_RAT, 1, 2, [(WO_SCRAP, 0.5, 1, 2), (WO_PAGE, 0.002, 1, 1)]),
    table(WO_GAFFER, 2, 3, [(WO_TOOTH, 0.5, 1, 1)]),
    # A first-kill item is given once: not a source.
    table(WO_BOSS, 9, 9, first_kill=[WO_TROPHY]), pity=[(WO_PAGE, 500)])
WO_ECON = econ2("rustmoor", [(i, False, None, None, ...) for i in
                             (WO_ORE, WO_INGOT, WO_PIN, WO_RATION, WO_SCRAP, WO_CLOTH, WO_FAR, WO_TROPHY,
                              WO_TOOTH, WO_CHARM, WO_HARD, WO_RIVET)]
                + [(WO_MEAL, False, None, None, 2), (WO_PAGE, True, None, None, ...),
                   (WO_CURIO, False, 30, 7, ...)])
WO_REG = json.loads(json.dumps(REG))
WO_REG["qualities"]["favour"] = ["favour.fixture_guild", "favour.board", "favour.stokers",
                                 "favour.counting_house", "favour.gaugers", "favour.chapel"]
WOT = "content/tuning/work-orders-rustmoor.json"
WOD = "content/work_orders/"
def wo_tuning(zone="rustmoor", ceiling=40, ident=None, schema="tuning.work_orders/1"):
    return {"schema": schema, "id": ident or "tuning.%s.work_orders" % zone, "zone": zone,
            "crown_ceiling": ceiling, "derivation": "Fixture value, not a derived ceiling."}
def wo(ident, seal, band, asks, favour=1, crowns=40, act=1, request="Fixture request, handed in to a validator.",
       schema="work_order/1"):
    return {"schema": schema, "id": ident, "revision": 1, "act": act, "seal": seal,
            "band": {"min": band[0], "max": band[1]}, "asks": [dict(item=i, qty=q) for i, q in asks],
            "reward": {"favour": favour, "crowns": crowns}, "request": request}
# Exactly 25 words, with "knockabout", which is not a knock form.
WO_REQUEST_25 = ("The Board thanks you for the ingots and pins, delivered in good order on a knockabout "
                 "day at the gate, and by the Tuesday post.")
WO_BOARD = wo("wo.rustmoor.board.fixture_ingots", "favour.board", (8, 12),
              [(WO_INGOT, 10), (WO_PIN, 8), (WO_ORE, 5)], request=WO_REQUEST_25)
WO_STOKERS = wo("wo.rustmoor.stokers.fixture_rations", "favour.stokers", (2, 6),
                [(WO_RATION, 20), (WO_SCRAP, 12)], crowns=1)
WO_COUNTING = wo("wo.rustmoor.counting_house.fixture_rivets", "favour.counting_house", (10, 20),
                 [(WO_RIVET, 30), (WO_TOOTH, 4)], crowns=25)
WO_GAUGERS = wo("wo.rustmoor.gaugers.fixture_spare_ore", "favour.gaugers", (1, 1), [(WO_ORE, 40)], crowns=10)
def wo_sources(base):
    put(base + REGP, WO_REG)
    put(base + IP, WO_ITEMS)
    put(base + AP, WO_ACTIONS)
    put(base + MP, WO_MONSTERS)
    put(base + DP, WO_DROPS)
    put(base + "content/tuning/economy-rustmoor.json", WO_ECON)

# work_orders pass: one order per Act I seal. Each order meets its band's min
# (BAND_EDGE) exactly: the board's pin is made at 8 (band 8 to 12), the
# stokers' scrap drops at 2 (band 2 to 6), the counting-house tooth drops at
# 10 (band 10 to 20) beside a rivet that needs the level-6 ingot, the
# gaugers' ore at 1 (band 1 to 1); the board pays the ceiling, 40. Rations
# come from a grocer meal.
WOP = "work_orders/pass/"
wo_sources(WOP)
put(WOP + WOT, wo_tuning())
for order in (WO_BOARD, WO_STOKERS, WO_COUNTING, WO_GAUGERS):
    put(WOP + WOD + order["id"] + ".json", order)
# work_orders pass-empty: no orders, so a null ceiling is not yet a failure
# (the real tree before part 2).
put("work_orders/pass-empty/" + WOT, wo_tuning(ceiling=None))
put("work_orders/pass-empty/" + REGP, WO_REG)

# work_orders fail: each order breaks one rule (see its name).
WOF = "work_orders/fail/"
wo_sources(WOF)
put(WOF + WOT, wo_tuning())
put(WOF + "content/tuning/work-orders-thunderhead.json", wo_tuning("thunderhead", ceiling=None))
# The id names cinderworks but the zone is global.
put(WOF + "content/tuning/work-orders-global.json", wo_tuning("global", ceiling=10,
                                                              ident="tuning.cinderworks.work_orders"))
put(WOF + "content/tuning/work-orders-old.json", wo_tuning("cinderworks", schema="tuning.work_orders/0"))
# Band 3 to 20: every rule-breaking order below asks only for items made or
# dropped at level 3 or under (ore 1, page 2, ingot 3), so it breaks one rule.
B = (3, 20)
for order in (
    wo("wo.rustmoor.stokers.fixture_id_form", "favour.board", B, [(WO_ORE, 1)]),
    wo("wo.rustmoor.fixture_nobody.fixture_unknown_seal", "favour.fixture_nobody", B, [(WO_ORE, 1)]),
    wo("wo.rustmoor.chapel.fixture_later_seal", "favour.chapel", B, [(WO_ORE, 1)]),
    wo("wo.rustmoor.board.fixture_act_two", "favour.board", B, [(WO_ORE, 1)], act=2),
    wo("wo.rustmoor.board.fixture_favour_two", "favour.board", B, [(WO_ORE, 1)], favour=2),
    wo("wo.rustmoor.board.fixture_favour_zero", "favour.board", B, [(WO_ORE, 1)], favour=0),
    wo("wo.rustmoor.board.fixture_over_ceiling", "favour.board", B, [(WO_ORE, 1)], crowns=41),
    wo("wo.rustmoor.board.fixture_band_reversed", "favour.board", (8, 3), [(WO_ORE, 1)]),
    wo("wo.rustmoor.board.fixture_band_outside", "favour.board", (15, 25), [(WO_ORE, 1)]),
    wo("wo.rustmoor.board.fixture_twice", "favour.board", B, [(WO_ORE, 1), (WO_INGOT, 1), (WO_ORE, 2)]),
    wo("wo.rustmoor.board.fixture_bound", "favour.board", B, [(WO_PAGE, 1)]),
    wo("wo.rustmoor.board.fixture_unlisted", "favour.board", B, [(WO_UNLISTED, 1)]),
    # Nothing in Rustmoor makes or drops these: a Curio, a grocer item asked
    # directly, a tailoring output, a global action's output, a boss's
    # first-kill item and an item made only from a Curio. A ghost item is
    # the references check's, so it is not reported here.
    wo("wo.rustmoor.board.fixture_no_source", "favour.board", B,
       [(WO_CURIO, 1), (WO_MEAL, 1), (WO_CLOTH, 1), (WO_FAR, 1), (WO_TROPHY, 1), (WO_CHARM, 1),
        ("item.rustmoor.fixture_wo_ghost", 1)]),
    # Above the band's min but within its max: the pin (8), the gaffer's
    # tooth (10) and the rivet, made at 1 from the level-6 ingot (6), all
    # asked in band 5 to 12. A player at level 5 cannot fill it.
    wo("wo.rustmoor.board.fixture_above_band", "favour.board", (5, 12), [(WO_PIN, 1), (WO_TOOTH, 1), (WO_RIVET, 1)]),
    # Thunderhead: ceiling null, and no Work Order skills, so its items are
    # not sourced. Cinderworks: no tuning file. Global: no zone band.
    wo("wo.thunderhead.board.fixture_null_ceiling", "favour.board", (45, 50), [(WO_ORE, 1)]),
    wo("wo.cinderworks.board.fixture_no_ceiling", "favour.board", (20, 25), [(WO_ORE, 1)]),
    wo("wo.global.board.fixture_no_band", "favour.board", (1, 5), [(WO_ORE, 1)], crowns=5)):
    put(WOF + WOD + order["id"].rsplit(".", 1)[1] + ".json", order)
put(WOF + WOD + "old.json", wo("wo.rustmoor.board.fixture_old", "favour.board", B, [(WO_ORE, 1)], schema="work_order/0"))
nr = wo("wo.rustmoor.board.fixture_misshapen", "favour.board", B, [(WO_ORE, 1)]); del nr["request"]
put(WOF + WOD + "misshapen.json", nr)
# work_orders fail-tuning: two tuning files for one zone; the order there
# has no single ceiling.
WFT = "work_orders/fail-tuning/"
wo_sources(WFT)
put(WFT + WOT, wo_tuning())
put(WFT + "content/tuning/work-orders-rustmoor-2.json", wo_tuning(ceiling=60))
put(WFT + WOD + "gaugers.json", WO_GAUGERS)
# work_orders fail-registry: an order, and no docs/canon/qualities.json.
WFR = "work_orders/fail-registry/"
put(WFR + WOT, wo_tuning())
put(WFR + WOD + "gaugers.json", WO_GAUGERS)

# schema pass: an order and its tuning file at home.
put("schema/pass/" + WOD + "board.json", WO_BOARD)
put("schema/pass/" + WOT, wo_tuning())
# schema fail-work-order: shapes, and both families out of place.
SW = "schema/fail-work-order/content/"
put(SW + "work_orders/bad.json", {"schema": "work_order/1", "id": "wo.rustmoor.board", "act": 4,
    "seal": "board", "band": {"min": 0, "max": 101, "mid": 5}, "asks": [],
    "reward": {"favour": -1, "crowns": 0, "gear": "item.rustmoor.fixture_wo_pin"},
    "request": "Two lines,\nnot one.", "tier": 1})
put(SW + "work_orders/asks.json", wo("wo.Rustmoor.board.fixture_asks", "favour.board", (1.5, 5),
    [("monster.rustmoor.fixture_wo_rat", 1), (WO_ORE, 0)], crowns=2.5, request=" "))
put(SW + "work_orders/empty.json", wo("wo.foundry.board.fixture_empty", "favour.board", (1, 5), [(WO_ORE, 1)],
                                      request=""))
put(SW + "work_orders/not-an-order.json", items(("item.rustmoor.fixture_wo_misplaced", "Misplaced",
                                                "Item file in the work orders directory.")))
put(SW + "storylets/order.json", wo("wo.rustmoor.board.fixture_stray", "favour.board", (1, 5), [(WO_ORE, 1)]))
put(SW + "tuning/work-orders-bad.json", {"schema": "tuning.work_orders/1", "id": "tuning.rustmoor.work_orders_x",
    "zone": "foundry", "crown_ceiling": 0, "notes": []})
put(SW + "tuning/work-orders-unset.json", {"schema": "tuning.work_orders/1", "id": "tuning.global.work_orders",
    "zone": "global"})
put(SW + "work_orders/tuning.json", wo_tuning("cinderworks"))

# provenance pass: an order and its tuning file each take a row.
with open(os.path.join(F, "provenance/pass/content/provenance.json")) as fh:
    PREG = json.load(fh)
PREG["rows"] += [row(WO_BOARD["id"], WOD + "board.json", kind="work_order"),
                 row("tuning.rustmoor.work_orders", WOT, revision=None)]
put("provenance/pass/content/provenance.json", PREG)
put("provenance/pass/" + WOD + "board.json", WO_BOARD)
put("provenance/pass/" + WOT, wo_tuning())
# provenance fail-work-order: an order with no row, an order with two rows,
# and a row at an order file that does not exist.
PVW = "provenance/fail-work-order/"
put(PVW + WOD + "board.json", WO_BOARD)
put(PVW + WOD + "stokers.json", WO_STOKERS)
put(PVW + "content/provenance.json", {"schema": "provenance/3", "rows": [
    row(WO_STOKERS["id"], WOD + "stokers.json", kind="work_order"),
    row(WO_STOKERS["id"], WOD + "stokers.json", kind="work_order"),
    row("wo.rustmoor.gaugers.fixture_gone", WOD + "gone.json", kind="work_order")]})

# references pass: an order's asks name items that exist; fail: a ghost item
# and a monster id where an item belongs.
put("references/pass/" + WOD + "ore.json", wo("wo.global.board.fixture_ore", "favour.board", (1, 5), [(ORE, 3)]))
put(R + "work_orders/ghost.json", wo("wo.global.board.fixture_ghost", "favour.board", (1, 5),
    [(ORE, 1), ("item.global.fixture_wo_ghost", 2), (RAT, 1)]))

# style pass: a request of exactly 25 words with "delved" and "players";
# style fail: 26 words, and banned phrases in any case.
put(SYP + WOD + "limit.json", wo("wo.rustmoor.board.fixture_limit", "favour.board", (1, 5), [(WO_ORE, 1)],
    request=words(22) + " delved, players cheered."))
put(SYF + WOD + "long.json", wo("wo.rustmoor.board.fixture_long", "favour.board", (1, 5), [(WO_ORE, 1)],
    request=words(26)))
put(SYF + WOD + "banned.json", wo("wo.rustmoor.board.fixture_banned", "favour.board", (1, 5), [(WO_ORE, 1)],
    request="A TESTAMENT to the player, and a tapestry of ingots."))

# reveal pass: an act 1 request with "knockabout", and an act 2 request with
# knock forms. reveal fail: knock forms in act 1, and an order with no act.
put(RVP + WOD + "knockabout.json", wo("wo.rustmoor.board.fixture_knockabout", "favour.board", (1, 5), [(WO_ORE, 1)],
    request="A knockabout week; bring ore."))
put(RVP + WOD + "knock.json", wo("wo.rustmoor.board.fixture_knock", "favour.board", (1, 5), [(WO_ORE, 1)], act=2,
    request="Something knocks. Bring ore anyway."))
put(RVF + WOD + "knock.json", wo("wo.rustmoor.board.fixture_knock", "favour.board", (1, 5), [(WO_ORE, 1)],
    request="Something is Knocking below; bring a KNOCKER."))
na = wo("wo.rustmoor.board.fixture_no_act", "favour.board", (1, 5), [(WO_ORE, 1)], request="Bring ore.")
del na["act"]
put(RVF + WOD + "no-act.json", na)

# ---- work order 024, section 4: ledger_page/1, Hester's Ledger page texts.
# Rustmoor, with every item and page name prefixed fixture_; the prose is
# fixture prose, not Hester's. A page file is named for its id
# (content/ledger/<id without "ledger.">.json) unless it is there to be
# misnamed.
LGD = "content/ledger/"
LG_ITEM_1, LG_ITEM_2 = "item.rustmoor.fixture_ledger_page_1", "item.rustmoor.fixture_ledger_page_2"
LG_ITEMS = items((LG_ITEM_1, "Fixture Page 1", "A fixture page, read by a validator."),
                 (LG_ITEM_2, "Fixture Page 2", "A fixture page, read by a validator."))
LGIP = "content/items/ledger.json"
def page(ident, item, layer=1, title="A fixture page", text="Fixture prose, in a fixture hand.",
         schema="ledger_page/1"):
    return {"schema": schema, "id": ident, "item": item, "reveal_layer": layer, "title": title, "text": text}
def put_page(base, pg, name=None):
    put(base + LGD + (name or pg["id"].split(".", 1)[1]) + ".json", pg)
GOOD_PAGE = page("ledger.rustmoor.fixture_page_1", LG_ITEM_1)

# schema pass: a page at its own file name, with a multi-line text.
put_page("schema/pass/", page("ledger.rustmoor.fixture_page_1", LG_ITEM_1,
                              text="First paragraph.\n\nSecond paragraph."))
# schema fail-ledger: no text; a blank title and an empty text; a two-line
# title; a malformed id and item; layer 4 and a field the schema does not
# know (revision included); a whole-file layer of the wrong type; a page at
# the wrong file name; a page under content/storylets/; an item file under
# content/ledger/.
SL = "schema/fail-ledger/"
nt = page("ledger.rustmoor.fixture_no_text", LG_ITEM_1); del nt["text"]
put_page(SL, nt)
put_page(SL, page("ledger.rustmoor.fixture_blank", LG_ITEM_1, title=" ", text=""))
put_page(SL, page("ledger.rustmoor.fixture_two_lines", LG_ITEM_1, title="Two lines,\nnot one."))
put(SL + LGD + "bad-id.json", page("ledger.foundry.Page", "monster.rustmoor.fixture_rat"))
put_page(SL, dict(page("ledger.rustmoor.fixture_layer_four", LG_ITEM_1, layer=4), revision=1, act=1))
put_page(SL, page("ledger.rustmoor.fixture_layer_text", LG_ITEM_1, layer="1"))
put(SL + LGD + "page_1.json", page("ledger.rustmoor.fixture_misnamed", LG_ITEM_1))
put(SL + LGD + "global.fixture_wrong_zone.json", page("ledger.rustmoor.fixture_wrong_zone", LG_ITEM_1))
put(SL + "content/storylets/rustmoor.fixture_stray.json", page("ledger.rustmoor.fixture_stray", LG_ITEM_1))
put(SL + LGD + "rustmoor.fixture_items.json", items(("item.rustmoor.fixture_ledger_misplaced", "Misplaced",
                                                     "Item file in the ledger directory.")))

# references pass: a page names an item that exists; fail-ledger: a page
# names an item nothing defines, and two pages name the same item.
put("references/pass/" + LGIP, LG_ITEMS)
put_page("references/pass/", GOOD_PAGE)
RL = "references/fail-ledger/"
put(RL + LGIP, LG_ITEMS)
put_page(RL, GOOD_PAGE)
put_page(RL, page("ledger.rustmoor.fixture_page_1_again", LG_ITEM_1))
put_page(RL, page("ledger.rustmoor.fixture_ghost", "item.rustmoor.fixture_ledger_ghost"))
put_page(RL, page("ledger.rustmoor.fixture_page_2", LG_ITEM_2))

# reveal pass: a layer 1 page with "knockabout" (not a knock form), a layer 2
# page with knock forms (allowed from act 2), and a layer 0 page.
put_page(RVP, page("ledger.rustmoor.fixture_knockabout", LG_ITEM_1, title="A knockabout week",
                   text="A knockabout week at the gauges."))
put_page(RVP, page("ledger.rustmoor.fixture_knocking", LG_ITEM_2, layer=2, title="It knocks",
                   text="Something is knocking below. Knockers, all of them."))
put_page(RVP, page("ledger.global.fixture_plain", LG_ITEM_1, layer=0))
# reveal fail-ledger: a layer 1 page with knock forms in its title and text,
# in any case; a layer 0 page with one; layers 4 and 5; a page with no
# reveal_layer, one with a layer that is not a whole number, and one with an
# unknown layer.
RVL = "reveal/fail-ledger/"
put_page(RVL, page("ledger.rustmoor.fixture_layer_one", LG_ITEM_1, title="The KNOCK",
                   text="Seventy fathoms.\nSomething is Knocking below."))
put_page(RVL, page("ledger.rustmoor.fixture_layer_zero", LG_ITEM_1, layer=0, text="It knocked twice."))
put_page(RVL, page("ledger.rustmoor.fixture_layer_four", LG_ITEM_1, layer=4))
put_page(RVL, page("ledger.rustmoor.fixture_layer_five", LG_ITEM_1, layer=5, text="It knocked."))
nl = page("ledger.rustmoor.fixture_unlayered", LG_ITEM_1); del nl["reveal_layer"]
put_page(RVL, nl)
put_page(RVL, page("ledger.rustmoor.fixture_half_layer", LG_ITEM_1, layer=1.5))
put_page(RVL, page("ledger.rustmoor.fixture_layer_nine", LG_ITEM_1, layer=9))

# style pass: "delved" is not "delve", "players" is not "the player", and a
# 400-word text and 30-word title pass while no word limit is set (the run
# warns limit-unset; a pass fixture may warn).
put_page(SYP, page("ledger.rustmoor.fixture_long", LG_ITEM_1, title=words(30),
                   text="You delved, and the players cheered.\n\n" + words(400)))
# style fail-ledger: banned phrases in a title and a text, in any case and
# across a line break; "the player" in a text; and the limit-unset warning.
SYL = "style/fail-ledger/"
put(SYL + STYP, STYLE_MD)
put_page(SYL, page("ledger.rustmoor.fixture_banned", LG_ITEM_1, title="A Tapestry of gauges",
                   text="A testament\nto the Board. Little did you know."))
put_page(SYL, page("ledger.rustmoor.fixture_player", LG_ITEM_2, title="Readings",
                   text="The player reads the gauge."))

# provenance pass: a page Jeremy wrote takes one row, drafted_by "jeremy"
# and model null, with a null revision (the page has no revision field).
def human_row(ident, path, kind):
    r = row(ident, path, revision=None, kind=kind)
    r.update(drafted_by="jeremy", model=None, work_order="docs/work-orders/024-act1-spine-by-jeremy.md",
             history=[{"at": "2026-10-24T18:00:00Z", "status": "drafted", "by": "jeremy"}])
    return r
LG_PATH = LGD + "rustmoor.fixture_page_1.json"
with open(os.path.join(F, "provenance/pass/content/provenance.json")) as fh:
    PREG = json.load(fh)
PREG["rows"] += [human_row(GOOD_PAGE["id"], LG_PATH, "ledger_page")]
put("provenance/pass/content/provenance.json", PREG)
put_page("provenance/pass/", GOOD_PAGE)
# provenance fail-ledger: a page with no row, a page with two rows, and a row
# at a page file that does not exist.
PVL = "provenance/fail-ledger/"
put_page(PVL, GOOD_PAGE)
put_page(PVL, page("ledger.rustmoor.fixture_page_2", LG_ITEM_2))
put(PVL + "content/provenance.json", {"schema": "provenance/3", "rows": [
    human_row("ledger.rustmoor.fixture_page_2", LGD + "rustmoor.fixture_page_2.json", "ledger_page"),
    human_row("ledger.rustmoor.fixture_page_2", LGD + "rustmoor.fixture_page_2.json", "ledger_page"),
    human_row("ledger.rustmoor.fixture_page_9", LGD + "rustmoor.fixture_page_9.json", "ledger_page")]})

# ---- retirement (provenance/3): a retired row keeps its row instead of being
# erased. provenance pass-retired: a retired row at a file that no longer
# exists, a retired row whose pointer no longer resolves and whose revision no
# longer matches, and a retired row at the same whole file as its replacement
# (a new id, with a null pointer) all pass.
PVR = "provenance/pass-retired/"
put(PVR + CP, curve("fixture.pass.curve_v2"))
put(PVR + "content/provenance.json", {"schema": "provenance/3", "rows": [
    row("fixture.pass.curve_v2", CP),
    row("fixture.pass.curve_v2_ref", CP, "/reference_action"),
    retired(row("fixture.pass.curve_v1", CP, revision=7)),
    retired(row("fixture.pass.curve_v1_part", CP, "/withdrawn_part", revision=4)),
    retired(row("fixture.pass.withdrawn", "content/tuning/withdrawn.json"), reason="Fixture: withdrawn."),
    dict(retired(row("fixture.pass.retired_from_approved", "content/tuning/gone.json")),
         status="retired", approved_by="jeremy", approved_at="2026-10-22T12:00:00Z")]})
# provenance pass-provenance-2: a provenance/2 register (no "retirement"
# field) is accepted, with a warning, while ACCEPT_PROVENANCE_2 is on.
PV2 = "provenance/pass-provenance-2/"
put(PV2 + CP, curve("fixture.pass.xp_curve"))
R2 = [row("fixture.pass.xp_curve", CP), row("fixture.pass.xp_curve_ref", CP, "/reference_action")]
for r2 in R2: del r2["retirement"]
put(PV2 + "content/provenance.json", {"schema": "provenance/2", "rows": R2})
# provenance fail-retired: a non-retired row at a missing file still fails; a
# retired id reused by a new row; content on disk carrying a retired id; a
# retired row with no retirement record; a retirement record on a live row; a
# retirement that is not the last history entry; a retirement with no reason.
PVF = "provenance/fail-retired/"
put(PVF + CP, curve("fixture.fail.curve_v1"))
put(PVF + "content/tuning/reused.json", {"schema": "tuning.xp_curve/1", "id": "fixture.fail.reused_v2", "revision": 1})
NOREC = retired(row("fixture.fail.no_record", "content/tuning/gone-a.json")); NOREC["retirement"] = None
STRAY = row("fixture.fail.stray_record", "content/tuning/reused.json", "/revision")
STRAY["retirement"] = {"at": RETIRED_AT, "by": "jeremy", "reason": "Fixture."}
STALE = retired(row("fixture.fail.stale_history", "content/tuning/gone-b.json"))
STALE["history"] = STALE["history"] + [{"at": "2026-10-24T13:00:00Z", "status": "drafted", "by": "draftsman"}]
put(PVF + "content/provenance.json", {"schema": "provenance/3", "rows": [
    retired(row("fixture.fail.curve_v1", CP)),
    row("fixture.fail.curve_v1_ref", CP, "/reference_action"),
    row("fixture.fail.ghost_live", "content/tuning/missing.json"),
    retired(row("fixture.fail.reused", "content/tuning/old-reused.json")),
    row("fixture.fail.reused", "content/tuning/reused.json", "/id"),
    row("fixture.fail.reused_v2", "content/tuning/reused.json"),
    NOREC, STRAY, STALE,
    retired(row("fixture.fail.no_reason", "content/tuning/gone-c.json"), reason="")]})

# ---- dotfiles: every check skips dotfiles and dot-directories under content/
# (lib.walk_files). Each pass fixture gets a dotfile that is not JSON and a
# file in a dot-directory that every check would fail on if it read it: it
# declares an unknown monster schema, holds an id with no register row, and
# repeats an id. The names are not gitignored (.DS_Store is), so they are
# committed and the proof survives a clone. A hidden gear/9 file does the
# same for the combat check.
for check in ("schema", "provenance", "xp_curve", "references", "pacing", "drops", "combat", "start",
              "qualities", "story_graph", "reveal", "style", "work_orders"):
    put(check + "/pass/content/.notes.json", "{ not json, as a Finder or editor file would be\n")
    put(check + "/pass/content/monsters/.cache/stray.json", {"schema": "monster/9", "id": "fixture.hidden.stray",
        "monsters": [{"id": "fixture.hidden.stray"}]})
    put(check + "/pass/content/gear/.cache/stray.json", {"schema": "gear/9", "id": "gear.global.fixture_hidden"})

# Decision 28: the client strings in the reveal guard, and the clearance cut.
# The guarded word comes from the guard, so this file never has to spell it.
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "canon"))
import check_reveal
import cut_clearance
GUARDED = check_reveal.REVEAL_WORDS[0][1][0]
# The clearance cut's Act I hard-limit words, one form each, taken from the cut
# so this file never has to spell them.
HARD_LIMIT = {name.split("-", 2)[2].replace("-", ""): forms[0].capitalize()
              for name, forms, _limit in cut_clearance.HARD_LIMIT_WORDS}
CLIENT = "engine/packages/client/"
CLIENT_GLOSSARY = 'export const glossary = {\n  boiler: "Your workshop\'s steam.",\n};\n'
CLIENT_GUIDE = ('export function Guide() {\n  return <Text style={ui.card}>Press Start.</Text>;\n}\n')
# reveal pass: the word only where a player never reads it. Every line of this
# file would be a false hit for a plain search.
RVC = "reveal/pass/" + CLIENT
put(RVC + "src/glossary.ts", CLIENT_GLOSSARY)
put(RVC + "src/Guide.tsx", CLIENT_GUIDE)
put(RVC + "src/Quiet.tsx", """// A comment may say W: comments never reach the screen.
/* W, in a block comment too. */
import { W } from "./W";
import type { Thing } from "./W";
const art = require("../assets/W.png");
export type Kind = "W" | "other";
const W_ID = "item.rustmoor.W";
const place = `job:${W}`;
const table = { W: 1, "W": 2, id: "W", kind: "W" };
function W(x: Kind): number {
  if (x === "W") return table["W"];
  switch (x) {
    case "W":
      return 1 < 2 ? 3 : 4;
  }
  return x.replace(/"W/g, "").length;
}
export function Quiet() {
  return (
    <View key="W" className="W W" testID="W" style={{ fontFamily: W_ID }}>
      {/* W, in a JSX comment. */}
      <Text>{W("other")}</Text>
    </View>
  );
}
""".replace("W", GUARDED))
put(RVC + "public/terms.html", """<html><head><title>Terms</title><style>.W { color: red; }</style>
<script>const W = 1;</script></head><body><!-- W --><p class="W">Plain terms.</p></body></html>
""".replace("W", GUARDED))
# reveal fail: the word in every place a player can read it.
RVCF = "reveal/fail-client/" + CLIENT
put(RVCF + "App.tsx", 'export const title = "W at the door";\n'.replace("W", GUARDED))
put(RVCF + "src/glossary.ts", CLIENT_GLOSSARY.replace("Your workshop\\'s steam.", "A W in the pipes.".replace("W", GUARDED)).replace("Your workshop's steam.", "A W in the pipes.".replace("W", GUARDED)))
put(RVCF + "src/Guide.tsx", """export const goal = "Answer the W.";
export const hint = (n: number) => `Listen for ${n} W sounds`;
export const label = "W";
export const pick = (a: boolean) => (a ? "W" : "quiet");
export function Guide() {
  return (
    <Text title="A W" aria-label={"W now"}>
      Mind the
      W below
      <Text>{"W"}</Text>
    </Text>
  );
}
""".replace("W", GUARDED))
put(RVCF + "public/privacy.html", "<html><body><p>Plain.</p>\n<p>W text.</p></body></html>\n".replace("W", GUARDED))
put(RVCF + "src/Broken.tsx", 'export const text = "never closed;\n')
# reveal fail: an engine with the known client files gone.
put("reveal/fail-client-moved/engine/packages/client/src/Other.tsx", "export const a = 1;\n")

GDD = """# A Fixture Design

## 1. Summary

A plain line with no marker.

- The FIXTURE-SECRET reaches you in Acts I to III.

## 2. World

Safe world line.

Safe sentence kept, by Mrs. Fixture. The %(steeped)s are a FIXTURE-SECRET sentence. Another safe sentence kept.

- Safe list sentence kept. The FIXTURE-SECRET %(capsule)s sentence!

A safe sentence kept. The FIXTURE-SECRET %(offhour)s, and the %(hearth)s.

%(haze)s alone, on a FIXTURE-SECRET line.

The short version, for the team only: FIXTURE-SECRET.

| Term | Meaning |
| --- | --- |
| Safe term | Kept |
| %(notation)s | FIXTURE-SECRET glossary entry |

Later, in Act IV, there is a FIXTURE-SECRET.

%(word)s FIXTURE-SECRET line.

## 3. Factions

### Factions

| Faction | Wants |
| --- | --- |
| The Fixture Guild | Rent |

### Characters

| Character | Who they are | What they are hiding |
| --- | --- | --- |
| Ada | A clerk | FIXTURE-SECRET one |
| Bo | Appears in Act II, FIXTURE-SECRET | FIXTURE-SECRET two |

FIXTURE-SECRET paragraph under the table.

### How the cast is used

Safe cast line.

## 4. Storyline

Opening line.

Opening FIXTURE-SECRET line, naming Layer 4.

### The truth, and when players learn it

| Layer | Truth | When |
| --- | --- | --- |
| 1 | Safe truth | Prologue |
| 2 | FIXTURE-SECRET truth | Later |
| 5 | FIXTURE-SECRET truth | Never |

### Prologue: A Fixture

Safe prologue line.

### Act I: A Fixture

1. Safe beat.

### Act II: FIXTURE-SECRET

1. FIXTURE-SECRET beat.

### Act III: FIXTURE-SECRET

1. FIXTURE-SECRET beat.

### Ambitions

FIXTURE-SECRET ambition with no marker at all.

### A subsection added later

FIXTURE-SECRET, cut by the keep-list.

## 5. Narrative

Safe narrative line.

### A heading naming Act V, FIXTURE-SECRET

FIXTURE-SECRET under that heading, with no marker on this line.

### Safe after

| Bracket | Detail |
| --- | --- |
| Act I | Safe row |
| Act III | FIXTURE-SECRET row |

## 13. Appendices

### A. Samples

#### A.1 Safe sample

Safe sample line.

#### A.2 A later sample

FIXTURE-SECRET first line, with no marker.

Sits in Act II.

### B. After the samples

Safe appendix line.
""" % dict(HARD_LIMIT, word=GUARDED.capitalize())

REVEALS = """# The reveal schedule, Layers 1 to 3

Source: a fixture.

Preface line with no marker.

This file holds Layers 1 to 3, and FIXTURE-SECRET.

| Layer | Truth | Earliest |
| --- | --- | --- |
| 0 | Safe layer | Prologue |
| 1 | Safe layer | Act I |
| 2 | FIXTURE-SECRET layer | Later |
| 3 | FIXTURE-SECRET layer | Later |

## Writing against a layer

FIXTURE-SECRET with no marker, below the table.
"""

def clearance(base, gdd=GDD, reveals=REVEALS, gdd_slice=None, reveals_slice=None):
    """A root with both sources and both slices, each slice the fresh cut of
    GDD and REVEALS unless given. False leaves a slice out."""
    put(base + "docs/gdd.md", gdd)
    put(base + "docs/canon/reveals.md", reveals)
    if reveals_slice is not False:
        put(base + cut_clearance.REVEALS_SLICE, reveals_slice or GOOD_REVEALS_SLICE)
    if gdd_slice is not False:
        put(base + cut_clearance.GDD_SLICE, gdd_slice or GOOD_GDD_SLICE)
GOOD_REVEALS_SLICE = cut_clearance.cut_reveals(REVEALS)[1]
GOOD_GDD_SLICE = cut_clearance.cut_gdd(GDD)[1]
clearance("clearance/pass/")
# clearance fail: a hand edit. Every marker kind, in a slice that is then also
# stale, and one slice with its header gone.
clearance("clearance/fail/", gdd_slice=GOOD_GDD_SLICE + """
This is Layer 2 material.
Layers 1 to 3 are here, and layer four.
Act III, and Acts I to II, and Act 4.
| Character | What they are hiding |
A %s line.

| Layer | Truth |
| --- | --- |
| 1 | Allowed |
| 2 | Not allowed |
For the team only.
%s
""" % (GUARDED, "\n".join("A %s line." % forms[-1] for _n, forms, _l in cut_clearance.HARD_LIMIT_WORDS)), reveals_slice=GOOD_REVEALS_SLICE.replace(cut_clearance.GENERATED_LINE, "A hand edit."))
# clearance fail: the sources moved on and nobody regenerated.
clearance("clearance/fail-stale/", gdd=GDD.replace("Safe world line.", "A newer world line."),
          reveals=REVEALS.replace("Preface line with no marker.", "A newer preface."))
# clearance fail: nobody generated them.
clearance("clearance/fail-missing/", gdd_slice=False, reveals_slice=False)
# clearance fail, fail closed: each required marker gone from a source.
clearance("clearance/fail-cut-reveals/", reveals=REVEALS.replace("| 1 | Safe layer | Act I |\n", ""))
clearance("clearance/fail-cut-act/", gdd=GDD.replace("### Act II: FIXTURE-SECRET", "### Second: FIXTURE-SECRET"))
clearance("clearance/fail-cut-hiding/", gdd=GDD.replace("What they are hiding", "Their secret"))
clearance("clearance/fail-cut-rows/", gdd=GDD.replace("| 2 | FIXTURE-SECRET truth | Later |\n", "").replace("| 5 | FIXTURE-SECRET truth | Never |\n", ""))
