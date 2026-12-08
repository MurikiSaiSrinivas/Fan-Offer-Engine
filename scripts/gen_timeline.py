"""Builds data/timeline.json: 8 daily stale cart exports (day 0 to day 7) for a
week in the life of the Seawolves ticket office, plus what fans did each day.

Carts are stored here with real times (hours since the day 0 pull) and match
days, then rendered the way the ticketing export shows them each morning
("26 hrs ago", "in 18 days"). Run: python3 scripts/gen_timeline.py
"""
import json, os

DAYS = 8
# Section fill by (opponent, section): sold % per day. Upper Deck vs Austin fills up over the week.
SOLD = {
    ("Austin", "Upper Deck"): [41, 44, 48, 53, 58, 63, 66, 70],
    ("San Diego", "Upper Deck"): [36, 37, 39, 40, 42, 43, 45, 46],
    ("Houston", "Lower Bowl"): [88, 89, 90, 92, 93, 95, 96, 97],
    ("Houston", "Upper Deck"): [33, 34, 35, 36, 38, 40, 42, 44],
    ("Miami", "Upper Deck"): [30, 31, 32, 33, 34, 35, 36, 37],
    ("Chicago", "Upper Deck"): [45, 46, 47, 49, 50, 52, 53, 55],
    ("Utah", "Upper Deck"): [35, 36, 37, 38, 39, 40, 41, 42],
    ("Austin", "Club"): [78, 79, 80, 82, 83, 84, 86, 87],
    ("Anthem", "Upper Deck"): [38, 39, 40, 41, 42, 43, 44, 45],
    ("Old Glory", "Lower Bowl"): [90, 91, 93, 95, 96, 97, 98, 98],
    ("New England", "Upper Deck"): [34, 35, 36, 37, 38, 39, 40, 41],
}
MATCH_DAY = {"Austin": 21, "San Diego": 25, "Houston": 6, "Miami": 30, "Chicago": 10, "Utah": 28, "Anthem": 16, "Old Glory": 3, "New England": 8}

FIRST = dict(lifetimeTickets="0", lastPurchase="Never", shopSpend12mo="$0", seasonPass="No")
ACTIVE = dict(lifetimeTickets="8", lastPurchase="35 days ago", shopSpend12mo="$70", seasonPass="No")
LAPSED = dict(lifetimeTickets="3", lastPurchase="260 days ago", shopSpend12mo="$0", seasonPass="No")

carts = []
def cart(cid, fan, opp, section, abandoned_h, value, profile, seats="2", source="Web", email="Yes", push="No",
         match_day=None, sold_override=None, fan_id=None, scenario=""):
    carts.append(dict(cid=cid, fan=fan, opp=opp, section=section, at=abandoned_h, value=value, profile=profile,
                      seats=seats, source=source, email=email, push=push, match_day=match_day or MATCH_DAY[opp],
                      sold_override=sold_override or {}, fan_id=fan_id or fan, scenario=scenario))

# hours are relative to the day 0 pull (9 am). Day d pull is at 24*d.
cart("W-01", "F-3101", "Austin", "Upper Deck", -5, "$120", FIRST, scenario="First time buyer, slow section, 21 days out. Gets a 5% code; uses it on day 1 if it was sent.")
cart("W-02", "F-3102", "Houston", "Lower Bowl", -8, "$140", ACTIVE, scenario="Active merch buyer, fast section. Buys on their own on day 1.")
cart("W-03", "F-3103", "Miami", "Upper Deck", 23, "$80", FIRST, scenario="Abandons 1 hr before the day 1 pull: deferred, then a code on day 2.")
cart("W-04", "F-3104", "Chicago", "Upper Deck", -4, "$90", FIRST, scenario="Two matches. The nearer one (Chicago) gets the offer.")
cart("W-05", "F-3104", "Utah", "Upper Deck", -4, "$90", FIRST, scenario="Second match waits behind Chicago, then the cap. Comes back on day 6.")
cart("W-06", "F-3104", "Utah", "Upper Deck", 6 * 24 - 3, "$90", FIRST, scenario="Fan returns to the Utah cart on day 6. Can it get an offer once the 7 day cap ends on day 7?")
cart("W-07", "F-3105", "Anthem", "Upper Deck", -6, "$100", FIRST, scenario="5% code on day 0. Leave it waiting: by day 3 the match is 13 days out, the seat is more at risk, and the rules would give 10%.")
cart("W-08", "F-3106", "Old Glory", "Lower Bowl", -10, "$95", dict(ACTIVE, shopSpend12mo="$0"), scenario="Match in 3 days. Reminder expires 24 hrs before kickoff (day 2).")
cart("W-09", "F-3107", "Miami", "Upper Deck", -7, "$110", LAPSED, scenario="Lapsed fan gets a 10% code. Opts out of email on day 2.")
cart("W-10", "F-3108", "San Diego", "Upper Deck", -150, "$85", LAPSED, scenario="Cart is already 6 days old. The offer expires on day 1 when intent fades.")
cart("W-11", "F-3109", "Austin", "Club", 3 * 24 - 5, "$480", dict(lifetimeTickets="44", lastPurchase="12 days ago", shopSpend12mo="$300", seasonPass="Yes"), seats="6", email="Yes", push="Yes", scenario="Season pass holder with a $480 cart shows up on day 3: salesperson call.")
cart("W-12", "F-3110", "Austin", "Upper Deck", 5 * 24 - 4, "$120", FIRST, scenario="Same section as F-3101, but on day 5 it is 63% sold: no code anymore, just a reminder.")
cart("W-13", "F-3111", "Utah", "Upper Deck", 2 * 24 - 6, "$90", dict(ACTIVE, lifetimeTickets="9"), scenario="Regular in a slow section: loyalty perk.")
cart("W-14", "F-3112", "Chicago", "Upper Deck", -3, "$90", FIRST, scenario="5% code on day 0. Comes back and abandons again on day 3: still one offer per match, ever.")
cart("W-15", "F-3112", "Chicago", "Upper Deck", 3 * 24 - 2, "$90", FIRST, scenario="Second abandon of the same match by F-3112.")
cart("W-16", "F-3113", "San Diego", "Upper Deck", 4 * 24 - 5, "$90", FIRST, sold_override={4: "N/A", 5: "N/A", 6: "N/A", 7: "N/A"}, scenario="Sold % missing in the export from day 4: reminder only, no code.")
cart("W-17", "Guest (no Fan ID)", "Miami", "Upper Deck", 24 - 6, "$70", dict(lifetimeTickets="Unknown", lastPurchase="Unknown", shopSpend12mo="Unknown", seasonPass="No"), fan_id="guest-unmatched", scenario="Guest checkout nobody can identify: skipped.")
cart("W-18", "F-3115", "New England", "Upper Deck", 6 * 24 - 5, "$80", FIRST, scenario="First time buyer abandons 2 days before kickoff: reminder, no late discount.")
cart("W-19", "F-3101", "San Diego", "Upper Deck", 4 * 24 - 6, "$90", FIRST, scenario="F-3101 again, a different match. Their ticket count has not synced yet, so the repeat converter guard has to catch it.")

events = {
    1: [{"type": "redeem", "fanId": "F-3101", "matchDay": MATCH_DAY["Austin"], "note": "The code worked."},
        {"type": "purchase", "fanId": "F-3102", "matchDay": MATCH_DAY["Houston"], "note": "Would have bought anyway."}],
    2: [{"type": "consent", "fanId": "F-3107", "channel": "email", "value": False}],
    3: [{"type": "redeem", "fanId": "F-3103", "matchDay": MATCH_DAY["Miami"]}],
    5: [{"type": "redeem", "fanId": "F-3105", "matchDay": MATCH_DAY["Anthem"]}],
}
story = {
    0: ["First morning pull. Review what came in: codes, a merch add-on, a fan with two matches, an offer that will fade by tomorrow."],
    1: ["F-3101 comes back for their code (only works if you sent it). F-3102 buys on their own. F-3103 abandons 1 hr before the pull. F-3108's offer fades."],
    2: ["F-3103 is old enough now. F-3107 opts out of email: if their code is still waiting, it can no longer be sent. F-3106's reminder expires."],
    3: ["A season pass holder shows up. F-3112 abandons the same match again. Waiting offers get rechecked: look at F-3105."],
    4: ["The export is missing sold % for San Diego Upper Deck. F-3101 is back for a different match."],
    5: ["Upper Deck vs Austin is now 63% sold: no more codes there. F-3105 uses their code if it was sent."],
    6: ["F-3104 returns to the Utah cart. A first time buyer abandons 2 days before kickoff."],
    7: ["The 7 day cap from day 0 ends. Does F-3104's Utah cart finally get an offer?"],
}

def row_for(c, d):
    ago = 24 * d - c["at"]
    if ago < 0 or ago > 9 * 24:
        return None
    days = c["match_day"] - d
    if days < -1:
        return None
    label = f"Home match vs {c['opp']}"
    label += " (today)" if days == 0 else (f" (played {-days} day ago)" if days < 0 else f" (in {days} day{'s' if days != 1 else ''})")
    sold = c["sold_override"].get(d)
    if sold is None:
        sold = f"{SOLD.get((c['opp'], c['section']), [50] * DAYS)[d]}%"
    email = c["email"]
    if c["fan"] == "F-3107" and d >= 2:
        email = "No"
    r = dict(cartId=c["cid"], fanId=c["fan"], team="Seawolves", source=c["source"], match=label, seats=c["seats"],
             section=c["section"], sectionSoldPct=sold, cartValue=c["value"], abandoned=f"{ago} hrs ago",
             emailOptIn=email, pushOptIn=c["push"], scenario=c["scenario"], **c["profile"])
    if c["fan"].startswith("Guest"):
        r["guestEmailHash"] = "sha256:nobody"
    return r

out = {"days": []}
for d in range(DAYS):
    rows = [r for r in (row_for(c, d) for c in carts) if r]
    # Shop spend etc. must agree across one fan's rows on a day: they come from one profile, so they do.
    out["days"].append({"day": d, "story": story.get(d, []), "rows": rows, "events": events.get(d, [])})

path = os.path.join(os.path.dirname(__file__), "..", "data", "timeline.json")
json.dump(out, open(path, "w"), indent=1)
print({d["day"]: len(d["rows"]) for d in out["days"]})
