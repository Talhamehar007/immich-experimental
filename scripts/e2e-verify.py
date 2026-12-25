#!/usr/bin/env python3
"""
End-to-End Verification Suite for Immich-Experimental (v4)
Verifies core APIs, Uploads, Streaming, Search, Web Chunks, and Cleanup.

Environment variables:
  IMMICH_BASE_URL        (default: http://127.0.0.1:3283)
  IMMICH_API_KEY         (required for authenticated API checks)
  IMMICH_SESSION_COOKIE  (optional: immich_access_token=...)
  IMMICH_TEST_EMAIL      (optional: expected email for /users/me check)
  IMMICH_TEST_HEIC       (optional: path to a local .heic sample file)
"""
from __future__ import annotations

import json
import os
import random
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from io import BytesIO
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
WEB_URL = os.environ.get("IMMICH_BASE_URL", "http://127.0.0.1:3283").rstrip("/")
BASE_URL = f"{WEB_URL}/api"
API_KEY = os.environ.get("IMMICH_API_KEY", "")
COOKIE = os.environ.get("IMMICH_SESSION_COOKIE", "")
EXPECTED_EMAIL = os.environ.get("IMMICH_TEST_EMAIL", "")
SAMPLE_HEIC = os.environ.get("IMMICH_TEST_HEIC", "")

passed_tests = 0
skipped_tests = 0
failed_tests = 0


class SkipTest(Exception):
    pass


def test(name: str):
    def decorator(fn):
        global passed_tests, skipped_tests, failed_tests
        print(f"[*] Testing {name}...", end=" ", flush=True)
        try:
            fn()
            print("\033[92mPASS\033[0m")
            passed_tests += 1
        except SkipTest as reason:
            print(f"\033[93mSKIP\033[0m: {reason}")
            skipped_tests += 1
        except Exception as e:
            print(f"\033[91mFAIL\033[0m: {e}")
            failed_tests += 1
        return fn

    return decorator


def require_api_key() -> None:
    if not API_KEY:
        raise SkipTest("IMMICH_API_KEY not set")


def req(path: str, method: str = "GET", data=None, headers=None, expect_status=200):
    url = f"{BASE_URL}{path}" if path.startswith("/") else path
    h = {"User-Agent": "Immich-E2E-Tester"}
    if API_KEY:
        h["x-api-key"] = API_KEY
    if headers:
        h.update(headers)
        if "x-api-key" in h and not h["x-api-key"]:
            del h["x-api-key"]

    body = None
    if data is not None:
        if isinstance(data, (dict, list)):
            body = json.dumps(data).encode("utf-8")
            h["Content-Type"] = "application/json"
        elif isinstance(data, bytes):
            body = data

    request = urllib.request.Request(url, data=body, headers=h, method=method)
    expected = (
        [expect_status]
        if isinstance(expect_status, int)
        else (list(expect_status) if expect_status is not None else [])
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            status = response.getcode()
            resp_body = response.read()
            if expect_status is not None and status not in expected:
                raise AssertionError(f"Expected status {expect_status}, got {status}")
            return status, resp_body, response.headers
    except urllib.error.HTTPError as e:
        resp_body = e.read()
        if expect_status is not None and e.code in expected:
            return e.code, resp_body, e.headers
        raise AssertionError(f"HTTP {e.code}: {resp_body.decode('utf-8', errors='ignore')}")


def upload_file(filename: str, file_bytes: bytes, is_favorite: bool = False, extra_fields=None, expect_status=(200, 201)):
    boundary = "----WebKitFormBoundary" + str(int(time.time() * 1000))
    body = bytearray()

    fields = {
        "fileCreatedAt": "2026-10-16T04:00:00.000Z",
        "fileModifiedAt": "2026-10-16T04:00:00.000Z",
        "isFavorite": "true" if is_favorite else "false",
    }
    if extra_fields:
        fields.update(extra_fields)

    for k, v in fields.items():
        body.extend(f"--{boundary}\r\n".encode("utf-8"))
        body.extend(f'Content-Disposition: form-data; name="{k}"\r\n\r\n'.encode("utf-8"))
        body.extend(f"{v}\r\n".encode("utf-8"))

    body.extend(f"--{boundary}\r\n".encode("utf-8"))
    body.extend(f'Content-Disposition: form-data; name="assetData"; filename="{filename}"\r\n'.encode("utf-8"))
    body.extend(b"Content-Type: application/octet-stream\r\n\r\n")
    body.extend(file_bytes)
    body.extend(b"\r\n")
    body.extend(f"--{boundary}--\r\n".encode("utf-8"))

    headers = {"Content-Type": f"multipart/form-data; boundary={boundary}"}
    return req("/assets", method="POST", data=bytes(body), headers=headers, expect_status=expect_status)


def expected_server_major() -> int:
    pkg_json = REPO_ROOT / "server" / "package.json"
    if pkg_json.is_file():
        version = json.loads(pkg_json.read_text()).get("version", "")
        match = re.match(r"^(\d+)\.", version)
        if match:
            return int(match.group(1))
    return 4


print("\n=======================================================")
print("   IMMICH-EXPERIMENTAL END-TO-END VERIFICATION SUITE  ")
print("=======================================================\n")

uploaded_asset_ids: list[str] = []
last_jpeg_bytes: bytes | None = None
root_html = ""

try:
    @test("Server Ping (GET /server/ping)")
    def test_server_ping():
        _, body, _ = req("/server/ping")
        assert json.loads(body).get("res") == "pong"

    @test("Server Version (GET /server/version)")
    def test_server_version():
        _, body, _ = req("/server/version")
        v = json.loads(body)
        expected_major = expected_server_major()
        assert v["major"] == expected_major, f"Expected major {expected_major}, got {v}"
        assert isinstance(v["minor"], int) and isinstance(v["patch"], int)

    @test("Public Config (GET /public/config)")
    def test_public_config():
        _, body, _ = req("/public/config")
        c = json.loads(body)
        assert isinstance(c, dict) and len(c) > 0

    @test("Server Media Types (GET /server/media-types)")
    def test_media_types():
        _, body, _ = req("/server/media-types")
        mt = json.loads(body)
        assert ".mp4" in mt["video"]
        assert ".heic" in mt["image"]

    @test("Current User Info (GET /users/me)")
    def test_users_me():
        require_api_key()
        _, body, _ = req("/users/me")
        u = json.loads(body)
        assert "id" in u and "email" in u
        if EXPECTED_EMAIL:
            assert u["email"] == EXPECTED_EMAIL, f"Expected {EXPECTED_EMAIL}, got {u['email']}"

    @test("Cookie Auth Check (GET /users/me with cookie)")
    def test_cookie_auth():
        if not COOKIE:
            raise SkipTest("IMMICH_SESSION_COOKIE not set")
        _, body, _ = req("/users/me", headers={"Cookie": COOKIE, "x-api-key": ""})
        u = json.loads(body)
        assert "id" in u and "email" in u
        if EXPECTED_EMAIL:
            assert u["email"] == EXPECTED_EMAIL

    @test("Bulk Upload Check (POST /assets/bulk-upload-check)")
    def test_bulk_upload_check():
        require_api_key()
        data = {"assets": [{"id": "dummy.jpg", "checksum": "aabbccddeeff00112233445566778899aabbccdd"}]}
        _, body, _ = req("/assets/bulk-upload-check", method="POST", data=data)
        res = json.loads(body)
        assert len(res["results"]) == 1
        assert res["results"][0]["action"] == "accept"

    @test("Asset Upload - JPEG Image")
    def test_upload_jpeg():
        global last_jpeg_bytes
        require_api_key()
        from PIL import Image

        buf = BytesIO()
        color = (random.randint(0, 255), random.randint(0, 255), random.randint(0, 255))
        img = Image.new("RGB", (200, 200), color=color)
        img.save(buf, format="JPEG")
        jpeg_bytes = buf.getvalue()
        last_jpeg_bytes = jpeg_bytes

        fname = f"e2e-test-{int(time.time() * 1000)}.jpg"
        _, body, _ = upload_file(fname, jpeg_bytes, expect_status=201)
        res = json.loads(body)
        assert res["status"] == "created"
        assert "id" in res
        uploaded_asset_ids.append(res["id"])

    @test("Asset Duplicate Rejection (POST /assets duplicate)")
    def test_upload_duplicate():
        require_api_key()
        if not uploaded_asset_ids or not last_jpeg_bytes:
            raise SkipTest("No uploaded JPEG asset available")
        _, body, _ = upload_file("duplicate-test.jpg", last_jpeg_bytes, expect_status=200)
        res = json.loads(body)
        assert res["status"] == "duplicate"
        assert res["id"] == uploaded_asset_ids[0]

    @test("Asset Upload - HEIC Image (Testing Native Decoder Fallback)")
    def test_upload_heic():
        require_api_key()
        if not SAMPLE_HEIC or not os.path.isfile(SAMPLE_HEIC):
            raise SkipTest("IMMICH_TEST_HEIC not set or file does not exist")
        with open(SAMPLE_HEIC, "rb") as f:
            heic_bytes = f.read()
        fname = f"e2e-heic-{int(time.time())}.heic"
        _, body, _ = upload_file(fname, heic_bytes)
        res = json.loads(body)
        assert res["status"] in ("created", "duplicate")
        if res.get("id") and res["status"] == "created":
            uploaded_asset_ids.append(res["id"])

    @test("Asset Metadata Retrieval (GET /assets/:id)")
    def test_asset_metadata():
        require_api_key()
        if not uploaded_asset_ids:
            raise SkipTest("No uploaded asset available")
        asset_id = uploaded_asset_ids[0]
        _, body, _ = req(f"/assets/{asset_id}")
        a = json.loads(body)
        assert a["id"] == asset_id
        assert a["type"] == "IMAGE"

    @test("Asset Download Original (GET /assets/:id/original)")
    def test_asset_download_original():
        require_api_key()
        if not uploaded_asset_ids:
            raise SkipTest("No uploaded asset available")
        asset_id = uploaded_asset_ids[0]
        _, body, _ = req(f"/assets/{asset_id}/original")
        assert len(body) > 100

    @test("Video Playback Partial Content (HTTP 206 Range Request)")
    def test_video_playback_range():
        require_api_key()
        _, body, _ = req("/search/metadata", method="POST", data={"filter": {"type": {"eq": "VIDEO"}}, "size": 1})
        res = json.loads(body)
        assets = res.get("assets", {}).get("items", [])
        if not assets:
            raise SkipTest("No video assets in library")
        vid_id = assets[0]["id"]
        _, body, headers = req(
            f"/assets/{vid_id}/video/playback",
            headers={"Range": "bytes=0-1024"},
            expect_status=206,
        )
        assert len(body) == 1025
        assert "bytes 0-1024" in headers.get("Content-Range", "")

    @test("Timeline Buckets (GET /timeline/buckets)")
    def test_timeline_buckets():
        require_api_key()
        _, body, _ = req("/timeline/buckets")
        buckets = json.loads(body)
        assert isinstance(buckets, list)

    @test("CLIP Semantic Search (POST /search/smart)")
    def test_smart_search():
        require_api_key()
        _, body, _ = req("/search/smart", method="POST", data={"query": "nature"})
        res = json.loads(body)
        assert "assets" in res

    @test("People Search (GET /search/person?name=)")
    def test_search_person():
        require_api_key()
        _, body, _ = req("/search/person?name=")
        persons = json.loads(body)
        assert isinstance(persons, list)

    @test("Album Lifecycle (Create, Add Asset, Delete)")
    def test_album_lifecycle():
        require_api_key()
        if not uploaded_asset_ids:
            raise SkipTest("No uploaded asset available")
        _, body, _ = req(
            "/albums",
            method="POST",
            data={"albumName": f"E2E Album {int(time.time())}"},
            expect_status=201,
        )
        album_id = json.loads(body)["id"]
        try:
            req(f"/albums/{album_id}/assets", method="PUT", data={"ids": [uploaded_asset_ids[0]]})
        finally:
            req(f"/albums/{album_id}", method="DELETE", expect_status=204)

    @test("Web Root Route (GET /)")
    def test_web_root():
        global root_html
        _, body, _ = req(WEB_URL + "/", expect_status=200)
        assert b"<!DOCTYPE html>" in body or b"<html" in body
        root_html = body.decode("utf-8", errors="ignore")

    @test("Web Archive Route (GET /archive)")
    def test_web_archive():
        _, body, _ = req(WEB_URL + "/archive", expect_status=200)
        assert b"<!DOCTYPE html>" in body or b"<html" in body

    @test("Web Favorites Route (GET /favorites)")
    def test_web_favorites():
        _, body, _ = req(WEB_URL + "/favorites", expect_status=200)
        assert b"<!DOCTYPE html>" in body or b"<html" in body

    @test("Web Locked Folder Route (GET /locked)")
    def test_web_locked():
        _, body, _ = req(WEB_URL + "/locked", expect_status=200)
        assert b"<!DOCTYPE html>" in body or b"<html" in body

    @test("Web Immutable JS Chunks Discovered from Root HTML")
    def test_discovered_immutable_chunks():
        matches = sorted(set(re.findall(r"/_app/immutable/[^\s\"'<>]+\.js", root_html)))
        if not matches:
            raise SkipTest("No /_app/immutable/*.js references found in root HTML")
        for chunk_path in matches[:4]:
            _, _, headers = req(WEB_URL + chunk_path, expect_status=200)
            assert "javascript" in headers.get("Content-Type", "").lower(), f"Unexpected MIME for {chunk_path}"

    @test("Missing Immutable Asset Proper JSON 404 (GET /_app/immutable/chunks/missing-a1b2c3d4.js -> HTTP 404)")
    def test_missing_asset_404():
        _, body, _ = req(WEB_URL + "/_app/immutable/chunks/missing-a1b2c3d4.js", expect_status=404)
        parsed = json.loads(body)
        assert parsed.get("statusCode") == 404
        assert parsed.get("error") == "Not Found"
finally:
    if uploaded_asset_ids and API_KEY:
        try:
            req("/assets", method="DELETE", data={"ids": uploaded_asset_ids, "force": True}, expect_status=(200, 204))
            print(f"\n[*] Cleaned up {len(uploaded_asset_ids)} test asset(s).")
        except Exception as cleanup_err:
            print(f"\n[!] Failed to clean up test assets {uploaded_asset_ids}: {cleanup_err}")

print("\n=======================================================")
print(f"   TOTAL TESTS: {passed_tests + skipped_tests + failed_tests}")
print(f"   PASSED:      \033[92m{passed_tests}\033[0m")
print(f"   SKIPPED:     \033[93m{skipped_tests}\033[0m")
print(f"   FAILED:      \033[91m{failed_tests}\033[0m")
print("=======================================================\n")

if failed_tests > 0:
    sys.exit(1)
sys.exit(0)
