"""Belangen per bedrijf uit Ghostfolio-posities (pure functies, geen HA-afhankelijkheden).

Bron: /api/v1/portfolio/details -> holdings. Een fonds heeft assetProfile.holdings[] met name,
allocationInPercentage (fractie: 0,06 = 6%) en valueInBaseCurrency (= fondswaarde x weging).
Ghostfolio levert geen ISIN en geen bedrijfs-ID voor onderliggende posities. Koppeling gebeurt daarom
alleen op exacte naam, plus een expliciete, controleerbare aliaslijst. Namen die op elkaar lijken worden
nooit automatisch samengevoegd.

Noemer V = totale effectenwaarde (besluit: scope alleen effecten, zonder cash).
"""
from __future__ import annotations

from dataclasses import dataclass, field

SCALE_TOLERANCE = 1.02  # som van gewichten mag hooguit 2% boven 100% liggen (afronding)
PARTIAL_BELOW = 0.95    # onder 95% bekende weging heet een fonds 'gedeeltelijk'


@dataclass
class FundCoverage:
    key: str
    name: str
    value: float
    lines: int
    known_weight: float
    status: str  # volledig | gedeeltelijk | geen gegevens | schaal onzeker | geen koers
    unknown_value: float
    warnings: list[str] = field(default_factory=list)


@dataclass
class Company:
    name: str
    direct: float = 0.0
    via: dict[str, float] = field(default_factory=dict)

    @property
    def total(self) -> float:
        return self.direct + sum(self.via.values())


def _val(x):
    return float(x) if isinstance(x, (int, float)) and not isinstance(x, bool) else None


def holding_key(h: dict) -> str:
    prof = h.get("assetProfile") or {}
    return f"{prof.get('dataSource') or h.get('dataSource')}:{prof.get('symbol') or h.get('symbol')}"


FUND_WORDS = ("ETF", "UCITS", "ETC", "FUND", "FONDS")


def is_fund(h: dict) -> bool:
    """Ghostfolio laat assetSubClass bij veel ETF's leeg. Daarom ook: holdings aanwezig of een fondswoord in de naam."""
    prof = h.get("assetProfile") or {}
    if prof.get("holdings") or prof.get("assetSubClass") in ("ETF", "MUTUALFUND"):
        return True
    words = (prof.get("name") or "").upper().replace("-", " ").split()
    return any(w in FUND_WORDS for w in words)


def is_cash(h: dict) -> bool:
    prof = h.get("assetProfile") or {}
    return prof.get("assetClass") == "LIQUIDITY"


def exposures(holdings: list[dict], aliases: dict[str, str] | None = None) -> dict:
    """aliases: {'<dataSource:symbol of exacte naam>': '<bedrijfsnaam>'}, bv. {'YAHOO:ASML.AS': 'ASML'}."""
    aliases = aliases or {}
    companies: dict[str, Company] = {}
    coverage: list[FundCoverage] = []
    other_assets = 0.0  # niet-fonds, niet herkend als aandeel (bv. obligatie, crypto)
    total = 0.0

    def company(name: str) -> Company:
        name = aliases.get(name, name)
        return companies.setdefault(name, Company(name))

    for h in holdings:
        prof = h.get("assetProfile") or {}
        value = _val(h.get("valueInBaseCurrency"))
        key = holding_key(h)
        name = prof.get("name") or key
        if is_cash(h):
            continue  # scope: alleen effecten
        if value is None:
            coverage.append(FundCoverage(key, name, 0.0, 0, 0.0, "geen koers", 0.0, ["koers ontbreekt; niet meegeteld"]))
            continue
        total += value
        if not is_fund(h):
            if prof.get("assetClass") in (None, "EQUITY") and prof.get("assetSubClass") in (None, "STOCK"):
                company(aliases.get(key, name)).direct += value
            else:
                other_assets += value
            continue

        lines = prof.get("holdings") or []
        merged: dict[str, float] = {}
        warns: list[str] = []
        for line in lines:
            w = _val(line.get("allocationInPercentage"))
            if w is None or not line.get("name"):
                warns.append("regel zonder naam of weging overgeslagen")
                continue
            if w < 0:
                warns.append(f"negatieve weging bij {line['name']}: apart beoordelen")
                continue
            if line["name"] in merged:
                warns.append(f"dubbele regel {line['name']} opgeteld")
            merged[line["name"]] = merged.get(line["name"], 0.0) + w
            sub = _val(line.get("valueInBaseCurrency"))
            if sub is not None and abs(sub - value * w) > max(1.0, 0.01 * sub):
                warns.append(f"bedrag {line['name']} wijkt af van fondswaarde x weging")
        known = sum(merged.values())
        if not merged:
            status = "geen gegevens"
        elif known > SCALE_TOLERANCE:
            status = "schaal onzeker"
            warns.append(f"som gewichten {known:.2f} > 1: mogelijk procenten in plaats van fracties; niet meegeteld")
        else:
            status = "volledig" if known >= PARTIAL_BELOW else "gedeeltelijk"
        if status in ("volledig", "gedeeltelijk"):
            for cname, w in merged.items():
                comp = company(cname)
                comp.via[key] = comp.via.get(key, 0.0) + value * w
            unknown = value * max(0.0, 1 - known)
        else:
            known = 0.0
            unknown = value
        coverage.append(FundCoverage(key, name, value, len(lines), known, status, unknown, warns))

    ranked = sorted(companies.values(), key=lambda c: -c.total)
    identified = sum(c.total for c in ranked)
    unknown = sum(c.unknown_value for c in coverage)
    top5 = sum(c.total for c in ranked[:5])  # vóór gebruikersfilter
    return {
        "total": total,
        "companies": ranked,
        "coverage": coverage,
        "identified": identified,
        "other_assets": other_assets,
        "unknown": unknown,
        "top5": top5,
        "top5_share": top5 / total if total else None,
        "identified_share": identified / total if total else None,
    }


def filter_companies(companies: list[Company], mode: str) -> list[Company]:
    """mode: alle | direct | direct_etf | etf"""
    if mode == "direct":
        return [c for c in companies if c.direct > 0 and not c.via]
    if mode == "direct_etf":
        return [c for c in companies if c.direct > 0 and c.via]
    if mode == "etf":
        return [c for c in companies if c.direct == 0 and c.via]
    return list(companies)
