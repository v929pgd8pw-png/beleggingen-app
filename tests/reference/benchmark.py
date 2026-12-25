"""Vergelijking met een benchmark-koersreeks in EUR (pure functies, geen HA).

- Rendement: koersrendement van de benchmark op dezelfde waarderingsdatums als de eigen TWR.
- Schaduwportefeuille: elke netto geldstroom van de eigen portefeuille (koop, verkoop, dividend, kosten)
  koopt of verkoopt op die datum stukken van de benchmark.
- MWR: per periode begint de benchmark met jouw beginwaarde, krijgt dezelfde geldstromen en levert zo een eindwaarde.
"""
from __future__ import annotations

import bisect
import datetime as dt

import twr  # enige wijziging t.o.v. het dashboard: daar "from . import twr"

MAX_LAG_DAYS = 10  # een koers mag hooguit zo oud zijn (weekend, feestdagen)


def _series(history: list[dict]) -> tuple[list[dt.date], list[float]]:
    points: dict[dt.date, float] = {}
    for row in history:
        value = row.get("value", row.get("marketPrice"))
        if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0 and row.get("date"):
            points[dt.date.fromisoformat(str(row["date"])[:10])] = float(value)
    days = sorted(points)
    return days, [points[d] for d in days]


def _price(days: list[dt.date], prices: list[float], day: dt.date) -> float | None:
    i = bisect.bisect_right(days, day) - 1
    if i < 0:
        return prices[0] if days and (days[0] - day).days <= MAX_LAG_DAYS else None
    return prices[i] if (day - days[i]).days <= MAX_LAG_DAYS else None


def _money_weighted(points: list[twr.Point], flows: dict[dt.date, twr.Flow],
                    days: list[dt.date], prices: list[float]) -> dict:
    def end_value(base: twr.Point, end: twr.Point) -> float | None:
        start_price, end_price = _price(days, prices, base.date), _price(days, prices, end.date)
        if start_price is None or end_price is None:
            return None
        units = base.value / start_price
        for day, flow in sorted(flows.items()):
            if not base.date < day <= end.date:
                continue
            price = _price(days, prices, day)
            if price is None:
                return None
            units += flow.net / price
            if units < -1e-9:  # meer verkocht dan de schaduwportefeuille bevat
                return None
        return max(units, 0.0) * end_price

    result = twr.money_weighted(points, flows, end_value)
    return {"periods": result["periods"], "years": result.get("years", [])}


def compare(index: twr.IndexResult, history: list[dict], activities: list[dict], symbol: str | None,
            points: list[twr.Point] | None = None) -> dict:
    out = {"symbol": symbol, "status": "ok", "periods": None, "years": None, "series": [], "shadow": None, "mwr": None}
    days, prices = _series(history)
    if not days:
        out["status"] = "geen koersgegevens in Ghostfolio"
        return out
    at = [_price(days, prices, d) for d in index.dates]
    if at[0] is None or at[-1] is None:
        out["status"] = f"koersreeks dekt de periode niet ({days[0]} t/m {days[-1]})"
        return out
    levels = [None if p is None else p / at[0] for p in at]
    bench = twr.IndexResult(index.dates, levels, 0.0)
    out["periods"] = twr.periods(bench)
    out["years"] = twr.calendar_years(bench)
    out["series"] = [[d.isoformat(), None if own is None else round(own - 1, 4), None if b is None else round(b - 1, 4)]
                     for d, own, b in zip(index.dates, index.levels, levels)]

    flows = twr.flows_from_activities(activities)
    if points:
        out["mwr"] = _money_weighted(points, flows, days, prices)

    units = 0.0
    for day, flow in sorted(flows.items()):
        if day > index.dates[-1]:
            continue
        price = _price(days, prices, day)
        if price is None:
            return out  # zonder koers op een transactiedag geen betrouwbare schaduwportefeuille
        units += flow.net / price
    if units > 0:
        out["shadow"] = round(units * at[-1], 2)
    return out
