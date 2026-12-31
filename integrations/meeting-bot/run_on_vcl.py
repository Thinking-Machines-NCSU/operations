"""Runs the meeting bot on a VCL machine: reserves one, copies the bot there, runs it, and ends the reservation.

Needs VCL_TOKEN, VCL_SSH_KEY and DISCORD_BOT_TOKEN, and MEETING_BOT_SECRET for a transcript. Prints no addresses or names, because this repo's job logs are public.
`python run_on_vcl.py cleanup` ends a reservation that an interrupted run left behind.
"""

import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import xmlrpc.client
from pathlib import Path

ENDPOINT = os.environ.get("VCL_ENDPOINT", "https://vcl.ncsu.edu/scheduling/index.php?mode=xmlrpccall")
IMAGE = "Ubuntu 24.04 LTS"
# How long it may record. The machine is kept a little longer, for waiting and cleaning up.
MEETING = int(os.environ.get("MAX_MINUTES") or 120)
MINUTES = MEETING + 30
HERE = Path(__file__).parent
READY_WITHIN = 30 * 60
REACH_WITHIN = 5 * 60
POLL = float(os.environ.get("VCL_POLL_SECONDS", "20"))
STATE = Path(__file__).with_name(".vcl_request")


class Problem(Exception):
    pass


class Transport(xmlrpc.client.SafeTransport if ENDPOINT.startswith("https:") else xmlrpc.client.Transport):
    def make_connection(self, host):
        connection = super().make_connection(host)
        connection.timeout = 60
        return connection


def call(method, *args):
    headers = [("X-Authorization", f"Bearer {os.environ['VCL_TOKEN'].strip()}"), ("X-APIVERSION", "2")]
    try:
        with xmlrpc.client.ServerProxy(ENDPOINT, transport=Transport(headers=headers), allow_none=True) as vcl:
            result = getattr(vcl, f"XMLRPC{method}")(*args)
    except xmlrpc.client.Fault as e:
        raise Problem(f"VCL refused {method}: {e.faultString}") from None
    except xmlrpc.client.ProtocolError as e:
        raise Problem(f"VCL answered {method} with HTTP {e.errcode}") from None
    except (OSError, xmlrpc.client.Error, ValueError) as e:
        raise Problem(f"Couldn't call VCL ({method}): {type(e).__name__}") from None
    if isinstance(result, dict) and result.get("status") == "error":
        raise Problem(f"VCL refused {method}: {result.get('errormsg', 'no reason given')}")
    return result


def say(ok, text):
    print(f"{'PASS' if ok else 'FAIL'}  {text}", flush=True)


def end(request):
    """Tries a few times: a reservation left running holds a machine someone else could use."""
    for attempt in range(3):
        try:
            call("endRequest", request)
            break
        except Problem as e:
            try:
                left = {int(r["requestid"]) for r in call("getRequestIds").get("requests", [])}
                if request not in left:
                    break
            except Problem:
                pass
            if attempt == 2:
                say(False, f"Couldn't end the reservation ({e}). End it at vcl.ncsu.edu; it stops by itself later.")
                return False
            time.sleep(min(POLL, 10))
    STATE.unlink(missing_ok=True)
    say(True, "Ended the reservation")
    return True


def ssh_address(data):
    host = data.get("serverIP") or data.get("serverip")
    if not host:
        raise Problem("VCL gave no address for the machine")
    port = data.get("connectport")
    if not port:
        # VCL sends lists as either a list or a dict keyed by id.
        items = lambda x: list(x.values()) if isinstance(x, dict) else x if isinstance(x, list) else []
        ports = [p for m in items(data.get("connectMethods")) if isinstance(m, dict) for p in items(m.get("connectports"))]
        first = ports[0] if ports else None
        port = first.get("port") if isinstance(first, dict) else first
    return host, int(port or 22), data.get("user") or ""


def reach(host, port):
    """Waits for an SSH greeting. An open port alone could be something in between answering."""
    until, last = time.monotonic() + REACH_WITHIN, "no answer"
    while True:
        try:
            with socket.create_connection((host, port), timeout=10) as s:
                if s.recv(64).startswith(b"SSH-"):
                    return None
                last = "it connected, but SSH didn't answer"
        except TimeoutError:
            last = "no answer, which usually means a firewall"
        except ConnectionRefusedError:
            last = "connection refused"
        except OSError as e:
            last = type(e).__name__
        if time.monotonic() >= until:
            return last
        time.sleep(min(POLL, 10))


class Machine:
    """SSH to the reserved machine. Its key is accepted the first time: VCL doesn't tell us what it should be."""

    def __init__(self, host, port, user, folder):
        key = folder / "key"
        key.touch(mode=0o600)
        key.write_text(os.environ["VCL_SSH_KEY"].replace("\r\n", "\n").strip() + "\n")
        self.target = f"{user}@{host}"
        self.options = [
            "-i", str(key), "-o", f"Port={port}", "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new",
            "-o", f"UserKnownHostsFile={folder / 'hosts'}", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=15", "-o", "LogLevel=ERROR",
        ]

    def run(self, command, stdin=b"", timeout=120):
        """Returns (exit code, output, error). 255 means SSH itself failed."""
        try:
            done = subprocess.run(["ssh", *self.options, self.target, command], input=stdin, capture_output=True, timeout=timeout)
        except subprocess.TimeoutExpired:
            return 255, b"", "timed out"
        return done.returncode, done.stdout, done.stderr.decode(errors="replace").strip()


def sign_in(machine):
    # The account can appear a little after the port opens.
    for attempt in range(6):
        code, _, why = machine.run("true")
        if code == 0:
            return say(True, "Logged in to the machine")
        time.sleep(min(POLL, 10))
    reason = "it didn't accept the key" if "Permission denied" in why else "the key isn't a valid private key" if "invalid format" in why or "error in libcrypto" in why else "SSH failed"
    raise Problem(f"Couldn't log in to the machine: {reason}")


def install(machine):
    """Copies the bot with its own Node, so nothing has to be installed there."""
    node = shutil.which("node")
    with tempfile.TemporaryDirectory() as t:
        packed = Path(t) / "bot.tgz"
        subprocess.run(["tar", "-czf", packed, "--dereference", "-C", HERE, "record.mjs", "turns.mjs", "app.mjs", "package.json", "node_modules", "-C", Path(node).parent, "node"], check=True)
        code, _, _ = machine.run("rm -rf ~/meeting-bot && mkdir -m 700 ~/meeting-bot && tar -xzf - -C ~/meeting-bot", packed.read_bytes(), timeout=300)
    if code:
        raise Problem("Couldn't copy the bot to the machine")
    say(True, "Installed the bot")


def run_bot(machine, check_only):
    """Starts it on its own, so a dropped connection doesn't end the recording, then follows its log."""
    settings = f"MAX_MINUTES={MEETING} CHECK_ONLY={int(check_only)}"
    # The secrets go in on stdin and are never written to the machine's disk or its list of commands.
    start = f"cd ~/meeting-bot && IFS= read -r DISCORD_BOT_TOKEN && IFS= read -r MEETING_BOT_SECRET && export DISCORD_BOT_TOKEN MEETING_BOT_SECRET && {{ {settings} setsid nohup sh -c './node record.mjs; echo $? > code' > log 2>&1 < /dev/null & sleep 1; }}"
    code, _, _ = machine.run(start, "".join(os.environ.get(k, "").strip() + "\n" for k in ("DISCORD_BOT_TOKEN", "MEETING_BOT_SECRET")).encode())
    if code:
        raise Problem("Couldn't start the bot")
    seen, until, failures = 0, time.monotonic() + (MEETING + 20) * 60, 0
    while time.monotonic() < until:
        time.sleep(min(POLL, 5))
        code, out, _ = machine.run(f"cd ~/meeting-bot && c=$(cat code 2>/dev/null); tail -c +{seen + 1} log; printf '\\0%s' \"$c\"", timeout=60)
        if code:
            failures += 1
            if failures > 30:
                raise Problem("Lost the machine while the bot was running")
            continue
        failures = 0
        text, _, ended = out.rpartition(b"\0")
        seen += len(text)
        sys.stdout.write(text.decode(errors="replace"))
        sys.stdout.flush()
        if ended:
            return ended == b"0"
    raise Problem("The bot didn't finish in time")


def main(check_only):
    images = call("getImages")
    image = next((i for i in images if i["name"] == IMAGE), None)
    if not image:
        raise Problem(f"This account can't reserve “{IMAGE}”")
    request = int(call("addRequest", int(image["id"]), "now", MINUTES, "", 0)["requestid"])
    STATE.write_text(str(request))
    try:
        say(True, f"Reserved a VCL machine for {MINUTES} minutes")
        began = time.monotonic()
        while (status := call("getRequestStatus", request).get("status")) != "ready":
            if status in ("failed", "timedout"):
                raise Problem(f"The reservation {status}")
            if time.monotonic() - began > READY_WITHIN:
                raise Problem("The machine wasn't ready in time")
            time.sleep(POLL)
        say(True, f"It was ready after {(time.monotonic() - began) / 60:.0f} minutes")
        # VCL opens the machine only to the address given here.
        host, port, user = ssh_address(call("getRequestConnectData", request, call("getIP")["ip"]))
        if why := reach(host, port):
            raise Problem(f"Couldn't reach the machine: {why}")
        with tempfile.TemporaryDirectory() as folder:
            machine = Machine(host, port, user, Path(folder))
            sign_in(machine)
            install(machine)
            return run_bot(machine, check_only)
    finally:
        end(request)


if __name__ == "__main__":
    if sys.argv[1:] == ["cleanup"]:
        sys.exit(0 if not STATE.exists() or end(int(STATE.read_text())) else 1)
    unset = [k for k in ("VCL_TOKEN", "VCL_SSH_KEY", "DISCORD_BOT_TOKEN") if not os.environ.get(k, "").strip()]
    if unset:
        say(False, f"Not set in the repo's “vcl” environment: {', '.join(unset)}")
        sys.exit(1)
    try:
        sys.exit(0 if main(os.environ.get("CHECK_ONLY") == "1") else 1)
    except Problem as e:
        say(False, str(e))
        sys.exit(1)
