"""Draait twr.py op testportefeuilles (JSON op stdin) voor de pariteitstest."""
import datetime as dt
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import twr  # noqa: E402

day = dt.date.fromisoformat


def shadow(base, end):
    return None if end.date.month % 5 == 0 else end.value * 1.01


def run(case):
    points = [twr.Point(day(p["date"]), p["value"]) for p in case["points"]]
    flows = twr.flows_from_activities(case["activities"])
    index = twr.build_index(points, flows)
    months = twr.monthly_returns(index)
    return {
        "flows": {d.isoformat(): vars(f) for d, f in flows.items()},
        "index": {"dates": [d.isoformat() for d in index.dates], "levels": index.levels, "gains": index.gains,
                  "warnings": index.warnings, "suspicious": index.suspicious},
        "periods": twr.periods(index),
        "years": twr.calendar_years(index),
        "months": months,
        "vol": twr.volatility(months),
        "deposits": twr.net_deposits(sorted(p.date for p in points), flows),
        "xirr": twr._xirr([(day(d), c) for d, c in case["cashflows"]]),
        "mwr": twr.money_weighted(points, flows),
        "shadow": twr.money_weighted(points, flows, shadow),
    }


print(json.dumps([run(c) for c in json.load(sys.stdin)]))
