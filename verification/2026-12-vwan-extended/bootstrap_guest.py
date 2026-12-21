"""Managed Run Command guest: credentials stay in memory; no provider purchases."""

import base64
import hashlib
import http.client
import ipaddress
import json
import math
import os
import re
import socket
import ssl
import sys
from urllib.parse import urlencode


class SafeFailure(Exception):
    pass


class PrivateVaultConnection(http.client.HTTPSConnection):
    def __init__(self, host, address):
        super().__init__(host, timeout=30, context=ssl.create_default_context())
        self.address = str(ipaddress.IPv4Address(address))

    def connect(self):
        transport = socket.create_connection((self.address, 443), self.timeout)
        self.sock = self._context.wrap_socket(transport, server_hostname=self.host)


def request(host, method, path, headers=None, body=None, address=None):
    allowed = (
        host.endswith(".vault.azure.net")
        and method == "GET"
        and re.fullmatch(r"/secrets/megaport-api-(key|secret)\?api-version=7\.4", path)
    ) or (
        host == "auth-m2m.megaport.com"
        and method == "POST"
        and path == "/oauth2/token"
    ) or (
        host == "api.megaport.com"
        and (
            (method == "GET" and path in ("/v2/market", "/v2/locations"))
            or (
                method == "GET"
                and path == "/v2/dropdowns/partner/megaports?vxcPermitted=true&connectType=AZURE"
            )
            or (method == "POST" and path in ("/v4/pricebook/product", "/v3/networkdesign/validate"))
        )
    )
    if not allowed:
        raise SafeFailure("HTTP endpoint outside quote allowlist")
    connection = (
        PrivateVaultConnection(host, address)
        if address is not None
        else http.client.HTTPSConnection(host, timeout=30)
    )
    try:
        connection.request(method, path, body=body, headers=headers or {})
        response = connection.getresponse()
        if response.status != 200:
            raise SafeFailure("HTTP status " + str(response.status))
        raw = response.read(4 * 1024 * 1024 + 1)
        if len(raw) > 4 * 1024 * 1024:
            raise SafeFailure("HTTP response exceeds quote limit")
        return json.loads(raw)
    finally:
        connection.close()


def data(payload):
    if not isinstance(payload, dict) or "data" not in payload:
        raise SafeFailure("Provider response shape changed")
    return payload["data"]


def price_summary(payload, expected_type, currency):
    price = data(payload)
    if (
        not isinstance(price, dict)
        or price.get("productType") != expected_type
        or price.get("currency") != currency
        or price.get("empty") is True
        or not isinstance(price.get("monthlyRate"), (int, float))
        or isinstance(price["monthlyRate"], bool)
        or not math.isfinite(price["monthlyRate"])
        or price["monthlyRate"] < 0
    ):
        raise SafeFailure("Missing or ambiguous account-effective price")
    # These amounts are encrypted before Managed Run Command emits any output.
    return {key: price[key] for key in ("productType", "currency", "monthlyRate", "monthlyRackRate")
            if key in price}


def load_public_key(pem):
    try:
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import rsa
    except ImportError:
        raise SafeFailure("Guest cryptography unavailable; no secrets requested") from None
    key = serialization.load_pem_public_key(pem.encode())
    if not isinstance(key, rsa.RSAPublicKey) or key.key_size != 4096:
        raise SafeFailure("4096-bit RSA public key required")
    return key


def encrypt_prices(result, public_key):
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding

    encrypted = []
    for price in result.pop("prices"):
        encoded = json.dumps(price, separators=(",", ":"), allow_nan=False).encode()
        if len(encoded) > 446:
            raise SafeFailure("Commercial quote exceeds RSA-OAEP envelope limit")
        ciphertext = public_key.encrypt(
            encoded, padding.OAEP(mgf=padding.MGF1(hashes.SHA256()),
                                  algorithm=hashes.SHA256(), label=None))
        encrypted.append(base64.b64encode(ciphertext).decode())
    result["encryptedPrices"] = encrypted
    result["priceEncryption"] = "RSA-4096-OAEP-SHA256"
    return result


def quote(vault_host, private_ip, vault_token):
    if not re.fullmatch(r"[a-zA-Z0-9-]+\.vault\.azure\.net", vault_host):
        raise SafeFailure("Invalid vault hostname")
    headers = {"Authorization": "Bearer " + vault_token}
    credentials = []
    for name in ("megaport-api-key", "megaport-api-secret"):
        payload = request(vault_host, "GET", "/secrets/" + name + "?api-version=7.4",
                          headers, address=private_ip)
        value = payload.get("value")
        if not isinstance(value, str) or not value:
            raise SafeFailure("Credential missing")
        credentials.append(value)
    headers.clear()
    vault_token = None
    basic = base64.b64encode(":".join(credentials).encode()).decode()
    auth = request("auth-m2m.megaport.com", "POST", "/oauth2/token",
                   {"Authorization": "Basic " + basic,
                    "Content-Type": "application/x-www-form-urlencoded"},
                   urlencode({"grant_type": "client_credentials"}))
    credentials.clear()
    basic = None
    token = auth.get("access_token")
    if not isinstance(token, str) or not token:
        raise SafeFailure("Provider authentication returned no token")
    auth.clear()
    headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json"}
    token = None
    markets = data(request("api.megaport.com", "GET", "/v2/market", headers))
    locations = data(request("api.megaport.com", "GET", "/v2/locations", headers))
    partners = data(request("api.megaport.com", "GET",
                            "/v2/dropdowns/partner/megaports?vxcPermitted=true&connectType=AZURE",
                            headers))
    if not all(isinstance(value, list) for value in (markets, locations, partners)):
        raise SafeFailure("Catalog response shape changed")
    currencies = {}
    for market in markets:
        code = market.get("country")
        currency = market.get("currencyEnum")
        if market.get("active") is True and isinstance(code, str) and re.fullmatch("[A-Z]{2}", code):
            if isinstance(currency, str) and re.fullmatch("[A-Z]{3}", currency):
                currencies[code] = currency
    candidates = [
        item for item in locations
        if item.get("status") == "Active"
        and item.get("market") in currencies
        and item.get("products", {}).get("mcr") is True
        and 1000 in item.get("products", {}).get("mcr2", [])
        and (item.get("market"), item.get("metro")) in
        (("SE", "Stockholm"), ("DE", "Frankfurt"), ("NL", "Amsterdam"))
    ]
    rank = {"SE": 0, "DE": 1, "NL": 2}
    candidates.sort(key=lambda item: (rank[item["market"]], item["id"]))
    if not candidates:
        raise SafeFailure("No quoted European 1-Gbps MCR candidate in an active market")
    mcr = candidates[0]
    stockholm = {item["id"] for item in locations if item.get("metro") == "Stockholm"}
    azure = [item for item in partners if item.get("locationId") in stockholm
             and item.get("connectType") == "AZURE"]
    if not azure:
        raise SafeFailure("No independently identified Azure Stockholm partner endpoint")
    azure.sort(key=lambda item: str(item.get("productUid", "")))
    endpoint = azure[0]
    currency = currencies[mcr["market"]]
    requests = [
        {"productType": "MCR2", "currency": currency, "locationId": mcr["id"],
         "speed": 1000, "term": 1},
        {"productType": "VXC", "currency": currency, "aLocationId": mcr["id"],
         "bLocationId": endpoint["locationId"], "speed": 50, "term": 1,
         "aEndProductType": "MCR2", "connectType": "AZURE"},
    ]
    prices = [
        price_summary(request("api.megaport.com", "POST", "/v4/pricebook/product",
                              headers, json.dumps(item)), item["productType"], currency)
        for item in requests
    ]
    order = [{"locationId": mcr["id"], "productName": "jomore-copilot-vwan-quote-only",
              "productType": "MCR2", "portSpeed": 1000,
              "market": mcr["market"], "term": 1, "autoRenewTerm": False}]
    validation = data(request("api.megaport.com", "POST", "/v3/networkdesign/validate",
                              headers, json.dumps(order)))
    if not isinstance(validation, list) or len(validation) != 1:
        raise SafeFailure("MCR validation response shape changed")
    validated = validation[0]
    if validated.get("productType") != "MCR2":
        raise SafeFailure("MCR validation identity changed")
    headers.clear()
    return {
        "status": "quoted-not-purchased",
        "quoteRequests": requests,
        "prices": prices,
        "mcrOrderValidation": {
            "request": order,
            "termEcho": validated.get("term"),
            "autoRenewTermEcho": validated.get("autoRenewTerm"),
            "pricePresent": isinstance(validated.get("price"), dict),
            "responseSha256": hashlib.sha256(json.dumps(validation, sort_keys=True).encode()).hexdigest(),
        },
        "azurePartnerLocationId": endpoint["locationId"],
        "vxcMultiplicity": 2,
        "limitations": [
            "VXC price is location-based, not an actual two-path circuit order validation",
            "No circuit, service key, MCR or VXC was created",
            "Missing term/no-renewal response fields are not proof of enforcement",
            "Advertiser feasibility and full purchase approval remain separate gates",
        ],
    }


def main():
    token = os.environ.pop("VAULT_TOKEN", None)
    if not token:
        raise SafeFailure("Protected token environment variable missing")
    try:
        public_key = load_public_key(os.environ["QUOTE_PUBLIC_KEY"])
        result = quote(os.environ["VAULT_HOST"], os.environ["PRIVATE_IP"], token)
        result = encrypt_prices(result, public_key)
    finally:
        token = None
    output = json.dumps(result, separators=(",", ":"), allow_nan=False)
    if len(output) > 3800:
        raise SafeFailure("Quote output exceeds Managed Run Command retention limit")
    print(output)


if __name__ == "__main__":
    try:
        main()
    except SafeFailure as error:
        print(json.dumps({"status": "blocked", "reason": str(error)}))
        sys.exit(2)
    except Exception:
        # Never serialize an exception from credential-bearing HTTP requests.
        print('{"status":"blocked","reason":"Guest execution failed; raw details suppressed"}')
        sys.exit(2)
