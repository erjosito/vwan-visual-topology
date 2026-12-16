"""Bounded control-plane stability, independent of the expected winning transport."""

import datetime as dt
import json
import re

from bootstrap_helper import SafeFailure


CONTROLS = {
    "10.91.0.0/16", "10.92.0.0/16", "172.30.100.0/24",
    "172.30.101.0/24", "172.30.102.0/24",
}
FORBIDDEN = "172.30.199.0/24"


class Stability:
    def __init__(self, *, withdrawn=False):
        self.required = CONTROLS - ({"172.30.101.0/24"} if withdrawn else set())
        self.absent = {FORBIDDEN} | ({"172.30.101.0/24"} if withdrawn else set())
        self.fingerprint = None
        self.since = None
        self.last = None
        self.samples = 0
        self.source_fingerprint = None

    def observe_bracketed(self, snapshot, *, before, after):
        try:
            return self._observe_bracketed(snapshot, before=before, after=after)
        except SafeFailure:
            self.fingerprint = None
            self.source_fingerprint = None
            self.since = None
            self.samples = 0
            raise

    def _observe_bracketed(self, snapshot, *, before, after):
        def instant(value):
            try:
                result = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
                if result.utcoffset() is None:
                    raise ValueError()
                return result
            except (AttributeError, TypeError, ValueError):
                raise SafeFailure("Runtime brackets require timezone-aware timestamps") from None

        identities = ("erPeerIdentity", "vpnPeerIdentity")
        asns = ("googleOriginAsn", "mcrIngressAsn", "vpnOriginAsn")
        attributes = ("erExportAttributesSha256", "vpnExportAttributesSha256")
        fields = (*identities, *asns, *attributes, "erAdvertisements", "vpnAdvertisements")
        for source in (before, after):
            if (not isinstance(source, dict) or source.get("kind") != "external-device-runtime"
                    or any(not isinstance(source.get(key), str) or not source[key] for key in identities)
                    or any(not isinstance(source.get(key), str)
                           or not re.fullmatch(r"[a-f0-9]{64}", source[key]) for key in attributes)
                    or any(type(source.get(key)) is not int or not 1 <= source[key] <= 4294967294
                           for key in asns)
                    or any(not isinstance(source.get(key), list)
                           or any(not isinstance(prefix, str) or not prefix for prefix in source[key])
                           for key in ("erAdvertisements", "vpnAdvertisements"))):
                raise SafeFailure("Independent runtime source identity/inventory is incomplete")
            duration = (instant(source.get("completedAt")) - instant(source.get("startedAt"))).total_seconds()
            if not 0 <= duration <= 180:
                raise SafeFailure("Runtime source observation exceeds the fresh three-minute bound")
        if not isinstance(snapshot, dict):
            raise SafeFailure("Exact owned hub/default-table context is unavailable")
        hub_id = snapshot.get("hubId")
        if (not isinstance(hub_id, str) or not hub_id
                or snapshot.get("tableId") != hub_id + "/hubRouteTables/defaultRouteTable"
                or not isinstance(snapshot.get("hub"), dict) or snapshot["hub"].get("id") != hub_id
                or not isinstance(snapshot["hub"].get("properties"), dict)
                or not isinstance(snapshot.get("defaultTable"), dict)):
            raise SafeFailure("Exact owned hub/default-table context is unavailable")
        if not (instant(before.get("completedAt")) <= instant(snapshot.get("startedAt"))
                <= instant(snapshot.get("capturedAt")) <= instant(after.get("startedAt"))):
            raise SafeFailure("Fresh source observations do not bracket the entire route observation")
        if (instant(after["completedAt"]) - instant(before["startedAt"])).total_seconds() > 600:
            raise SafeFailure("Source/route bracket exceeds the fresh ten-minute bound")
        fingerprint = json.dumps({key: after[key] for key in fields}, sort_keys=True)
        if fingerprint != self.source_fingerprint:
            self.fingerprint = None
            self.source_fingerprint = fingerprint
        agrees = all(before[key] == after[key] for key in fields)
        return self.observe(
            snapshot,
            er_established=agrees and before.get("erEstablished") is True
            and after.get("erEstablished") is True,
            vpn_established=agrees and before.get("vpnEstablished") is True
            and after.get("vpnEstablished") is True,
            er_advertisements=after["erAdvertisements"],
            vpn_advertisements=after["vpnAdvertisements"])

    def observe(self, snapshot, *, er_established, vpn_established,
                er_advertisements, vpn_advertisements):
        instant = dt.datetime.fromisoformat(snapshot["capturedAt"].replace("Z", "+00:00"))
        if instant.utcoffset() is None or (self.last is not None and instant <= self.last):
            raise SafeFailure("Stability samples require strictly increasing timezone-aware timestamps")
        self.last = instant
        properties = snapshot["hub"]["properties"]
        rows = snapshot["defaultTable"].get("value")
        if not isinstance(rows, list) or snapshot["defaultTable"].get("nextLink"):
            raise SafeFailure("Final exact-table route payload is unavailable")
        for row in rows:
            if (not isinstance(row, dict) or not isinstance(row.get("addressPrefixes"), list)
                    or not row["addressPrefixes"]
                    or any(not isinstance(prefix, str) or not prefix for prefix in row["addressPrefixes"])
                    or not isinstance(row.get("nextHopType"), str) or not row["nextHopType"]
                    or not isinstance(row.get("nextHops"), list) or not row["nextHops"]
                    or any(not isinstance(hop, str) or not hop for hop in row["nextHops"])):
                raise SafeFailure("Hub route row is malformed")
        prefixes = {prefix for row in rows for prefix in row["addressPrefixes"]}
        expected_er = {"172.30.100.0/24"} | (
            {"172.30.101.0/24"} if "172.30.101.0/24" in self.required else set())
        valid = (
            er_established is True and vpn_established is True
            and set(er_advertisements) == expected_er
            and set(vpn_advertisements) == {"172.30.100.0/24", "172.30.102.0/24"}
            and properties.get("provisioningState") == "Succeeded"
            and properties.get("routingState") == "Provisioned"
            and self.required <= prefixes and not self.absent & prefixes
        )
        canonical = sorted(json.dumps({
            "prefixes": sorted(row["addressPrefixes"]),
            "nextHopType": row["nextHopType"],
            "nextHops": sorted(row.get("nextHops", [])),
            "asPath": row.get("asPath"),
        }, sort_keys=True) for row in rows)
        fingerprint = json.dumps([properties.get("hubRoutingPreference"), canonical])
        if not valid or fingerprint != self.fingerprint:
            self.samples = 1 if valid else 0
            self.since = instant if valid else None
            self.fingerprint = fingerprint if valid else None
        else:
            self.samples += 1
        elapsed = (instant - self.since).total_seconds() if self.since is not None else 0
        return {"stable": valid and self.samples >= 3 and elapsed >= 60,
                "consecutiveSamples": self.samples, "unchangedSeconds": elapsed,
                "sourceAndControlWitnessesValid": valid}
