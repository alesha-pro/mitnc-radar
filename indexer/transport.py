"""Bounded, paced JSON API client. Cache scope is one collection run."""

import hashlib
import json
import os
import subprocess
import threading
import time
from collections import Counter
from email.parser import BytesHeaderParser
from pathlib import Path
from urllib.parse import urlencode, urlsplit

import requests

ROOT = Path(__file__).resolve().parent
GH = "https://api.github.com"


def gh_api(url, params, query, raw):
    """Use gh's configured transport without exporting its credentials."""
    route = url.removeprefix(GH + "/")
    if params:
        route += "?" + urlencode(params)
    cmd = ["gh", "api", "--include", route]
    if raw:
        cmd.extend(["-H", "Accept: application/vnd.github.raw+json"])
    if query:
        cmd.extend(["--input", "-"])
    try:
        result = subprocess.run(
            cmd,
            check=False,
            capture_output=True,
            timeout=50,
            input=json.dumps({"query": query}).encode() if query else None,
        )
    except subprocess.TimeoutExpired as exc:
        raise requests.Timeout() from exc
    header, sep, body = result.stdout.partition(b"\r\n\r\n")
    if not sep:
        header, sep, body = result.stdout.partition(b"\n\n")
    if not sep or not header.startswith(b"HTTP/"):
        raise requests.ConnectionError("No HTTP response from gh")
    status, fields = header.split(b"\n", 1)
    response = requests.Response()
    response.status_code = int(status.split()[1])
    response.headers.update(BytesHeaderParser().parsebytes(fields).items())
    response._content = body
    return response


class Client:
    def __init__(self, resume=False):
        self.cache = ROOT / ".cache"
        self.cache.mkdir(exist_ok=True)
        self.run = self.cache / "start"
        if not resume or not self.run.exists():
            self.run.write_text(str(time.time_ns()))
        self.prefix = self.run.read_text()
        self.use_gh = os.getenv("MITNC_USE_GH") == "1"
        self.token = (
            None
            if self.use_gh
            else (
                os.getenv("GITHUB_TOKEN")
                or subprocess.check_output(["gh", "auth", "token"], text=True).strip()
            )
        )
        self.lock = threading.Lock()
        self.times = {}
        self.stats = Counter()
        self.local = threading.local()

    def wait(self, bucket, delay):
        while True:
            with self.lock:
                left = self.times.get(bucket, 0) - time.time()
                if left <= 0:
                    self.times[bucket] = time.time() + delay
                    return
            time.sleep(left)

    def request(self, url, *, params=None, query=None, raw=False, payload=None):
        host = urlsplit(url).hostname
        key = json.dumps([self.prefix, url, params, query, raw]).encode()
        if payload:
            key += json.dumps(payload).encode()
        path = self.cache / hashlib.sha256(key).hexdigest()
        if path.exists():
            status, value = json.loads(path.read_bytes())
            self.stats[host, status] += 1
            return value
        headers = {"User-Agent": "mitnc-radar-indexer/1.1"}
        if host == "marketplace.visualstudio.com":
            headers["Accept"] = "application/json;api-version=7.1-preview.1"
        bucket = host
        delay = {"crates.io": 1.1, "pypistats.org": 1.2}.get(host, 0.24)
        if host == "api.github.com":
            if not self.use_gh:
                headers["Authorization"] = "Bearer " + self.token
            if raw:
                headers["Accept"] = "application/vnd.github.raw+json"
            if "/search/" in url:
                bucket = url.split("/")[-1]
                delay = 6.2 if bucket == "code" else 2.2
            elif query:
                bucket = "graphql"
                delay = 0.5
        if not hasattr(self.local, "s"):
            self.local.s = requests.Session()
        for attempt in range(4):
            self.wait(bucket, delay)
            try:
                r = (
                    gh_api(url, params, query, raw)
                    if self.use_gh and host == "api.github.com"
                    else self.local.s.request(
                        "POST" if query or payload else "GET",
                        url,
                        params=params,
                        json={"query": query} if query else payload,
                        timeout=(8, 35),
                        headers=headers,
                    )
                )
                status = r.status_code
                if (
                    host == "api.github.com"
                    and int(r.headers.get("X-RateLimit-Remaining", 999)) <= 2
                ):
                    reset = float(r.headers.get("X-RateLimit-Reset", time.time() + 60)) + 2
                    with self.lock:
                        self.times[bucket] = max(self.times[bucket], reset)
                if status in (403, 429) or status >= 500:
                    pause = max(2 ** (attempt + 1), int(r.headers.get("Retry-After", "0") or 0))
                    if status in (403, 429):
                        pause = max(pause, 60 if host == "api.github.com" else 5)
                        with self.lock:
                            self.times[bucket] = max(self.times[bucket], time.time() + pause)
                    if attempt < 3 and pause <= 120:
                        time.sleep(pause)
                        continue
                    break
                value = (
                    (r.content.decode("utf8", "replace") if raw else r.json())
                    if status == 200
                    else None
                )
                if query and value and value.get("errors") and not value.get("data"):
                    print("GraphQL", str(value["errors"][0].get("type", "error")), flush=True)
                    if attempt < 3:
                        time.sleep(3**attempt)
                        continue
                    break
                if status in (200, 404, 410):
                    tmp = path.with_suffix(f".{threading.get_ident()}")
                    tmp.write_text(json.dumps([status, value]))
                    tmp.replace(path)
                self.stats[host, status] += 1
                return value
            except (requests.RequestException, ValueError):
                status = "network/parse"
                time.sleep(2**attempt)
        self.stats[host, status] += 1
        print("Unavailable", host, status, flush=True)
        return None

    def gh(self, route, **params):
        return self.request(GH + "/" + route, params=params)

    def graphql(self, query):
        return (self.request(GH + "/graphql", query=query) or {}).get("data") or {}
