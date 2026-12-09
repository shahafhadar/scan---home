#!/usr/bin/env python3
"""Records a board's serial output to a file, for as long as you ask.

    firmware/.venv-pio/bin/python firmware/tools/serial-log.py PORT SECONDS OUTFILE [--raw] [--baud N]

Every line is prefixed with this computer's clock (ISO time), so a log can be
lined up with what the server saw (devices.last_seen_at) -- the board's own
timestamps count from its boot. --raw writes the bytes exactly as received.

The board resets, the cable is pulled, the port disappears: the recording
waits for the port to come back and carries on. That is the point -- the
lines that matter are usually the last ones before something went wrong.

Needs pyserial, which PlatformIO's venv (firmware/.venv-pio) already has.
"""
import argparse
import datetime
import sys
import time

import serial


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("port")
    parser.add_argument("seconds", type=float)
    parser.add_argument("outfile")
    parser.add_argument("--baud", type=int, default=115200)
    parser.add_argument("--raw", action="store_true", help="no host timestamps")
    args = parser.parse_args()

    deadline = time.monotonic() + args.seconds
    pending = b""
    absent = False  # say so once per absence, not once a second
    with open(args.outfile, "ab", buffering=0) as out:
        while time.monotonic() < deadline:
            try:
                with serial.Serial(args.port, args.baud, timeout=1) as port:
                    absent = False
                    note(out, f"--- connected to {args.port} ---")
                    while time.monotonic() < deadline:
                        chunk = port.read(4096)
                        if not chunk:
                            continue
                        if args.raw:
                            out.write(chunk)
                            continue
                        pending += chunk
                        *lines, pending = pending.split(b"\n")
                        for line in lines:
                            out.write(stamp() + line + b"\n")
            except (serial.SerialException, OSError):
                if not absent:
                    note(out, f"--- {args.port} is not there; waiting for it ---")
                    absent = True
                time.sleep(1)
        if pending:
            out.write(stamp() + pending + b"\n")
    return 0


def stamp() -> bytes:
    return datetime.datetime.now().isoformat(timespec="milliseconds").encode() + b" "


def note(out, text: str) -> None:
    out.write(stamp() + text.encode() + b"\n")


if __name__ == "__main__":
    sys.exit(main())
