"""Price aggregation, currency normalisation and applied-sticker valuation.

A ``Valuator`` is a snapshot of every stored market quote, converted into the
user's base currency, plus the rules used to turn those quotes into one value
per item.
"""
from __future__ import annotations

import json
import math
import statistics
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from typing import Any

import pandas as pd

from config import Config

from . import db, fees, memo, sanity
from . import settings as app_settings
from .classify import applied_hash_name
from .currency import FxConverter

def soft_cap(raw: float, cap: float) -> float:
    """Diminishing returns: close to ``raw`` while it is small next to ``cap``, and
    approaching - never exceeding - ``cap`` as it grows."""
    if raw <= 0 or cap <= 0:
        return 0.0
    return cap * (1 - math.exp(-raw / cap))


# Days covered by each kind of recent-sales figure ("recent": an older Steam figure, its last 24 hours).
PERIOD_DAYS = {"recent": 1, "24 hours": 1, "7 days": 7, "30 days": 30, "90 days": 90}
QUOTE_COLUMNS = ["market_hash_name", "market", "price", "currency", "volume", "url", "is_manual", "fetched_at"]
SINGLE_MARKET_STRATEGIES = app_settings.MARKET_KEYS


class Valuator:
    def __init__(self, fx: FxConverter | None = None, prefs: dict[str, Any] | None = None):
        shared = fx is None and prefs is None      # built from the stored data: reuse it while unchanged
        self.shared = shared
        self.fx = fx or memo.cached(("fx",), FxConverter.load)
        self.prefs = prefs or app_settings.get_all()
        self.base: str = self.prefs["base_currency"]
        self.strategy: str = self.prefs["valuation_strategy"]
        # "Values from: Cash-out markets only": markets whose money can't be withdrawn (Steam
        # Wallet) are still shown, but don't set any price or value.
        self.cash_only: bool = bool(self.prefs.get("cash_only", False))
        self.fee_overrides = self.prefs.get("selling_fees") or {}   # (before screening: it asks cash_out)
        self._profiles: dict[str, dict[str, Any]] = {}
        # Quotes, sales and the listing check don't depend on the "Values from" switch: worked out
        # once per version of the data and shared (read-only) by every valuation until it changes.
        # (Worked out again each day too: a price can become out of date overnight - see _set_aside_old.)
        core = memo.cached(("valuator", self.signature(), date.today().isoformat()), self._core) if shared else self._core()
        (self.sales, self.sales_by_source, self.sales_feeds, self.set_aside, self.trusted_sales,
         self.quotes, self.prices, self.lowest, self.liquidity) = core
        self.premium_cap = float(self.prefs.get("sticker_premium_cap", Config.STICKER_PREMIUM_CAP))
        self._to_eur = self.fx.convert(1.0, self.base, "EUR")

        low = self.fx.convert(Config.STICKER_PRICE_LOW, "USD", self.base) or Config.STICKER_PRICE_LOW
        high = self.fx.convert(Config.STICKER_PRICE_HIGH, "USD", self.base) or Config.STICKER_PRICE_HIGH
        self._sticker_low = max(low, 0.01)
        self._sticker_high = max(high, self._sticker_low * 1.01)
        self._best_net: dict[bool, dict[str, float]] = {}   # per "Values from" choice

    def signature(self) -> tuple:
        """The settings everything shared between valuations depends on (memo.py keys)."""
        return (self.base, self.strategy, tuple(sorted(self.prefs.get("enabled_markets") or [])),
                json.dumps(self.fee_overrides, sort_keys=True), self.prefs.get("stale_days"))

    def _core(self) -> tuple:
        self.sales = self._load_sales()
        # Listings that can't be right are set aside (see sanity.py): name -> [{market, price, reason, reference}]
        self.set_aside: dict[str, list[dict[str, Any]]] = {}
        self.trusted_sales: dict[str, float] = {}
        self.quotes = self._screen(self._load_quotes())
        self.prices = self._valuation_prices()
        # Applied stickers are valued from the cheapest listing (conservative), not the blend.
        self.lowest = (self.quotes.groupby("market_hash_name")["price_base"].min().to_dict()
                       if not self.quotes.empty else {})
        self.liquidity = self._liquidity()
        return (self.sales, self.sales_by_source, self.sales_feeds, self.set_aside, self.trusted_sales,
                self.quotes, self.prices, self.lowest, self.liquidity)

    # ------------------------------------------------------------------- fees
    def _profile(self, market: str) -> dict[str, Any]:
        """A market's fees, looked up once per valuation (they're asked for tens of thousands of times)."""
        found = self._profiles.get(market)
        if found is None:
            found = self._profiles[market] = fees.profile(market, self.fee_overrides)
        return found

    def net(self, market: str, price: float | None) -> float | None:
        """What you'd receive after selling at ``price`` on ``market`` and withdrawing it."""
        steps = fees.breakdown(market, price, self.fee_overrides, self._to_eur, self._profile(market))
        return steps["net"] if steps else None

    def fee_steps(self, market: str, price: float | None) -> dict[str, Any] | None:
        """Selling price -> selling fee -> withdrawal fee -> what you receive, on ``market``."""
        return fees.breakdown(market, price, self.fee_overrides, self._to_eur, self._profile(market))

    def cash_out(self, market: str) -> bool:
        return bool(self._profile(market)["cash_out"])

    def counts(self, market: str) -> bool:
        """Whether a market's price can be an item's value under the "Values from" switch."""
        return not self.cash_only or self.cash_out(market)

    # ------------------------------------------------------------- selling speed
    def sell_capacity(self, name: str, market: str) -> int | None:
        """About how many of this item ``market`` sells in BULK_SELL_DAYS, from its recent sales.
        None = no sales figures for that market, so it's assumed to take any number."""
        info = self.sales_by_source.get(name, {}).get(market)
        if info is None:
            # Skinport's sales history covers every item, so no entry means no sales there in 90 days.
            return 0 if market == "skinport" and "skinport" in self.sales_feeds else None
        if info.get("volume") is None:   # an average price without a sale count (Steam): speed unknown
            return None
        per_day = (info.get("volume") or 0) / PERIOD_DAYS.get(info.get("period") or "", 1)
        return max(1, round(per_day * Config.BULK_SELL_DAYS)) if per_day > 0 else 0

    def bulk_plan(self, name: str, options: list[dict[str, Any]], quantity: int) -> tuple[float, list[dict[str, Any]]]:
        """Estimated total for selling ``quantity`` copies at once, after fees. Markets are used best
        price first, each taking about what it sells in BULK_SELL_DAYS (listing a penny under its
        cheapest copy); markets without sales figures take the rest. If every market's sales are used
        up, the remainder is counted at the lowest of the prices."""
        remaining, total, plan = int(quantity), 0.0, []
        for option in options:
            if remaining <= 0:
                break
            source = sanity.sticker_inside(name) if option.get("basis") == "sticker_inside" else name
            capacity = self.sell_capacity(source, option["market"])
            take = remaining if capacity is None else min(remaining, capacity)
            if take > 0:
                plan.append({"market": option["market"], "units": take, "net": option["net"],
                             "capacity": capacity, "wallet": option["wallet"]})
                total += take * option["net"]
                remaining -= take
        if remaining > 0 and options:
            last = options[-1]
            plan.append({"market": last["market"], "units": remaining, "net": last["net"], "capacity": None,
                         "wallet": last["wallet"], "overflow": True})
            total += remaining * last["net"]
        return total, plan

    @property
    def best_net(self) -> dict[str, float]:
        """Per item name: the most you'd receive for a plain copy (no stickers) after fees, on any market
        that counts (see ``counts``)."""
        if self.cash_only not in self._best_net:
            nets: dict[str, float] = {}
            for name, market, price in zip(self.quotes["market_hash_name"], self.quotes["market"], self.quotes["price_base"]):
                if not self.counts(market):
                    continue
                value = self.net(market, float(price))
                if value is not None and value > nets.get(name, 0.0):
                    nets[name] = value
            self._best_net[self.cash_only] = nets
        return self._best_net[self.cash_only]

    def sell_options(self, market_quotes: list[dict[str, Any]], extra: float = 0.0,
                     whole_value: float | None = None, markets: list[str] | None = None) -> list[dict[str, Any]]:
        """What you'd receive selling one item on each market, best first.

        Priced from listings: each market's cheapest listing plus ``extra`` (the sticker premium).
        ``whole_value`` (a custom or CSFloat-comparables value) is sold at that price on every
        market in ``markets`` instead. Steam is included; its money is wallet-only (``wallet``)."""
        if whole_value is not None:
            urls = {q["market"]: q.get("url") for q in market_quotes}
            asks = [(m, whole_value, urls.get(m), "value") for m in (markets or [])]
        else:
            asks = [(q["market"], q["price"] + (extra or 0.0), q.get("url"), q.get("basis", "listing"))
                    for q in market_quotes]
        options = []
        for market, price, url, basis in asks:
            steps = self.fee_steps(market, price)
            if steps is None:
                continue
            options.append({"market": market, "url": url, "wallet": not steps["cash_out"], "basis": basis,
                            "counted": self.counts(market), **steps})
        # Best first; with "Cash-out markets only", markets that don't count go to the bottom.
        options.sort(key=lambda o: (not o["counted"], -o["net"]))
        return options

    # ------------------------------------------------------------------ quotes
    def _liquidity(self) -> dict[str, tuple[int, float]]:
        """Per item: (number of markets quoting it, total listings/volume reported)."""
        if self.quotes.empty:
            return {}
        volumes = pd.to_numeric(self.quotes["volume"], errors="coerce").fillna(0)
        grouped = self.quotes.assign(volume_n=volumes).groupby("market_hash_name")
        markets = grouped["market"].nunique().to_dict()
        volume = grouped["volume_n"].sum().to_dict()
        return {name: (int(markets[name]), float(volume[name])) for name in markets}

    def _load_quotes(self) -> pd.DataFrame:
        df = pd.DataFrame(db.query(f"SELECT {', '.join(QUOTE_COLUMNS)} FROM market_prices"), columns=QUOTE_COLUMNS)
        enabled = set(self.prefs["enabled_markets"])
        df = df[df["market"].isin(enabled) | (df["is_manual"] == 1)].copy()
        from .markets import SOURCES   # (here: the markets package imports this module's neighbours)

        df["url"] = [url if isinstance(url, str) and url else
                     (SOURCES[market].listing_url(name) if market in SOURCES else None)
                     for url, market, name in zip(df["url"], df["market"], df["market_hash_name"])]
        df["price_base"] = pd.Series(
            [self.fx.convert(p, c, self.base) for p, c in zip(df["price"], df["currency"])],
            index=df.index,
            dtype="float64",
        )
        # Quotes in a currency we have no rate for cannot be compared, so drop them.
        return df.dropna(subset=["price_base"])

    def _load_sales(self) -> dict[str, dict[str, Any]]:
        """Recent sale prices per item (base currency); the source with the most sales wins.
        Every source's figures are also kept (``sales_by_source``) for selling speeds."""
        out: dict[str, dict[str, Any]] = {}
        self.sales_by_source: dict[str, dict[str, dict[str, Any]]] = {}
        rows = db.query("SELECT * FROM sale_prices")
        self.sales_feeds = {row["source"] for row in rows}
        for row in rows:
            price = self.fx.convert(row["price"], row["currency"], self.base)
            if not price or price <= 0:
                continue
            info = {"price": price, "volume": row["volume"], "source": row["source"],
                    "period": row["period"], "fetched_at": row["fetched_at"]}
            self.sales_by_source.setdefault(row["market_hash_name"], {})[row["source"]] = info
            current = out.get(row["market_hash_name"])
            # More sales win; real sales (even without a count, like Steam's averages) beat an estimate
            # (CSFloat's reference price).
            rank = ((row["volume"] or -1), not row["source"].endswith("_ref"))
            if current is None or rank > ((current["volume"] or -1), not current["source"].endswith("_ref")):
                out[row["market_hash_name"]] = info
        return out

    def sales_market(self, name: str) -> str | None:
        """The market whose listed price *is* this item's recent-sales figure (Steam's prices are
        average sales), so the listing check doesn't count it twice."""
        from .markets import SOURCES

        source = self.sales.get(name, {}).get("source")
        return source if source in SOURCES and getattr(SOURCES[source], "sales_from_prices", False) else None

    def own_sales(self, name: str) -> dict[str, float]:
        """{market: what the item has recently sold for on that market}, from sales histories kept
        apart from its listings (Skinport's sales, CSFloat's reference price - not Steam, whose
        listed price already *is* its sales)."""
        out = {}
        for source, info in self.sales_by_source.get(name, {}).items():
            market = source.removesuffix("_ref")
            if market != "steam" and info.get("price"):
                out[market] = info["price"]
        return out

    def _screen(self, df: pd.DataFrame) -> pd.DataFrame:
        """Set aside listings far above what the item really sells for (see sanity.py)."""
        listed = set(df["market_hash_name"]) if not df.empty else set()
        for name, info in self.sales.items():   # items with sales but no listing at all
            if name not in listed:
                self.trusted_sales[name] = info["price"]
        if df.empty:
            return df
        usd = self.fx.convert(1.0, "USD", self.base) or 1.0
        drop: list[Any] = []
        reference: dict[str, float] = {}   # what kept evidence says each item is worth (for slabs)
        groups = dict(tuple(df.groupby("market_hash_name")))
        for name in sorted(groups, key=lambda n: n.startswith(sanity.SLAB_PREFIX)):  # stickers before slabs
            group = groups[name]
            listings = {m: float(p) for m, p in zip(group["market"], group["price_base"])}
            urls = dict(zip(group["market"], group["url"]))
            inner_name = sanity.sticker_inside(name)
            inner = reference.get(inner_name) if inner_name else None
            sold = self.sales.get(name, {}).get("price")
            kept, aside, trusted = sanity.screen(listings, sold, inner, usd, cash=self.cash_out,
                                                 sales_market=self.sales_market(name), own_sales=self.own_sales(name))
            if trusted:
                self.trusted_sales[name] = trusted
            reference[name] = trusted or (statistics.median(kept.values()) if kept else None)
            for market, verdict in aside.items():
                drop += list(group.index[group["market"] == market])
                self.set_aside.setdefault(name, []).append({"market": market, "price": listings[market],
                                                            "url": urls.get(market), **verdict})
        # Out-of-date prices only after that: they still help show what's unrealistic, and one is
        # only left out while a fresh, realistic price remains.
        return self._set_aside_old(df.drop(index=drop))

    def _set_aside_old(self, df: pd.DataFrame) -> pd.DataFrame:
        """A market's price not updated for STALE_PRICE_DAYS doesn't set the item's value while another
        market has a fresher one (CSFloat is asked about part of the list per run, so some of its
        prices age). Your own manual prices never count as old. If every price is old, all are kept."""
        if df.empty:
            return df
        from .markets import SOURCES

        stale = float(self.prefs.get("stale_days") or Config.STALE_PRICE_DAYS)     # Settings: 2, 3, 5 or 7
        cutoff = (datetime.now(timezone.utc) - timedelta(days=stale)).replace(microsecond=0).isoformat()
        # A price file its publisher has stopped updating is old however recently it was fetched.
        stale_feeds = {key: days for key, source in SOURCES.items()
                       if (days := source.published_days()) is not None and days >= stale}
        automatic = df["is_manual"] != 1
        old = automatic & ((df["fetched_at"].fillna("") < cutoff) | df["market"].isin(stale_feeds))
        fresh_names = set(df.loc[automatic & ~old, "market_hash_name"])
        old &= df["market_hash_name"].isin(fresh_names)
        now = datetime.now(timezone.utc)
        for row in df[old].itertuples():
            try:
                days = stale_feeds.get(row.market) or (now - datetime.fromisoformat(row.fetched_at)).days
            except (TypeError, ValueError):
                days = None
            self.set_aside.setdefault(row.market_hash_name, []).append(
                {"market": row.market, "price": float(row.price_base), "url": row.url, "reason": "old",
                 "fetched_at": row.fetched_at, "days": days})
        return df[~old]

    def _valuation_prices(self) -> dict[str, float]:
        df = self.quotes
        if df.empty:
            return {}
        grouped = df.groupby("market_hash_name")["price_base"]
        if self.strategy == "lowest":
            series = grouped.min()
        elif self.strategy == "highest":
            series = grouped.max()
        elif self.strategy == "mean":
            series = grouped.mean()
        elif self.strategy in SINGLE_MARKET_STRATEGIES:
            preferred = df[df["market"] == self.strategy].groupby("market_hash_name")["price_base"].min()
            series = preferred.combine_first(grouped.median())  # fall back when that market has no quote
        else:
            series = grouped.median()
        return {name: float(value) for name, value in series.items()}

    def price(self, market_hash_name: str) -> float | None:
        """Market value: the valuation strategy over usable listings, else the fallback below."""
        found = self.prices.get(market_hash_name)
        if found is None:
            fallback = self.fallback_quotes(market_hash_name)
            if fallback:
                found = statistics.median(q["price"] for q in fallback)
        return found

    def fallback_quotes(self, market_hash_name: str) -> list[dict[str, Any]]:
        """For an item with no usable listing: its recent sales (on the market they're from), or for
        a Sticker Slab, the sticker inside (you can crack the slab open and sell the sticker)."""
        if market_hash_name in self.prices:
            return []
        sold = self.trusted_sales.get(market_hash_name)
        if sold:
            info = self.sales.get(market_hash_name, {})
            market = (info.get("source") or "skinport").removesuffix("_ref")   # csfloat_ref -> sold on CSFloat
            return [{"market": market, "price": sold, "url": None, "basis": "sales",
                     "net": self.net(market, sold), "cash_out": self.cash_out(market)}]
        inner = sanity.sticker_inside(market_hash_name)
        if inner and not self.quotes.empty:
            rows = self.quotes[self.quotes["market_hash_name"] == inner].sort_values("price_base")
            return [{"market": r.market, "price": float(r.price_base), "url": r.url, "basis": "sticker_inside",
                     "net": self.net(r.market, float(r.price_base)), "cash_out": self.cash_out(r.market)}
                    for r in rows.itertuples()]
        return []

    def best_deals(self) -> dict[str, dict[str, Any]]:
        """Cheapest current quote per item, after currency normalisation."""
        df = self.quotes
        if df.empty:
            return {}
        cheapest = df.loc[df.groupby("market_hash_name")["price_base"].idxmin()]
        return {
            row.market_hash_name: {"market": row.market, "price": float(row.price_base), "url": row.url}
            for row in cheapest.itertuples()
        }

    # ---------------------------------------------------------------- stickers
    def sticker_rate(self, loose_price: float) -> float:
        """Share of a sticker's loose price that it adds to the skin it is applied to.

        Cheap stickers add the minimum rate (default 5 %), expensive ones the maximum
        (default 15 %), with log-scale interpolation in between. This mirrors how the
        market rarely pays more than a fraction of a sticker's loose price.
        """
        rate_min = float(self.prefs["sticker_rate_min"])
        rate_max = float(self.prefs["sticker_rate_max"])
        if loose_price <= self._sticker_low:
            return rate_min
        if loose_price >= self._sticker_high:
            return rate_max
        t = (math.log10(loose_price) - math.log10(self._sticker_low)) / (
            math.log10(self._sticker_high) - math.log10(self._sticker_low)
        )
        return rate_min + t * (rate_max - rate_min)

    def applied_premium(
        self, applied: list[dict[str, Any]], base_price: float | None
    ) -> tuple[float, list[dict[str, Any]], dict[str, Any]]:
        """Premium the stickers/patches/charms add to one item, with a breakdown.

        1. Each sticker's loose price is its *cheapest* current listing.
        2. It contributes a share of that price (``sticker_rate``), more for 4-of-a-kind
           crafts and less when scraped. This is the "raw" premium.
        3. The total is capped relative to the skin's own price (default: it can at most
           double the skin's value; 3x that for crafts), approaching the cap gradually.
           Rare stickers on cheap skins rarely sell for anything like their loose value.
        """
        counts = Counter((a["kind"], a["name"]) for a in applied)
        raw = loose_total = 0.0
        breakdown = []
        for entry in applied:
            hash_name = applied_hash_name(entry["kind"], entry["name"])
            loose = self.lowest.get(hash_name)
            markets, volume = self.liquidity.get(hash_name, (0, 0.0))
            scrape = float(entry.get("scrape") or 0)
            detail = {
                "kind": entry["kind"],
                "name": entry["name"],
                "slot": entry.get("slot", 0),
                "scrape": scrape,
                "market_hash_name": hash_name,
                "loose_price": loose,
                "rate": None,
                "contribution": 0.0,
                "counted": 0.0,
                "craft": False,
                "thin": bool(loose) and markets <= 1 and volume <= 3,  # one market, a handful of listings
            }
            if loose:
                rate = self.sticker_rate(loose)
                if entry["kind"] == "sticker" and counts[(entry["kind"], entry["name"])] >= 4:
                    rate *= Config.STICKER_CRAFT_BONUS  # matching 4x "craft"
                    detail["craft"] = True
                rate *= 1 - scrape  # scraped stickers are worth far less
                detail["rate"] = rate
                detail["contribution"] = loose * rate
                raw += detail["contribution"]
                loose_total += loose
            breakdown.append(detail)

        craft = any(d["craft"] for d in breakdown)
        summary = {"loose_total": loose_total, "raw": raw, "cap": None, "capped": False, "no_base": False}
        if raw <= 0:
            return 0.0, breakdown, summary
        if not base_price or base_price <= 0:
            summary["no_base"] = True  # can't judge a premium without the skin's own price
            return 0.0, breakdown, summary
        cap = base_price * self.premium_cap * (Config.STICKER_CRAFT_CAP_MULTIPLIER if craft else 1)
        counted = soft_cap(raw, cap)
        summary.update(cap=cap, capped=counted < raw * 0.98)
        for detail in breakdown:
            detail["counted"] = detail["contribution"] * (counted / raw)
        return counted, breakdown, summary

    # ------------------------------------------------------------------- items
    def custom_price(self, amount: float | None, currency: str | None) -> float | None:
        if amount is None:
            return None
        currency = currency if isinstance(currency, str) and currency else self.base
        return self.fx.convert(amount, currency, self.base)
