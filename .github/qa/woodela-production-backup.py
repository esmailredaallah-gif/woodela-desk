"""Owner-approved backup. Do not emit response bodies, signed URLs, or archive data."""
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import tarfile
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

DATABASE = "woodela-orders-production"
READER = "woodela-owner-orders-reader"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


OPENER = urllib.request.build_opener(NoRedirect())


def send(url, method="GET", headers=None, data=None, timeout=12):
    request = urllib.request.Request(url, method=method, headers=headers or {}, data=data)
    return OPENER.open(request, timeout=timeout)


def export_timeout(_signal, _frame):
    raise TimeoutError()


def run():
    stage = "configuration"
    try:
        token, account = os.environ.get("CF_TOKEN", ""), os.environ.get("CF_ACCOUNT", "")
        mode = os.environ.get("MODE", "preflight")
        if not token or not re.fullmatch(r"[a-fA-F0-9]{32}", account) or mode not in ("preflight", "export"):
            raise ValueError()
        api = "https://api.cloudflare.com/client/v4/accounts/" + account

        def cf(path, data=None, timeout=12):
            headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json"}
            body = None if data is None else json.dumps(data).encode()
            with send(api + path, "GET" if body is None else "POST", headers, body, timeout) as response:
                result = json.load(response)
            if result.get("success") is not True:
                raise ValueError()
            return result["result"]

        if mode == "export":
            stage = "owner approval and private destination"
            if (os.environ.get("GITHUB_EVENT_NAME"), os.environ.get("GITHUB_ACTOR"),
                os.environ.get("GITHUB_TRIGGERING_ACTOR"), os.environ.get("GITHUB_RUN_ATTEMPT"),
                os.environ.get("APPROVAL")) != (
                "workflow_dispatch", "esmailredaallah-gif", "esmailredaallah-gif", "1", "EXPORT WOODELA PRODUCTION"
            ):
                raise ValueError()
            start = dt.datetime.strptime(os.environ.get("WINDOW_START", ""), "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)
            destination = os.environ.get("PRIVATE_PUT", "")
            url = urllib.parse.urlsplit(destination)
            if url.scheme != "https" or not url.hostname or not url.query or url.username or url.password or url.fragment:
                raise ValueError()
            cert = Path(".github/woodela-backup-recipient.pem").resolve()
            subprocess.run(["openssl", "x509", "-in", cert, "-checkend", "0", "-noout"],
                           check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

        stage = "D1 identity"
        matches = [d for d in cf("/d1/database?name=" + DATABASE) if d["name"] == DATABASE]
        if len(matches) != 1 or not re.fullmatch(r"[a-fA-F0-9-]{36}", matches[0]["uuid"]):
            raise ValueError()
        db = matches[0]["uuid"]
        if not any(b.get("type") == "d1" and b.get("name") == "PRODUCTION_ORDERS" and b.get("id") == db
                   for b in cf("/workers/scripts/" + READER + "/settings")["bindings"]):
            raise ValueError()
        api_db = "/d1/database/" + db

        def health():
            query = cf(api_db + "/query", {"sql": "SELECT coalesce(max(seq),0) AS newest FROM orders"})
            if query[0].get("success") is not True or type(query[0]["results"][0]["newest"]) is not int:
                raise ValueError()

        stage = "read-only Time Travel bookmark"
        bookmark = cf(api_db + "/time_travel/bookmark")["bookmark"]
        if not isinstance(bookmark, str) or not bookmark:
            raise ValueError()
        stage = "read-only production order health"
        health()
        print("PASS: production binding, current Time Travel bookmark and order-table read.", flush=True)
        if mode == "preflight":
            return

        stage = "storefront health"
        with send("https://woodela.com/", headers={"User-Agent": "curl/8.0"}) as response:
            if response.status != 200:
                raise ValueError()
        stage = "approved start time"
        now = dt.datetime.now(dt.timezone.utc)
        if not start <= now < start + dt.timedelta(minutes=5):
            raise ValueError()
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            stage = "D1 export or download"
            expiry = time.monotonic() + 300
            params = {"output_format": "polling", "dump_options": {"compatibility": "d1"}}
            healthy = False
            signal.signal(signal.SIGALRM, export_timeout)
            signal.alarm(300)
            try:
                while True:
                    remaining = expiry - time.monotonic()
                    if remaining <= 0:
                        raise TimeoutError()
                    result = cf(api_db + "/export", params, min(12, remaining))
                    status = result.get("status")
                    if status == "complete":
                        break
                    if status == "error" or not result.get("at_bookmark"):
                        raise ValueError()
                    params["current_bookmark"] = result["at_bookmark"]
                    time.sleep(min(1, max(0, expiry - time.monotonic())))
                source_url = result["result"]["signed_url"]
                if urllib.parse.urlsplit(source_url).scheme != "https":
                    raise ValueError()
                dump = folder / "database.sql"
                remaining = expiry - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError()
                with send(source_url, timeout=min(12, remaining)) as response, dump.open("wb") as output:
                    while chunk := response.read1(1024 * 1024):
                        if time.monotonic() >= expiry:
                            raise TimeoutError()
                        output.write(chunk)
                if dump.stat().st_size == 0:
                    raise ValueError()
            except Exception:
                print("Export stopped; no further export polling or automatic retry.", flush=True)
                raise
            finally:
                signal.alarm(0)
                try:
                    health()
                    healthy = True
                    print("PASS: order-table read after export attempt.", flush=True)
                except Exception:
                    print("Order-table read unavailable or unverified after export attempt.", flush=True)

            stage = "encryption and private upload"
            note = folder / "recovery.json"
            note.write_text(json.dumps({"database": DATABASE, "pre_export_bookmark": bookmark,
                                        "export_bookmark": result.get("at_bookmark"), "captured_at": now.isoformat()}))
            bundle = folder / "backup.tar.gz"
            with tarfile.open(bundle, "w:gz") as archive:
                archive.add(dump, arcname=dump.name)
                archive.add(note, arcname=note.name)
            encrypted = folder / "backup.cms"
            subprocess.run(["openssl", "cms", "-encrypt", "-binary", "-outform", "DER", "-aes-256-gcm",
                            "-in", bundle, "-out", encrypted, cert],
                           check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            digest = hashlib.file_digest(encrypted.open("rb"), "sha256").hexdigest()
            with encrypted.open("rb") as package, send(destination, "PUT", {
                "Content-Type": "application/octet-stream", "Content-Length": str(encrypted.stat().st_size)
            }, package, 60) as response:
                if not 200 <= response.status < 300:
                    raise ValueError()
            print("PASS: encrypted backup accepted by configured private endpoint. SHA-256: " + digest, flush=True)
            if not healthy:
                stage = "post-export health verification"
                raise ValueError()
    except urllib.error.HTTPError as failure:
        raise SystemExit(f"Backup stopped at: {stage} (HTTP {failure.code})") from None
    except Exception:
        raise SystemExit("Backup stopped at: " + stage) from None


if __name__ == "__main__":
    run()
