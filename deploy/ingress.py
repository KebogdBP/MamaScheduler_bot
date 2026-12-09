"""Publish the current development HTTPS URL for the Telegram menu."""

import os
import re
import subprocess
import sys
from pathlib import Path

target = Path("/run/mamaplanner-ingress/url")
found_url = re.compile(r"https://[a-z0-9-]+\.trycloudflare\.com\b")
with subprocess.Popen(
    [
        "/srv/mamaplanner/bin/cloudflared",
        "tunnel",
        "--no-autoupdate",
        "--protocol",
        "http2",
        "--url",
        "http://127.0.0.1:8765",
    ],
    stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT,
    text=True,
) as child:
    for line in child.stdout:
        match = found_url.search(line)
        if match:
            tmp = target.with_suffix(".new")
            tmp.write_text(match[0] + "\n")
            os.replace(tmp, target)
        print(line.rstrip(), flush=True)
    sys.exit(child.wait() or 1)
