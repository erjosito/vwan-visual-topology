"""Owned Linux control-plane speaker. PSK enters only through protected environment."""

import ipaddress
import json
import os
from pathlib import Path
import re
import subprocess


LOCAL_BGP = "172.30.255.2"
PREFIXES = ("172.30.100.0/24", "172.30.102.0/24")


def configuration(operation):
    local_public = str(ipaddress.IPv4Address(operation["localPublicIp"]))
    remote_public = str(ipaddress.IPv4Address(operation["remotePublicIp"]))
    remote_bgp = str(ipaddress.IPv4Address(operation["remoteBgpIp"]))
    psk = operation["psk"]
    if not isinstance(psk, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{32,100}", psk):
        raise ValueError("Invalid generated PSK shape")
    remote_asn = operation["remoteAsn"]
    if type(remote_asn) is not int or not 1 <= remote_asn <= 4294967294:
        raise ValueError("Invalid remote ASN")
    # Narrow selectors carry only BGP between router loopbacks. This lab does
    # not need to route applications or divert the relay's management traffic.
    swan = f"""connections {{
    azure {{
        version = 2
        local_addrs = %any
        remote_addrs = {remote_public}
        proposals = aes256-sha256-modp2048
        local {{ auth = psk
                id = {local_public} }}
        remote {{ auth = psk
                 id = {remote_public} }}
        children {{
            bgp {{
                local_ts = {LOCAL_BGP}/32
                remote_ts = {remote_bgp}/32
                esp_proposals = aes256-sha256
                start_action = start
                dpd_action = restart
            }}
        }}
        dpd_delay = 20s
    }}
}}
secrets {{
    ike-azure {{ id-local = {local_public}
                id-remote = {remote_public}
                secret = "{psk}" }}
}}
"""
    bird = f"""log syslog all;
router id {LOCAL_BGP};
protocol device {{ scan time 10; }}
protocol static advertised {{
    ipv4;
    route {PREFIXES[0]} blackhole;
    route {PREFIXES[1]} blackhole;
}}
protocol bgp azure {{
    local {LOCAL_BGP} as 65020;
    neighbor {remote_bgp} as {remote_asn};
    multihop 4;
    source address {LOCAL_BGP};
    connect retry time 10;
    ipv4 {{
        import all;
        export where proto = "advertised";
    }};
}}
"""
    return swan, bird


def command(*args, timeout=60):
    result = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            text=True, timeout=timeout)
    if result.returncode:
        raise RuntimeError("Speaker command failed")
    return result.stdout


def main():
    operation = json.loads(os.environ.pop("VPN_OPERATION"))
    swan, bird = configuration(operation)
    command("ip", "address", "replace", LOCAL_BGP + "/32", "dev", "lo")
    path = Path("/etc/swanctl/conf.d/jomore-vwan.conf")
    descriptor = os.open(path, os.O_CREAT | os.O_TRUNC | os.O_WRONLY, 0o600)
    with os.fdopen(descriptor, "w") as stream:
        stream.write(swan)
    path.chmod(0o600)
    Path("/etc/bird/bird.conf").write_text(bird)
    operation.clear()
    swan = None
    command("bird", "-p", "-c", "/etc/bird/bird.conf")
    command("systemctl", "enable", "--now", "strongswan")
    command("swanctl", "--load-all")
    command("systemctl", "restart", "bird")
    print(json.dumps({"status": "speaker-configured-not-converged",
                      "localBgpIp": LOCAL_BGP, "advertisedPrefixes": PREFIXES,
                      "trafficEndpoint": False}))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print('{"status":"blocked","reason":"Speaker setup failed; secret-bearing details suppressed"}')
        raise SystemExit(2)
