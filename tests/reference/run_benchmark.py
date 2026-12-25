"""Draait benchmark.py en funds.py op testgevallen (JSON op stdin) voor de pariteitstest."""
import datetime as dt
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import benchmark  # noqa: E402
import funds  # noqa: E402
import twr  # noqa: E402

day = dt.date.fromisoformat


def run(case):
    points = [twr.Point(day(p["date"]), p["value"]) for p in case["points"]]
    index = twr.build_index(points, twr.flows_from_activities(case["activities"]))
    return benchmark.compare(index, case["history"], case["activities"], "VWCE.DE", points)


def exposures(holdings):
    ex = funds.exposures(holdings)
    return {
        "companies": {c.name: [c.direct, c.total] for c in ex["companies"]},
        "status": [c.status for c in ex["coverage"]],
        "totals": [ex["total"], ex["identified"], ex["unknown"], ex["top5"]],
    }


data = json.load(sys.stdin)
print(json.dumps({"benchmark": [run(c) for c in data["benchmark"]], "funds": [exposures(h) for h in data["funds"]]}))
