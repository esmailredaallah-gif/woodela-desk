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
VAULT = "esmailredaallah-gif/woodela-backups"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


OPENER = urllib.request.build_opener(NoRedirect())


def send(url, method="GET", headers=None, data=None, timeout=12):
    request = urllib.request.Request(url, method=method, headers=headers or {}, data=data)
    return OPENER.open(request, timeout=timeout)


class PrivateVault:
    def __init__(self, token):
        self.headers = {"Authorization": "Bearer " + token,
                        "Accept": "application/vnd.github+json",
                        "X-GitHub-Api-Version": "2022-11-28"}
        self.api = "https://api.github.com/repos/" + VAULT

    def call(self, path="", method="GET", body=None):
        headers = dict(self.headers)
        if body is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(body).encode()
        with send(self.api + path, method, headers, body) as response:
            return json.load(response)

    def verify(self):
        repo = self.call()
        if (repo.get("full_name") != VAULT or repo.get("visibility") != "private"
                or repo.get("private") is not True or repo.get("archived") is not False
                or repo.get("permissions", {}).get("push") is not True):
            raise ValueError()

    def store(self, archive, digest, tag):
        self.verify()
        asset_size = archive.stat().st_size
        if not 0 < asset_size < 2 * 1024**3:
            raise ValueError()
        release = self.call("/releases", "POST", {"tag_name": tag, "name": tag,
                            "body": "Encrypted WOODELA production D1 backup. SHA-256: " + digest,
                            "draft": True})
        release_id = release["id"]
        if type(release_id) is not int or release.get("draft") is not True:
            raise ValueError()
        url = "https://uploads.github.com/repos/" + VAULT + "/releases/" + str(release_id) + "/assets?name=" + tag + ".cms"
        headers = dict(self.headers, **{"Content-Type": "application/octet-stream",
                                       "Content-Length": str(asset_size)})
        with archive.open("rb") as package, send(url, "POST", headers, package, 90) as response:
            asset = json.load(response)
        if (asset.get("state") != "uploaded" or asset.get("size") != asset_size
                or asset.get("digest") != "sha256:" + digest):
            raise ValueError()
        self.verify()
        published = self.call("/releases/" + str(release_id), "PATCH", {"draft": False})
        if published.get("draft") is not False:
            raise ValueError()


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

        vault_token = os.environ.get("BACKUP_TOKEN", "")
        vault = PrivateVault(vault_token) if vault_token else None
        if mode == "export":
            stage = "owner approval and private destination"
            if (os.environ.get("GITHUB_EVENT_NAME"), os.environ.get("GITHUB_ACTOR"),
                os.environ.get("GITHUB_TRIGGERING_ACTOR"), os.environ.get("GITHUB_RUN_ATTEMPT"),
                os.environ.get("APPROVAL")) != (
                "workflow_dispatch", "esmailredaallah-gif", "esmailredaallah-gif", "1", "EXPORT WOODELA PRODUCTION"
            ):
                raise ValueError()
            start = dt.datetime.strptime(os.environ.get("WINDOW_START", ""), "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)
            if not vault:
                raise ValueError()
            vault.verify()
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
            if vault:
                stage = "private GitHub backup repository"
                vault.verify()
                print("PASS: private backup repository access and write scope visible.", flush=True)
            else:
                print("Private storage is not configured; export stays blocked.", flush=True)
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
            tag = "d1-" + now.strftime("%Y%m%dT%H%M%SZ") + "-" + os.environ["GITHUB_RUN_ID"]
            vault.store(encrypted, digest, tag)
            print("PASS: encrypted backup verified in private storage. SHA-256: " + digest, flush=True)
            if not healthy:
                stage = "post-export health verification"
                raise ValueError()
    except urllib.error.HTTPError as failure:
        raise SystemExit(f"Backup stopped at: {stage} (HTTP {failure.code})") from None
    except Exception:
        raise SystemExit("Backup stopped at: " + stage) from None


if __name__ == "__main__":
    run()
