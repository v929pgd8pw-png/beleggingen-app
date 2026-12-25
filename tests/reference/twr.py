"""Pure rendementsberekeningen voor de beleggingen-integratie (geen Home Assistant-afhankelijkheden).

Definities (scope: alleen effecten, besluit 20-12-2026)
- V_t  : waarde van de effecten op datum t (Ghostfolio chart[].valueWithCurrencyEffect), EUR, zonder cash.
- Geldstromen per dag uit Ghostfolio-activiteiten, in EUR:
    B koop (bedrag + kosten), S verkoop (bedrag - kosten), D dividend (bedrag - ingehouden fee),
    I rente, F losse kosten (FEE-activiteiten).
  Netto stroom de effecten in: N = B - S - D - I + F.
- Periode-rendement tussen twee opeenvolgende waarderingspunten:
    r = (V_t - V_{t-1} - N_t) / (V_{t-1} + B_t)
  Aankopen tellen vanaf het begin van de periode mee, verkopen, dividend en kosten aan het einde.
  Dit is een benadering: Ghostfolio levert ongeveer elke 6 dagen een punt plus elke transactiedag.
- De periode-rendementen worden aaneengeschakeld tot een index (TWR).
Alle rendementen zijn fracties (0,1 = 10%).
"""
from __future__ import annotations

import calendar
import datetime as dt
import math
from dataclasses import dataclass, field

DAYS_PER_YEAR = 365.2425
MAX_PERIOD_MOVE = 0.25  # een periode-rendement boven 25% (absoluut) markeren als verdacht, niet wegfilteren


@dataclass
class Point:
    date: dt.date
    value: float | None


@dataclass
class Flow:
    B: float = 0.0
    S: float = 0.0
    D: float = 0.0
    I: float = 0.0
    F: float = 0.0

    @property
    def net(self) -> float:
        return self.B - self.S - self.D - self.I + self.F


@dataclass
class IndexResult:
    dates: list[dt.date]
    levels: list[float | None]
    gains: float
    warnings: list[str] = field(default_factory=list)
    suspicious: list[tuple[str, float]] = field(default_factory=list)


def flows_from_activities(activities: list[dict]) -> dict[dt.date, Flow]:
    """Ghostfolio-activiteiten (valueInBaseCurrency/feeInBaseCurrency) -> geldstromen per dag."""
    out: dict[dt.date, Flow] = {}
    for act in activities:
        kind = (act.get("type") or "").upper()
        day = dt.date.fromisoformat((act.get("date") or "")[:10])
        value = act.get("valueInBaseCurrency")
        fee = act.get("feeInBaseCurrency")
        if value is None or fee is None:
            raise ValueError(f"activiteit zonder bedrag in basisvaluta op {day}")
        flow = out.setdefault(day, Flow())
        if kind == "BUY":
            flow.B += value + fee
        elif kind == "SELL":
            flow.S += value - fee
        elif kind == "DIVIDEND":
            flow.D += value - fee
        elif kind == "INTEREST":
            flow.I += value - fee
        elif kind == "FEE":
            flow.F += value + fee
        # LIABILITY/ITEM vallen buiten de effectenscope
    return out


def build_index(points: list[Point], flows: dict[dt.date, Flow]) -> IndexResult:
    points = sorted(points, key=lambda p: p.date)
    if len(points) < 2:
        raise ValueError("te weinig waarderingspunten")
    by_period: dict[dt.date, Flow] = {}
    warnings: list[str] = []
    # geldstromen toewijzen aan het eerste waarderingspunt op of na hun datum
    dates = [p.date for p in points]
    for day, flow in flows.items():
        target = next((d for d in dates if d >= day), None)
        if target is None:
            warnings.append(f"geldstroom op {day} na laatste waardering")
            continue
        agg = by_period.setdefault(target, Flow())
        agg.B += flow.B; agg.S += flow.S; agg.D += flow.D; agg.I += flow.I; agg.F += flow.F

    level = 1.0
    levels: list[float | None] = [level]
    first_flow = by_period.get(points[0].date, Flow())
    gains = (points[0].value or 0.0) - first_flow.net
    suspicious = []
    for prev, cur in zip(points, points[1:]):
        if prev.value is None or cur.value is None:
            warnings.append(f"waarde ontbreekt rond {cur.date}; periode niet meegeteld")
            levels.append(None)
            level = None  # keten breekt: geen nulrendement invullen
            continue
        if level is None:
            levels.append(None)
            continue
        flow = by_period.get(cur.date, Flow())
        gain = cur.value - prev.value - flow.net
        gains += gain
        base = prev.value + flow.B
        if base <= 0:
            if abs(gain) > 0.01:
                warnings.append(f"rendement op {cur.date} niet te berekenen (beginwaarde 0)")
            levels.append(level)
            continue
        r = gain / base
        if r <= -1:
            warnings.append(f"rendement ≤ -100% op {cur.date}; keten gestopt")
            level = None
            levels.append(None)
            continue
        if abs(r) > MAX_PERIOD_MOVE:
            suspicious.append((cur.date.isoformat(), r))
        level *= 1 + r
        levels.append(level)
    return IndexResult(dates, levels, gains, warnings, suspicious)


def level_on_or_before(index: IndexResult, day: dt.date) -> tuple[float | None, dt.date | None]:
    found, at = None, None
    for d, lvl in zip(index.dates, index.levels):
        if d <= day:
            found, at = lvl, d
        else:
            break
    return found, at


def ret_between(index: IndexResult, start: dt.date | None, end: dt.date) -> float | None:
    end_l, _ = level_on_or_before(index, end)
    start_l = 1.0 if start is None else level_on_or_before(index, start)[0]
    if end_l is None or start_l is None or start_l == 0:
        return None
    return end_l / start_l - 1


def shift_years(day: dt.date, years: int) -> dt.date:
    try:
        return day.replace(year=day.year - years)
    except ValueError:  # 29 februari
        return day.replace(year=day.year - years, day=28)


def annualise(total: float, days: int) -> float | None:
    if days < 365 or total <= -1:
        return None
    return (1 + total) ** (DAYS_PER_YEAR / days) - 1


def periods(index: IndexResult) -> dict:
    first, last = index.dates[0], index.dates[-1]
    total = ret_between(index, None, last)

    def since(start: dt.date):
        if start < first:
            return {"value": None, "status": "te kort"}
        return {"value": ret_between(index, start, last), "status": "ok"}

    return {
        "ytd": since(dt.date(last.year - 1, 12, 31)) if last.year > first.year else {"value": total, "status": "deel"},
        "1y": since(shift_years(last, 1)),
        "3y": since(shift_years(last, 3)),
        "5y": since(shift_years(last, 5)),
        "max": {"value": total, "status": "ok"},
        "annualised": {"value": None if total is None else annualise(total, (last - first).days), "status": "ok"},
        "first": first.isoformat(),
        "last": last.isoformat(),
    }


def calendar_years(index: IndexResult) -> list[dict]:
    first, last = index.dates[0], index.dates[-1]
    out = []
    for year in range(first.year, last.year + 1):
        start = None if year == first.year else dt.date(year - 1, 12, 31)
        end = min(dt.date(year, 12, 31), last)
        partial = year == first.year and first > dt.date(year, 1, 1) or end < dt.date(year, 12, 31)
        out.append({"year": year, "value": ret_between(index, start, end), "partial": partial,
                    "from": (first if start is None else start).isoformat(), "to": end.isoformat()})
    return out


def monthly_returns(index: IndexResult) -> list[dict]:
    """Rendement per kalendermaand. 'lag_days' = afstand van het laatste waarderingspunt tot maandeinde."""
    first, last = index.dates[0], index.dates[-1]
    out, prev_end = [], None
    y, m = first.year, first.month
    while (y, m) <= (last.year, last.month):
        month_end = dt.date(y, m, calendar.monthrange(y, m)[1])
        end = min(month_end, last)
        _, at = level_on_or_before(index, end)
        r = ret_between(index, prev_end, end)
        full = month_end <= last and not (y == first.year and m == first.month and first.day > 1)
        out.append({"month": f"{y}-{m:02d}", "value": r, "full": full,
                    "lag_days": None if at is None else (end - at).days})
        prev_end = end
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def volatility(months: list[dict], window: int = 60, warn_below: int = 36, min_months: int = 12) -> dict:
    """Jaarvolatiliteit = steekproef-sd van ln(1+r_maand) x sqrt(12) over de laatste aaneengesloten volle maanden."""
    full = [m for m in months if m["full"]]
    run: list[dict] = []
    for m in reversed(full):  # aaneengesloten reeks vanaf de laatste volle maand terug
        if m["value"] is None:
            break
        run.append(m)
        if len(run) == window:
            break
    run.reverse()
    n = len(run)
    result = {"months": n, "from": run[0]["month"] if run else None, "to": run[-1]["month"] if run else None,
              "sigma": None, "status": "ok", "max_lag_days": max((m["lag_days"] or 0) for m in run) if run else None}
    if n < min_months:
        result["status"] = "te weinig maanden"
        return result
    logs = [math.log1p(m["value"]) for m in run]
    mean = sum(logs) / n
    result["sigma"] = math.sqrt(sum((x - mean) ** 2 for x in logs) / (n - 1)) * math.sqrt(12)
    if n < warn_below:
        result["status"] = "waarschuwing: minder dan 36 maanden"
    return result


def sigma_from_years(year_returns: list[float]) -> float:
    """Alleen voor de regressietest met de mock-up (4 kalenderjaren)."""
    logs = [math.log1p(r) for r in year_returns]
    mean = sum(logs) / len(logs)
    return math.sqrt(sum((x - mean) ** 2 for x in logs) / (len(logs) - 1))


def net_deposits(dates: list[dt.date], flows: dict[dt.date, Flow]) -> list[float]:
    """Cumulatieve netto-inleg (aankopen en kosten min verkopen, dividend en rente) t/m elke datum (oplopend)."""
    pending, total, i, out = sorted(flows.items()), 0.0, 0, []
    for day in dates:
        while i < len(pending) and pending[i][0] <= day:
            total += pending[i][1].net
            i += 1
        out.append(total)
    return out


def _xirr(cashflows: list[tuple[dt.date, float]], unit_days: float = DAYS_PER_YEAR) -> float | None:
    """IRR r waarvoor som(cf / (1+r)^t) = 0, t vanaf de eerste datum in eenheden van unit_days (bisectie).
    Standaard per jaar; met unit_days = looptijd is r het rendement over de periode zelf."""
    if not any(c < 0 for _, c in cashflows) or not any(c > 0 for _, c in cashflows):
        return None
    d0 = min(d for d, _ in cashflows)

    def npv(r: float) -> float:
        return sum(c / (1 + r) ** ((d - d0).days / unit_days) for d, c in cashflows)

    lo, hi = -0.99, 10.0
    f_lo, f_hi = npv(lo), npv(hi)
    if f_lo * f_hi > 0:
        return None
    for _ in range(200):
        mid = (lo + hi) / 2
        f_mid = npv(mid)
        if f_lo * f_mid <= 0:
            hi = mid
        else:
            lo, f_lo = mid, f_mid
        if hi - lo < 1e-10:
            break
    return (lo + hi) / 2


def money_weighted(points: list[Point], flows: dict[dt.date, Flow], end_value=None) -> dict:
    """Money-weighted return (IRR/MWR): de jaarrente r waarvoor
    beginwaarde + som(geldstroom_t / (1+r)^t) - eindwaarde / (1+r)^N = 0.
    Geldstromen zijn die van de belegger: koop en kosten negatief, verkoop, dividend en rente positief.
    De beginwaarde is de waardering op de startdatum (geldstromen op die dag zitten daar al in).
    max/1y/3y/5y zijn per jaar; ytd en de kalenderjaren zijn het rendement over de periode zelf (niet omgerekend).
    end_value(begin, eind) vervangt de eindwaarde (benchmark); geeft die None, dan is de periode niet te vergelijken."""
    pts = sorted((p for p in points if p.value is not None), key=lambda p: p.date)
    out = {"periods": {}, "method": "IRR op werkelijke geldstromen (kosten inbegrepen); max/1j/3j/5j per jaar, ytd over de periode"}
    if len(pts) < 2:
        return out
    first, last = pts[0].date, pts[-1].date

    def base_on_or_before(day: dt.date) -> Point | None:
        found = None
        for p in pts:
            if p.date <= day:
                found = p
            else:
                break
        return found

    def between(base: Point, end: Point, per_year: bool) -> dict:
        days = (end.date - base.date).days
        if days <= 0 or (per_year and days < 365):
            return {"value": None, "status": "te kort"}
        value = end.value if end_value is None else end_value(base, end)
        if value is None:
            return {"value": None, "status": "niet te vergelijken"}
        cfs = [(base.date, -base.value)]
        cfs += [(d, -f.net) for d, f in sorted(flows.items()) if base.date < d <= end.date]
        cfs.append((end.date, value))
        rate = _xirr(cfs) if per_year else _xirr(cfs, days)
        if rate is None:
            return {"value": None, "status": "niet te berekenen"}
        return {"value": rate, "status": "per jaar" if per_year else "periode"}

    def entry(start: dt.date, per_year: bool) -> dict:
        if start < first:
            return {"value": None, "status": "te kort"}
        return between(base_on_or_before(start), pts[-1], per_year)

    def year_entry(year: int) -> dict:  # zelfde grenzen en partial-markering als calendar_years()
        start = first if year == first.year else dt.date(year - 1, 12, 31)
        end = min(dt.date(year, 12, 31), last)
        partial = year == first.year and first > dt.date(year, 1, 1) or end < dt.date(year, 12, 31)
        e = between(base_on_or_before(start), base_on_or_before(end), False)
        return {"year": year, "value": e["value"], "status": e["status"], "partial": partial,
                "from": start.isoformat(), "to": end.isoformat()}

    out["periods"] = {
        "max": entry(first, True),
        "ytd": entry(dt.date(last.year - 1, 12, 31), False) if last.year > first.year else entry(first, False),
        "1y": entry(shift_years(last, 1), True),
        "3y": entry(shift_years(last, 3), True),
        "5y": entry(shift_years(last, 5), True),
    }
    out["years"] = [year_entry(y) for y in range(first.year, last.year + 1)]
    out["first"], out["last"] = first.isoformat(), last.isoformat()
    return out
