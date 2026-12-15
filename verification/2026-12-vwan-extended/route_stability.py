"""Bounded control-plane stability, independent of the expected winning transport."""

import datetime as dt
import json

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

    def observe(self, snapshot, *, er_established, vpn_established,
                er_advertisements, vpn_advertisements):
        instant = dt.datetime.fromisoformat(snapshot["capturedAt"].replace("Z", "+00:00"))
        if instant.utcoffset() is None or (self.last is not None and instant <= self.last):
            raise SafeFailure("Stability samples require strictly increasing timezone-aware timestamps")
        self.last = instant
        properties = snapshot["hub"]["properties"]
        rows = snapshot["defaultTable"].get("value")
        if not isinstance(rows, list):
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
