"""Can the machine running this reach a VCL machine? Reserves one, waits for it, tries its SSH port, ends the reservation.

Needs VCL_TOKEN. Prints no addresses, because this repo's job logs are public.
`python vcl_reach.py cleanup` ends a reservation that an interrupted run left behind.
"""

import os
import socket
import sys
import time
import xmlrpc.client
from pathlib import Path

ENDPOINT = os.environ.get("VCL_ENDPOINT", "https://vcl.ncsu.edu/scheduling/index.php?mode=xmlrpccall")
IMAGE = "Ubuntu 22.04 - 16 cores 128 GB RAM"
MINUTES = 60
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
                say(False, f"Couldn't end the reservation ({e}). End it at vcl.ncsu.edu; it stops by itself within the hour.")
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
    return host, int(port or 22)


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


def check():
    address = call("getIP")["ip"]
    say(True, "Signed in to VCL")
    images = call("getImages")
    image = next((i for i in images if i["name"] == IMAGE), None)
    print("      Ubuntu images: " + "; ".join(sorted(i["name"] for i in images if "ubuntu" in i["name"].lower())))
    if not image:
        raise Problem(f"This account can't reserve “{IMAGE}”")

    request = int(call("addRequest", int(image["id"]), "now", MINUTES, "", 0)["requestid"])
    STATE.write_text(str(request))
    try:
        say(True, f"Reserved a machine for {MINUTES} minutes")
        began, last = time.monotonic(), None
        while (status := call("getRequestStatus", request).get("status")) != "ready":
            if status != last:
                print(f"      {status}", flush=True)
                last = status
            if status in ("failed", "timedout"):
                raise Problem(f"The reservation {status}")
            if time.monotonic() - began > READY_WITHIN:
                raise Problem("The machine wasn't ready in time")
            time.sleep(POLL)
        say(True, f"The machine was ready after {(time.monotonic() - began) / 60:.0f} minutes")

        now = call("getIP")["ip"]
        say(now == address, "This machine kept the same address" if now == address else "This machine's address changed while it waited")
        host, port = ssh_address(call("getRequestConnectData", request, now))
        why = reach(host, port)
        say(not why, f"Reached its SSH port ({port})" if not why else f"Couldn't reach its SSH port ({port}): {why}")
        return not why
    finally:
        end(request)


if __name__ == "__main__":
    if not os.environ.get("VCL_TOKEN", "").strip():
        say(False, "VCL_TOKEN isn't set. Add it to the repo's “vcl” environment, then run this again.")
        sys.exit(1)
    if sys.argv[1:] == ["cleanup"]:
        sys.exit(0 if not STATE.exists() or end(int(STATE.read_text())) else 1)
    try:
        sys.exit(0 if check() else 1)
    except Problem as e:
        say(False, str(e))
        sys.exit(1)
