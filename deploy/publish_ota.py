#!/usr/bin/env python3
"""Self-hosted publisher for EasySpeak Capacitor OTA zips & Android/iOS native metadata.

Usage examples:
  # Build mobile Web bundle, zip, upload to aliyun ~/apps/easyspeak/downloads/ota/, and register OTA v0.26.1
  EASYSPEAK_ADMIN_KEY=... python3 deploy/publish_ota.py ota --version 0.26.1 --min-native-build 4 --notes "文案与体验优化"

  # Upload signed Android APK and publish native update metadata
  EASYSPEAK_ADMIN_KEY=... python3 deploy/publish_ota.py android --apk android/app/build/outputs/apk/release/app-release.apk --version 0.26.0 --build 4

  # Publish TestFlight / App Store iOS native release metadata
  EASYSPEAK_ADMIN_KEY=... python3 deploy/publish_ota.py ios --version 0.26.0 --build 4 --url https://testflight.apple.com/join/...

  # Inspect current published app-release JSON
  EASYSPEAK_ADMIN_KEY=... python3 deploy/publish_ota.py status
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
import zipfile

REPO_ROOT = Path(__file__).resolve().parents[1]
WEB_DIST = REPO_ROOT / "web" / "dist"
CHANGELOG_PATH = REPO_ROOT / "web" / "src" / "lib" / "changelog.ts"
MAX_OTA_NOTES_CHARS = 2000
DEFAULT_BASE_URL = "https://easyspeak.amazingzz.xyz"
DEFAULT_REMOTE_DOWNLOADS = "~/apps/easyspeak/downloads"


def _unescape_ts_string(raw: str) -> str:
    return (
        raw.replace("\\n", "\n")
        .replace("\\r", "\r")
        .replace("\\t", "\t")
        .replace("\\'", "'")
        .replace('\\"', '"')
        .replace("\\\\", "\\")
    )


def format_changelog_summary_for_ota(summary: str) -> str:
    """Format a changelog summary cleanly for the editable Admin OTA notes box."""
    cleaned = summary.strip()
    if not cleaned:
        return ""
    if re.search(r"(?:^|[：:；;。\s])1\.\s", cleaned):
        cleaned = re.sub(r"[：:]\s*(?=1\.\s)", "：\n", cleaned, count=1)
        cleaned = re.sub(r"[；;]\s*(?=\d+\.\s)", "\n", cleaned)
        cleaned = re.sub(r"(?<=[^\n])\s+(?=\d+\.\s)", "\n", cleaned)
    return cleaned[:MAX_OTA_NOTES_CHARS].strip()


def load_changelog_summary(version: str, changelog_path: Path = CHANGELOG_PATH) -> str:
    """Extract and format the matching version summary from web/src/lib/changelog.ts."""
    if not changelog_path.is_file():
        return ""
    text = changelog_path.read_text(encoding="utf-8")
    pattern = re.compile(
        r"\{\s*version:\s*(['\"])"
        + re.escape(version)
        + r"\1.*?\bsummary:\s*(['\"])((?:\\.|(?!\2).)*)\2",
        re.DOTALL,
    )
    match = pattern.search(text)
    if not match:
        return ""
    return format_changelog_summary_for_ota(_unescape_ts_string(match.group(3)))


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fp:
        for chunk in iter(lambda: fp.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def verify_https_sha256(url: str, expected_sha256: str) -> None:
    req = urllib.request.Request(url, method="GET")
    h = hashlib.sha256()
    with urllib.request.urlopen(req, timeout=30) as resp:
        if resp.status != 200:
            raise RuntimeError(f"Public URL returned HTTP {resp.status}: {url}")
        while True:
            chunk = resp.read(65536)
            if not chunk:
                break
            h.update(chunk)
    actual = h.hexdigest()
    if actual != expected_sha256:
        raise RuntimeError(f"Public SHA-256 mismatch for {url}: got {actual}, expected {expected_sha256}")


def admin_request(method: str, base_url: str, admin_key: str, payload: dict | None = None) -> dict:
    if not admin_key:
        raise RuntimeError("Missing admin API key: pass --admin-key or set EASYSPEAK_ADMIN_KEY")
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    headers = {"X-API-Key": admin_key}
    if body is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(
        f"{base_url.rstrip('/')}/api/v1/admin/app-release",
        data=body,
        headers=headers,
        method=method,
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Admin API {method} failed ({exc.code}): {detail}") from exc


def build_ota_zip(version: str, skip_build: bool) -> tuple[Path, str]:
    if not skip_build:
        subprocess.run(["npm", "run", "build:mobile"], cwd=REPO_ROOT, check=True)
    if not (WEB_DIST / "index.html").is_file():
        raise RuntimeError(f"Missing {WEB_DIST / 'index.html'}; run npm run build:mobile first")

    zip_path = Path(f"/tmp/easyspeak-ota-{version}.zip")
    if zip_path.exists():
        zip_path.unlink()

    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for file_path in sorted(WEB_DIST.rglob("*")):
            if file_path.is_file():
                rel = file_path.relative_to(WEB_DIST).as_posix()
                zf.write(file_path, arcname=rel)

    return zip_path, sha256_file(zip_path)


def upload_to_server(local_file: Path, remote_dir: str, remote_name: str, host: str, latest_symlink: str | None = None) -> None:
    remote_path = f"{remote_dir.rstrip('/')}/{remote_name}"
    subprocess.run(["ssh", host, f"mkdir -p {remote_dir}"], check=True)
    subprocess.run(["scp", str(local_file), f"{host}:{remote_path}"], check=True)
    chmod_cmd = f"chmod 644 {remote_path}"
    if latest_symlink:
        chmod_cmd += f" && ln -sfn {remote_name} {remote_dir.rstrip('/')}/{latest_symlink}"
    subprocess.run(["ssh", host, chmod_cmd], check=True)


def add_common_args(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL)
    parser.add_argument("--admin-key", default=os.environ.get("EASYSPEAK_ADMIN_KEY", ""))
    parser.add_argument("--host", default="aliyun")


def cmd_status(args: argparse.Namespace) -> None:
    data = admin_request("GET", args.base_url, args.admin_key)
    print(json.dumps(data, ensure_ascii=False, indent=2))


def cmd_ota(args: argparse.Namespace) -> None:
    zip_path, checksum = build_ota_zip(args.version, args.skip_build)
    filename = zip_path.name
    size_bytes = zip_path.stat().st_size
    ota_url = f"{args.base_url.rstrip('/')}/downloads/ota/{filename}"

    upload_to_server(zip_path, f"{DEFAULT_REMOTE_DOWNLOADS}/ota", filename, args.host)
    verify_https_sha256(ota_url, checksum)

    current = admin_request("GET", args.base_url, args.admin_key)

    if args.publish_now:
        existing_ota = current.get("ota") or {}
        notes = (
            args.notes
            if args.notes is not None
            else (existing_ota.get("notes") or "" if existing_ota.get("version") == args.version else "")
        ).strip()
        if not notes:
            raise RuntimeError("直接正式发布需提供 --notes 用户更新说明，或省略 --publish-now 先上传草稿到后台发布")
        if existing_ota and existing_ota.get("version") and existing_ota.get("version") != args.version:
            current["previous_ota"] = existing_ota
        if (current.get("pending_ota") or {}).get("version") == args.version:
            current["pending_ota"] = None
        current["ota"] = {
            "version": args.version,
            "url": ota_url,
            "sha256": checksum,
            "size_bytes": size_bytes,
            "min_native_version": args.min_native_version,
            "min_native_build": args.min_native_build,
            "notes": notes,
            "mandatory": bool(args.mandatory),
            "published_at": None,
        }
        updated = admin_request("PUT", args.base_url, args.admin_key, current)
        print(json.dumps({
            "published": "ota",
            "url": ota_url,
            "sha256": checksum,
            "size_bytes": size_bytes,
            "release": updated,
        }, ensure_ascii=False, indent=2))
        return

    existing_pending = current.get("pending_ota") or {}
    if args.notes is not None:
        draft_notes = args.notes.strip()
        notes_source = "cli" if draft_notes else "empty"
    elif existing_pending.get("version") == args.version and (existing_pending.get("notes") or "").strip():
        draft_notes = (existing_pending.get("notes") or "").strip()
        notes_source = "existing_pending"
    else:
        draft_notes = load_changelog_summary(args.version)
        notes_source = "changelog_auto" if draft_notes else "empty"
    current["pending_ota"] = {
        "version": args.version,
        "url": ota_url,
        "sha256": checksum,
        "size_bytes": size_bytes,
        "min_native_version": args.min_native_version,
        "min_native_build": args.min_native_build,
        "notes": draft_notes,
        "mandatory": bool(args.mandatory),
        "published_at": None,
    }
    updated = admin_request("PUT", args.base_url, args.admin_key, current)
    print(json.dumps({
        "staged": "pending_ota",
        "notes_source": notes_source,
        "url": ota_url,
        "sha256": checksum,
        "size_bytes": size_bytes,
        "next_step": "请登录管理后台「热更新发布」确认或修改更新说明、预览弹窗并点击「正式发布热更新」",
        "release": updated,
    }, ensure_ascii=False, indent=2))


def cmd_android(args: argparse.Namespace) -> None:
    apk_src = Path(args.apk).expanduser().resolve()
    if not apk_src.is_file():
        raise RuntimeError(f"APK file not found: {apk_src}")
    checksum = sha256_file(apk_src)
    remote_name = f"EasySpeak-v{args.version}-release.apk"
    staged = Path(f"/tmp/{remote_name}")
    if apk_src != staged:
        shutil.copy2(apk_src, staged)

    apk_url = f"{args.base_url.rstrip('/')}/downloads/{remote_name}"
    upload_to_server(staged, DEFAULT_REMOTE_DOWNLOADS, remote_name, args.host, latest_symlink="easyspeak-latest.apk")
    verify_https_sha256(apk_url, checksum)

    current = admin_request("GET", args.base_url, args.admin_key)
    existing_android = current.get("android") or {}
    notes = args.notes
    if notes is None:
        notes = existing_android.get("notes") or "" if existing_android.get("latest_version") == args.version else ""
    current["android"] = {
        "latest_version": args.version,
        "latest_build": args.build,
        "min_version": args.min_version,
        "min_build": args.min_build,
        "url": apk_url,
        "sha256": checksum,
        "notes": notes,
        "force_update": bool(args.force),
    }
    updated = admin_request("PUT", args.base_url, args.admin_key, current)
    print(json.dumps({
        "published": "android",
        "url": apk_url,
        "sha256": checksum,
        "size_bytes": staged.stat().st_size,
        "release": updated,
    }, ensure_ascii=False, indent=2))


def cmd_ios(args: argparse.Namespace) -> None:
    current = admin_request("GET", args.base_url, args.admin_key)
    existing_ios = current.get("ios") or {}
    notes = args.notes
    if notes is None:
        notes = existing_ios.get("notes") or "" if existing_ios.get("latest_version") == args.version else ""
    current["ios"] = {
        "latest_version": args.version,
        "latest_build": args.build,
        "min_version": args.min_version,
        "min_build": args.min_build,
        "url": args.url,
        "sha256": None,
        "notes": notes,
        "force_update": bool(args.force),
    }
    updated = admin_request("PUT", args.base_url, args.admin_key, current)
    print(json.dumps({"published": "ios", "release": updated}, ensure_ascii=False, indent=2))


def main() -> int:
    parser = argparse.ArgumentParser(description="Publish EasySpeak self-hosted OTA & native updates.")
    sub = parser.add_subparsers(dest="command", required=True)

    p_status = sub.add_parser("status", help="Show current published mobile release metadata")
    add_common_args(p_status)

    p_ota = sub.add_parser("ota", help="Build mobile web bundle zip, upload to server, and publish OTA")
    p_ota.add_argument("--version", required=True, help="Semver bundle version, e.g. 0.26.1")
    p_ota.add_argument("--min-native-version", default="0.26.0")
    p_ota.add_argument("--min-native-build", type=int, default=4)
    p_ota.add_argument("--notes", default=None)
    p_ota.add_argument("--mandatory", action="store_true")
    p_ota.add_argument("--publish-now", action="store_true", help="Publish live immediately (requires non-empty --notes); default stages into pending_ota")
    p_ota.add_argument("--skip-build", action="store_true", help="Package existing web/dist without rebuilding")
    add_common_args(p_ota)

    p_and = sub.add_parser("android", help="Upload signed APK and publish Android release metadata")
    p_and.add_argument("--apk", required=True, help="Path to signed release APK")
    p_and.add_argument("--version", required=True, help="Android versionName, e.g. 0.26.0")
    p_and.add_argument("--build", type=int, required=True, help="Android versionCode, e.g. 4")
    p_and.add_argument("--min-version", default="0.26.0")
    p_and.add_argument("--min-build", type=int, default=1)
    p_and.add_argument("--notes", default=None)
    p_and.add_argument("--force", action="store_true")
    add_common_args(p_and)

    p_ios = sub.add_parser("ios", help="Publish TestFlight / App Store iOS native release metadata")
    p_ios.add_argument("--version", required=True, help="iOS MARKETING_VERSION, e.g. 0.26.0")
    p_ios.add_argument("--build", type=int, required=True, help="iOS CURRENT_PROJECT_VERSION, e.g. 4")
    p_ios.add_argument("--url", required=True, help="HTTPS TestFlight or App Store URL")
    p_ios.add_argument("--min-version", default="0.26.0")
    p_ios.add_argument("--min-build", type=int, default=1)
    p_ios.add_argument("--notes", default=None)
    p_ios.add_argument("--force", action="store_true")
    add_common_args(p_ios)

    args = parser.parse_args()
    if args.command == "status":
        cmd_status(args)
    elif args.command == "ota":
        cmd_ota(args)
    elif args.command == "android":
        cmd_android(args)
    elif args.command == "ios":
        cmd_ios(args)
    return 0


if __name__ == "__main__":
    sys.exit(main())
