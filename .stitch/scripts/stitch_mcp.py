"""Call the configured Stitch MCP without putting credentials in arguments."""

import argparse
import base64
import json
import os
from pathlib import Path
import sys
import tomllib
import urllib.error
import urllib.parse
import urllib.request


ALLOWED = {
    "list_projects", "create_project", "get_project", "list_screens", "get_screen",
    "download_file", "generate_screen_from_text", "edit_screens",
    "list_design_systems", "upload_design_md", "create_design_system",
    "create_design_system_from_design_md", "apply_design_system",
}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("tool")
    parser.add_argument("--args-json", default="{}")
    parser.add_argument("--args-file", type=Path)
    parser.add_argument("--design-md", type=Path)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if args.tool not in ALLOWED | {"tools/list"}:
        parser.error("Tool is not allowed by this demo helper")

    config = tomllib.loads((Path.home() / ".codex/config.toml").read_text())
    server = config["mcp_servers"]["stitch"]
    if urllib.parse.urlsplit(server["url"]).hostname != "stitch.googleapis.com":
        parser.error("Expected the verified Stitch host")
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        **server.get("http_headers", {}),
    }
    for name, variable in server.get("env_http_headers", {}).items():
        headers[name] = os.environ[variable]
    arguments = json.loads(
        args.args_file.read_text() if args.args_file else args.args_json
    )
    if args.design_md:
        if args.tool != "upload_design_md":
            parser.error("--design-md is only supported for upload_design_md")
        arguments["designMdBase64"] = base64.b64encode(args.design_md.read_bytes()).decode()
    payload = {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}
    if args.tool != "tools/list":
        payload.update(
            method="tools/call",
            params={"name": args.tool, "arguments": arguments},
        )
    request = urllib.request.Request(
        server["url"],
        data=json.dumps(payload).encode(),
        headers=headers,
        method="POST",
    )
    secrets = [value for key, value in headers.items() if "key" in key.lower()]

    def redact(text):
        for secret in secrets:
            text = text.replace(secret, "[REDACTED]")
        return text

    try:
        with urllib.request.urlopen(request, timeout=360) as response:
            raw = response.read().decode()
        try:
            result = json.loads(raw)
        except json.JSONDecodeError:
            events = [
                json.loads(line.removeprefix("data:").strip())
                for line in raw.splitlines()
                if line.startswith("data:")
            ]
            result = next(event for event in events if event.get("id") == 1)
        if "error" in result or result.get("result", {}).get("isError"):
            print(redact(json.dumps(result, ensure_ascii=False)), file=sys.stderr)
            return 1
        data = result.get("result", result)
        if args.output:
            args.output.parent.mkdir(parents=True, exist_ok=True)
            args.output.write_text(redact(json.dumps(data, ensure_ascii=False, indent=2)))
            print(f"Saved {args.tool} response: {args.output}")
        else:
            print(redact(json.dumps(data, ensure_ascii=False, indent=2)))
        return 0
    except urllib.error.HTTPError as error:
        print(f"HTTP {error.code}: {redact(error.read().decode())}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
