"""Narrow Megaport guest actions. Invoke only through the protected transport."""

import base64
import hashlib
import http.client
import json
import math
import os
import re
import sys
from urllib.parse import quote as urlquote

import bootstrap_guest as vault


Failure = vault.SafeFailure
UUID = r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
PAIRING_KEY = UUID + r"/[a-z0-9-]+/(?:1|2|any)"
TERMINAL = {"DECOMMISSIONED", "CANCELLED", "CANCELED", "TERMINATED"}


def uid(value):
    if not isinstance(value, str) or not re.fullmatch(UUID, value):
        raise Failure("Expected observed product UUID")
    return value


def name(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-z0-9-]{8,80}", value) or "jomore" not in value:
        raise Failure("Every new product name must contain jomore")
    return value


def fingerprint(payload):
    return hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def build_order(spec):
    action = spec["action"]
    if action == "mcr":
        if type(spec.get("locationId")) is not int or spec["locationId"] <= 0:
            raise Failure("Observed MCR location ID required")
        return [{"locationId": spec["locationId"], "productName": name(spec["name"]),
                 "productType": "MCR2", "portSpeed": 1000, "term": 1,
                 "autoRenewTerm": False}]
    if action not in ("azure-vxcs", "google-vxc"):
        raise Failure("Unsupported provider order action")
    parent = uid(spec["mcrUid"])
    endpoints = spec["endpoints"]
    expected_count = 2 if action == "azure-vxcs" else 1
    if not isinstance(endpoints, list) or len(endpoints) != expected_count:
        raise Failure("Exact observed primary/secondary or single Google endpoint required")
    if len({uid(item["productUid"]) for item in endpoints}) != expected_count:
        raise Failure("Duplicate provider endpoint")
    connections = []
    for endpoint in endpoints:
        if action == "azure-vxcs":
            partner = {"connectType": "AZURE", "serviceKey": uid(spec["serviceKey"]),
                       "peers": [{"type": "private"}]}
        else:
            key = spec["pairingKey"]
            if not isinstance(key, str) or not re.fullmatch(PAIRING_KEY, key):
                raise Failure("Observed Google pairing key required")
            partner = {"connectType": "GOOGLE", "pairingKey": key}
        connections.append({
            "productName": name(endpoint["name"]), "productType": "VXC",
            "rateLimit": 50, "term": 1, "autoRenewTerm": False, "shutdown": False,
            "aEnd": {"vlan": 0},
            "bEnd": {"productUid": endpoint["productUid"], "partnerConfig": partner},
        })
    if len({item["productName"] for item in connections}) != expected_count:
        raise Failure("Duplicate new product name")
    return [{"productUid": parent, "associatedVxcs": connections}]


def order_names(payload):
    return ([item["productName"] for item in payload]
            if "associatedVxcs" not in payload[0]
            else [item["productName"] for item in payload[0]["associatedVxcs"]])


def flatten_products(value):
    if not isinstance(value, list):
        raise Failure("Product list response shape changed")
    result = []
    for product in value:
        if not isinstance(product, dict):
            raise Failure("Invalid product list")
        result.append(product)
        if isinstance(product.get("associatedVxcs"), list):
            result.extend(product["associatedVxcs"])
    return result


def product_id(product):
    return product.get("productUid") or product.get("technicalServiceUid") or product.get("vxcJTechnicalServiceUid")


def product_name(product):
    return product.get("productName") or product.get("serviceName") or product.get("name")


def summary(product):
    return {key: value for key, value in {
        "uid": product_id(product), "name": product_name(product),
        "type": product.get("productType"), "state": product.get("provisioningStatus"),
        "term": product.get("contractTermMonths"),
        "autoRenewTerm": product.get("autoRenewTerm"),
    }.items() if value is not None}


def validation_prices(response, names, currency, maximum):
    if (not isinstance(currency, str) or not re.fullmatch("[A-Z]{3}", currency)
            or type(maximum) not in (int, float) or not math.isfinite(maximum) or maximum < 0):
        raise Failure("Private currency and finite exact-order monthly ceiling required")
    if not isinstance(response, list) or len(response) != len(names):
        raise Failure("Validation price row count does not match exact order")
    found = []
    for row in response:
        price = row.get("price", {})
        rate = price.get("monthlyRate")
        if (row.get("serviceName") not in names or price.get("currency") != currency
                or type(rate) not in (int, float) or not math.isfinite(rate) or rate < 0
                or price.get("empty") is True):
            raise Failure("Validation lacks exact named account-effective monthly prices")
        # A nonzero setup charge needs an independently reviewed ceiling, not guessing.
        if any(price.get(key, 0) not in (0, None) for key in
               ("hourlySetup", "dailySetup", "monthlySetup", "hourlyRate", "dailyRate")):
            raise Failure("Nonzero setup charge needs separate cost review")
        found.append({"name": row["serviceName"], "currency": currency, "monthlyRate": rate,
                      "termEcho": row.get("term"), "autoRenewTermEcho": row.get("autoRenewTerm")})
    if len({item["name"] for item in found}) != len(names) or sum(item["monthlyRate"] for item in found) > maximum:
        raise Failure("Exact-order price exceeds private reviewed monthly ceiling")
    if any((item["termEcho"] is not None
            and (type(item["termEcho"]) is not int or item["termEcho"] != 1))
           or (item["autoRenewTermEcho"] is not None and item["autoRenewTermEcho"] is not False)
           for item in found):
        raise Failure("Validation reports a committed term or renewal")
    return found


class Provider:
    def __init__(self, bearer):
        self.bearer = bearer
        self.mutation_attempted = False

    def call(self, method, path, body=None, missing_ok=False):
        allowed = (
            method == "GET" and (
                path in ("/v2/products", "/v2/locations", "/v2/market")
                or re.fullmatch(r"/v2/product/" + UUID, path)
                or re.fullmatch(r"/v2/secure/azure/" + UUID, path)
                or re.fullmatch(r"/v2/secure/google/[A-Za-z0-9%_-]+", path)
                or re.fullmatch(r"/v2/product/mcr2/" + UUID + r"/diagnostics/routes/bgp", path)
                or path in ("/v2/dropdowns/partner/megaports?vxcPermitted=true&connectType=GOOGLE",
                            "/v2/dropdowns/partner/megaports?vxcPermitted=true&connectType=AZURE")
            )
        ) or (
            method == "POST" and (
                path in ("/v3/networkdesign/validate", "/v3/networkdesign/buy")
                or re.fullmatch(r"/v3/product/" + UUID + "/action/CANCEL_NOW", path)
            )
        ) or (
            method == "PUT" and re.fullmatch(r"/v2/product/mcr2/" + UUID, path)
            and body == {"autoRenewTerm": False}
        ) or (
            method == "PUT" and re.fullmatch(r"/v3/product/vxc/" + UUID, path)
            and isinstance(body, dict) and set(body) == {"shutdown"}
            and type(body["shutdown"]) is bool
        )
        if not allowed:
            raise Failure("Provider HTTP endpoint outside action allowlist")
        mutating = method in ("POST", "PUT") and path != "/v3/networkdesign/validate"
        if mutating:
            self.mutation_attempted = True
        connection = http.client.HTTPSConnection("api.megaport.com", timeout=60)
        try:
            connection.request(method, path, body=None if body is None else json.dumps(body),
                               headers={"Authorization": "Bearer " + self.bearer,
                                        "Content-Type": "application/json"})
            response = connection.getresponse()
            raw = response.read(4 * 1024 * 1024 + 1)
            if (response.status == 404 and missing_ok and method == "GET"
                    and re.fullmatch(r"/v2/product/" + UUID, path)):
                return {"_notFound": True}
            if not 200 <= response.status < 300 or len(raw) > 4 * 1024 * 1024:
                raise Failure("Provider request failed; inspect owned IDs before retry")
            if not raw:
                return None
            decoded = json.loads(raw)
            return decoded.get("data") if isinstance(decoded, dict) else None
        finally:
            connection.close()

    def owned(self, identity, expected_name, owned, missing_ok=False):
        uid(identity)
        if {"uid": identity, "name": expected_name} not in owned:
            raise Failure("Product not creation-proven in parent ledger")
        product = self.call("GET", "/v2/product/" + identity, missing_ok=missing_ok)
        if missing_ok and product == {"_notFound": True}:
            return product
        if not isinstance(product, dict) or product_id(product) != identity or product_name(product) != expected_name:
            raise Failure("Owned product identity/name mismatch")
        return product

    def execute(self, spec):
        action = spec["action"]
        owned = spec.get("ownedProducts", [])
        if action == "set-owned-vxcs-shutdown":
            products = spec.get("products")
            shutdown = spec.get("shutdown")
            if (not isinstance(products, list) or not 1 <= len(products) <= 3
                    or len({item.get("uid") for item in products}) != len(products)
                    or type(shutdown) is not bool):
                raise Failure("One to three distinct owned VXCs and explicit shutdown boolean required")
            for item in products:
                product = self.owned(item["uid"], item["name"], owned)
                if product.get("productType") != "VXC" or product.get("provisioningStatus") in TERMINAL:
                    raise Failure("Only active creation-proven VXCs may be administratively toggled")
            for item in products:
                self.call("PUT", "/v3/product/vxc/" + item["uid"], {"shutdown": shutdown})
            return {"status": "vxc-admin-change-submitted-runtime-readback-required",
                    "shutdown": shutdown, "products": products}
        if action == "inspect-owned":
            if not isinstance(owned, list) or not 1 <= len(owned) <= 4:
                raise Failure("One to four creation-proven products required")
            return {"status": "owned-observations-not-graded", "products": [
                self.execute({"action": "inspect", **item, "ownedProducts": owned})
                for item in owned]}
        if action == "cancel-owned-vxcs":
            products = spec.get("products")
            if (not isinstance(products, list) or not 1 <= len(products) <= 3
                    or len({item.get("uid") for item in products}) != len(products)
                    or spec.get("externalAttachmentsReleased") is not True):
                raise Failure("One to three distinct owned VXCs and released dependencies required")
            # Validate the entire target set before the first cancellation.
            for item in products:
                product = self.owned(item["uid"], item["name"], owned)
                if product.get("productType") != "VXC":
                    raise Failure("Batch cancellation cannot include a parent MCR")
            return {"status": "vxc-cancellations-submitted-not-yet-verified", "products": [
                self.execute({"action": "cancel", **item, "ownedProducts": owned,
                              "externalAttachmentsReleased": True}) for item in products]}
        if action in ("lookup-azure", "lookup-google"):
            is_azure = action == "lookup-azure"
            key = uid(spec["serviceKey"]) if is_azure else spec["pairingKey"]
            if not is_azure and not re.fullmatch(PAIRING_KEY, key):
                raise Failure("Invalid pairing key")
            lookup = self.call("GET", "/v2/secure/" + ("azure/" if is_azure else "google/")
                               + urlquote(key, safe=""))
            if not isinstance(lookup, dict):
                raise Failure("Endpoint lookup shape changed")
            ports = lookup.get("megaports")
            if not isinstance(ports, list):
                raise Failure("Endpoint lookup lacks compatible partner ports")
            preferred = spec.get("preferredLocationId")
            if preferred is not None:
                if type(preferred) is not int or preferred <= 0:
                    raise Failure("Preferred location must be an observed positive ID")
                ports = sorted(ports, key=lambda p: (
                    p.get("locationId") != preferred, str(p.get("productUid", ""))))
            return {"status": "lookup-only", "bandwidth": lookup.get("bandwidth"),
                    "bandwidths": lookup.get("bandwidths"),
                    "endpoints": [{field: item[field] for field in
                                   ("productUid", "locationId", "type", "name") if field in item}
                                  for item in ports[:8]],
                    "truncated": len(ports) > 8,
                    "selection": "preferred-location-first" if preferred else "provider-order"}
        if action in ("reconcile", "baseline"):
            names = spec["names"]
            if not isinstance(names, list) or not 1 <= len(names) <= 3:
                raise Failure("One to three exact attempted names required")
            for value in names:
                name(value)
            products = flatten_products(self.call("GET", "/v2/products"))
            matches = {product_id(item): summary(item) for item in products if product_name(item) in names}
            return {"status": "read-only-reconciliation-not-ownership", "products": list(matches.values()),
                    "productUidSetSha256": fingerprint(sorted({
                        product_id(item) for item in products if product_id(item)}))}
        if action in ("mcr", "azure-vxcs", "google-vxc"):
            payload = build_order(spec)
            if action != "mcr":
                parent = self.owned(spec["mcrUid"], spec["mcrName"], owned)
                if parent.get("contractTermMonths") != 1:
                    raise Failure("Parent MCR No Minimum Term not observed")
            names = order_names(payload)
            existing = flatten_products(self.call("GET", "/v2/products"))
            if any(product_name(item) in names for item in existing):
                raise Failure("Order name already exists; reconcile instead of buying twice")
            if action == "azure-vxcs":
                lookup = self.call("GET", "/v2/secure/azure/" + spec["serviceKey"])
                if not isinstance(lookup, dict) or lookup.get("bandwidth") != 50:
                    raise Failure("Service key does not identify reviewed 50-Mbps circuit")
                ports = lookup.get("megaports", [])
                for endpoint, role in zip(spec["endpoints"], ("primary", "secondary")):
                    if not any(item.get("productUid") == endpoint["productUid"] and item.get("type") == role
                               for item in ports):
                        raise Failure("Azure key endpoint does not match exact primary/secondary handoff")
            if action == "google-vxc":
                lookup = self.call("GET", "/v2/secure/google/" + urlquote(spec["pairingKey"], safe=""))
                if (not isinstance(lookup, dict) or 50 not in lookup.get("bandwidths", [])
                        or not any(item.get("productUid") == spec["endpoints"][0]["productUid"]
                                   for item in lookup.get("megaports", []))):
                    raise Failure("Google endpoint not compatible with exact pairing key")
                catalog = self.call("GET", "/v2/dropdowns/partner/megaports?vxcPermitted=true&connectType=GOOGLE")
                endpoint = spec["endpoints"][0]
                if not isinstance(catalog, list) or not any(
                    item.get("productUid") == endpoint["productUid"] and item.get("connectType") == "GOOGLE"
                    for item in catalog
                ):
                    raise Failure("Google endpoint not independently observed in current catalog")
            prices = validation_prices(self.call("POST", "/v3/networkdesign/validate", payload),
                                       names, spec["currency"], spec["maximumMonthlyRate"])
            receipt = {"payloadSha256": fingerprint(payload), "prices": prices,
                       "requestedTerm": 1, "requestedAutoRenewTerm": False,
                       "autoRenewCreateField": "not-documented; No Minimum Term has no committed renewal",
                       "productNames": names}
            if spec.get("mode") == "validate":
                return {"status": "validated-not-purchased", **receipt}
            if spec.get("mode") != "buy" or spec.get("validatedPayloadSha256") != receipt["payloadSha256"]:
                raise Failure("Buy requires exact prior validated payload digest")
            response = self.call("POST", "/v3/networkdesign/buy", payload)
            # Never repeat a buy, even if response IDs or subsequent readback are missing.
            if not isinstance(response, list):
                raise Failure("Purchase outcome uncertain; reconcile names, never blindly retry")
            products = []
            for item in response:
                if product_name(item) in names and product_id(item):
                    products.append(summary(item))
                vxc = item.get("vxc")
                if isinstance(vxc, dict) and product_name(vxc) in names and product_id(vxc):
                    products.append(summary(vxc))
            if len(products) != len(names):
                raise Failure("Purchase IDs incomplete; reconcile names, never blindly retry")
            return {"status": "buy-returned-requires-product-readback", "products": products, **receipt}
        if action == "inspect":
            product = self.owned(spec["uid"], spec["name"], owned, missing_ok=True)
            if product == {"_notFound": True}:
                return {"status": "owned-product-verified-not-found", "uid": spec["uid"]}
            result = summary(product)
            if product.get("provisioningStatus") in TERMINAL:
                return {"status": "owned-product-verified-terminal", "product": result}
            if product.get("contractTermMonths") != 1:
                return {"status": "contract-unconfirmed-stop-orders", "product": result}
            if product.get("autoRenewTerm") is True:
                return {"status": "renewal-enabled-stop-orders", "product": result}
            return {"status": "observed-no-minimum-term", "product": result,
                    "renewal": "disabled" if product.get("autoRenewTerm") is False
                    else "not-returned; not applicable to committed renewal for term1"}
        if action == "mcr-routes":
            product = self.owned(spec["uid"], spec["name"], owned)
            if product.get("productType") != "MCR2":
                raise Failure("Route diagnostics require the creation-proven MCR")
            routes = self.call("GET", "/v2/product/mcr2/" + spec["uid"] + "/diagnostics/routes/bgp")
            if routes is None:
                return {"status": "route-diagnostics-unavailable",
                        "uid": spec["uid"], "complete": False}
            encoded = json.dumps(routes, separators=(",", ":"))
            if len(encoded.encode()) > 1800:
                return {"status": "route-evidence-exceeds-protected-receipt-budget",
                        "uid": spec["uid"], "complete": False}
            return {"status": "route-diagnostics-observed-not-graded", "uid": spec["uid"],
                    "routes": routes, "complete": True}
        if action == "disable-mcr-renewal":
            product = self.owned(spec["uid"], spec["name"], owned)
            if product.get("productType") != "MCR2" or product.get("contractTermMonths") != 1:
                raise Failure("Only owned No Minimum Term MCR renewal flag may be updated")
            self.call("PUT", "/v2/product/mcr2/" + spec["uid"], {"autoRenewTerm": False})
            return {"status": "renewal-false-update-accepted-readback-required", "uid": spec["uid"]}
        if action == "cancel":
            product = self.owned(spec["uid"], spec["name"], owned)
            if product.get("productType") not in ("MCR2", "VXC"):
                raise Failure("Cancellation restricted to owned MCR/VXC")
            if product.get("productType") == "MCR2":
                children = product.get("associatedVxcs")
                if not isinstance(children, list) or any(
                    item.get("provisioningStatus") not in TERMINAL for item in children
                ):
                    raise Failure("MCR still has active or unknown child VXCs; cancel them first")
            if spec.get("externalAttachmentsReleased") is not True:
                raise Failure("Parent must first release exact Azure peering/Google attachment dependencies")
            self.call("POST", "/v3/product/" + spec["uid"] + "/action/CANCEL_NOW",
                      {"cancellation_reason": "PROOF_OF_CONCEPT",
                       "cancellation_comment": "Owned autonomous control-plane lab completed"})
            return {"status": "cancellation-submitted-not-yet-verified", "uid": spec["uid"]}
        raise Failure("Unsupported provider action")


def authenticate(token, vault_host, private_ip):
    if not re.fullmatch(r"[a-zA-Z0-9-]+\.vault\.azure\.net", vault_host):
        raise Failure("Invalid vault hostname")
    values = []
    for secret in ("megaport-api-key", "megaport-api-secret"):
        response = vault.request(vault_host, "GET", "/secrets/" + secret + "?api-version=7.4",
                                 {"Authorization": "Bearer " + token}, address=private_ip)
        value = response.get("value")
        if not isinstance(value, str) or not value:
            raise Failure("Credential missing")
        values.append(value)
    auth = vault.request("auth-m2m.megaport.com", "POST", "/oauth2/token", {
        "Authorization": "Basic " + base64.b64encode(":".join(values).encode()).decode(),
        "Content-Type": "application/x-www-form-urlencoded"}, "grant_type=client_credentials")
    values.clear()
    bearer = auth.get("access_token")
    if not isinstance(bearer, str) or not bearer:
        raise Failure("Provider authentication failed")
    return Provider(bearer)


def main():
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    public_key = vault.load_public_key(os.environ["QUOTE_PUBLIC_KEY"])
    operation = json.loads(os.environ.pop("PROVIDER_OPERATION"))
    token = os.environ.pop("VAULT_TOKEN")
    provider = None
    try:
        provider = authenticate(token, os.environ["VAULT_HOST"], os.environ["PRIVATE_IP"])
        token = None
        result = provider.execute(operation)
    except Exception as error:
        result = {"status": "uncertain-reconcile-before-retry"
                  if provider and provider.mutation_attempted else "blocked-no-provider-mutation",
                  "reason": str(error) if isinstance(error, Failure)
                  else "Provider operation failed (" + type(error).__name__ + "); raw details suppressed"}
    finally:
        token = None
        if provider:
            provider.bearer = None
    plaintext = json.dumps(result, separators=(",", ":"), allow_nan=False).encode()
    key = AESGCM.generate_key(bit_length=256)
    nonce = os.urandom(12)
    envelope = {
        "algorithm": "RSA4096-OAEP-SHA256+A256GCM",
        "key": base64.b64encode(public_key.encrypt(
            key, padding.OAEP(mgf=padding.MGF1(hashes.SHA256()),
                              algorithm=hashes.SHA256(), label=None))).decode(),
        "nonce": base64.b64encode(nonce).decode(),
        "ciphertext": base64.b64encode(AESGCM(key).encrypt(nonce, plaintext, b"vwan-provider-v1")).decode(),
    }
    output = json.dumps(envelope, separators=(",", ":"))
    if len(output) > 3800:
        raise Failure("Encrypted result too large; reconcile before retry")
    print(output)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print('{"status":"blocked-or-uncertain","reason":"No plaintext provider details retained; reconcile before retry"}')
        sys.exit(2)
