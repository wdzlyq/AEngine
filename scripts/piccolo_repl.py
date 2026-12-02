#!/usr/bin/env python3
"""
piccolo_repl.py — Interactive CLI for the Piccolo engine harness.

Connects to a running engine over MCP HTTP (default port 7777).
If the engine is not responding, spawns PiccoloEditor --headless automatically.

Usage:
    python3 scripts/piccolo_repl.py
    python3 scripts/piccolo_repl.py --port 8888
    PICCOLO_AGENT_PORT=8888 python3 scripts/piccolo_repl.py
"""

import atexit
import json
import os
import subprocess
import sys
from pathlib import Path

try:
    import readline
except ImportError:
    readline = None

import signal

_REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(_REPO_ROOT))

from scripts.piccolo_client import InputCommand, PiccoloClient
from scripts.verifier import Verifier, VerificationSuite

_IS_WINDOWS = sys.platform == "win32"

_DEFAULT_PORT   = int(os.environ.get("PICCOLO_AGENT_PORT", 7777))
_BIN_NAME       = "PiccoloEditor.exe" if _IS_WINDOWS else "PiccoloEditor"
_DEFAULT_BINARY = os.environ.get(
    "PICCOLO_EDITOR",
    str(_REPO_ROOT / "build" / "engine" / "source" / "editor" / _BIN_NAME),
)
HISTORY_FILE = Path.home() / ".piccolo_repl_history"


def _probe(client: PiccoloClient) -> bool:
    try:
        return client.get_state().success
    except Exception:
        return False


def _spawn_engine(port: int) -> subprocess.Popen:
    binary = Path(_DEFAULT_BINARY)
    if not binary.exists():
        print(f"[repl] Engine binary not found: {binary}")
        print("       Build first, or set PICCOLO_EDITOR.")
        sys.exit(1)
    env = os.environ.copy()
    env["PICCOLO_AGENT_PORT"] = str(port)
    popen_kwargs = dict(
        env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    if _IS_WINDOWS:
        popen_kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
    return subprocess.Popen([str(binary), "--headless"], **popen_kwargs)


def connect_or_spawn(port: int) -> tuple[PiccoloClient, subprocess.Popen | None]:
    client = PiccoloClient(port=port)
    if _probe(client):
        print(f"[repl] Connected to running engine on port {port}.")
        return client, None

    print(f"[repl] Engine not running on port {port}. Spawning headless engine…")
    proc = _spawn_engine(port)
    client = PiccoloClient(port=port)
    if not client.wait_for_engine(retries=30, delay=1.0):
        proc.terminate()
        print("[repl] Engine did not become ready within 30 s. Aborting.")
        sys.exit(1)
    print(f"[repl] Engine ready (PID {proc.pid}).")
    return client, proc


def _fmt_table(objects: list) -> str:
    if not objects:
        return "  (no objects)"
    rows = [
        (o.get("name", "?"), str(o.get("id", "")),
         o.get("position", {}).get("x", 0.0),
         o.get("position", {}).get("y", 0.0),
         o.get("position", {}).get("z", 0.0))
        for o in objects
    ]
    nw = max(len(r[0]) for r in rows)
    iw = max(len(r[1]) for r in rows)
    sep = "  " + "-" * (nw + iw + 38)
    lines = [f"  {'Name':<{nw}}  {'ID':<{iw}}  {'X':>10}  {'Y':>10}  {'Z':>10}", sep]
    for name, oid, x, y, z in rows:
        lines.append(f"  {name:<{nw}}  {oid:<{iw}}  {x:>10.3f}  {y:>10.3f}  {z:>10.3f}")
    return "\n".join(lines)


def _ok(msg: str = "") -> None:
    print(f"  ok{(': ' + msg) if msg else ''}")


def _err(msg: str) -> None:
    print(f"  error: {msg}")


_MOVE_MAP = {
    "forward": InputCommand.FORWARD, "f": InputCommand.FORWARD,
    "back":    InputCommand.BACKWARD, "b": InputCommand.BACKWARD,
    "left":    InputCommand.LEFT,     "l": InputCommand.LEFT,
    "right":   InputCommand.RIGHT,    "r": InputCommand.RIGHT,
}

_HELP = """\
  state [--json]              All GObjects (table or raw JSON)   alias: s
  step <n>                    Advance n ticks, print state
  move <dir> [frames]         Inject movement (default 60 frames)
    Directions: forward/back/left/right   Aliases: f/b/l/r
  jump                        Jump 20 frames   alias: j
  stop                        Clear all input
  snapshot                    Save snapshot   alias: ss
  restore                     Restore last snapshot   alias: rs
  capabilities                Component/field schema   alias: caps
  verify [all|moves|jumps|collision|player|floor]
  save                        Persist level to disk
  help  quit"""


def cmd_state(client: PiccoloClient, args: list) -> None:
    r = client.get_state()
    if not r.success:
        _err(r.error); return
    if "--json" in args:
        print(json.dumps(r.payload, indent=2))
    else:
        print(_fmt_table((r.payload or {}).get("objects", [])))


def cmd_step(client: PiccoloClient, args: list) -> None:
    try:
        n = int(args[0]) if args else 1
    except ValueError:
        _err(f"expected integer, got '{args[0]}'"); return
    r = client.step(n)
    if not r.success:
        _err(r.error); return
    print(_fmt_table((r.payload or {}).get("objects", [])))


def cmd_move(client: PiccoloClient, direction: str, args: list) -> None:
    mask = _MOVE_MAP.get(direction)
    if mask is None:
        _err(f"unknown direction '{direction}'"); return
    try:
        frames = int(args[0]) if args else 60
    except ValueError:
        _err(f"expected integer, got '{args[0]}'"); return
    r = client.set_input(mask, duration_frames=frames)
    if r.success: _ok(f"{direction} {frames} frames")
    else:         _err(r.error)


def cmd_jump(client: PiccoloClient) -> None:
    r = client.set_input(InputCommand.JUMP, duration_frames=20)
    if r.success: _ok("jump 20 frames")
    else:         _err(r.error)


def cmd_stop(client: PiccoloClient) -> None:
    r = client.set_input(InputCommand.NONE)
    if r.success: _ok("input cleared")
    else:         _err(r.error)


def cmd_snapshot(client: PiccoloClient) -> None:
    r = client.snapshot("save")
    if r.success: _ok("snapshot saved")
    else:         _err(r.error)


def cmd_restore(client: PiccoloClient) -> None:
    r = client.snapshot("restore")
    if r.success: _ok("snapshot restored")
    else:         _err(r.error)


def cmd_capabilities(client: PiccoloClient) -> None:
    r = client.get_capabilities()
    if not r.success:
        _err(r.error); return
    print(json.dumps(r.payload, indent=2))


def cmd_verify(client: PiccoloClient, args: list) -> None:
    target = args[0].lower() if args else "all"
    if target == "all":
        report = VerificationSuite(client).run_all(verbose=False)
        VerificationSuite.print_report(report)
        return
    v = Verifier(client)
    checks = {
        "moves":     v.verify_character_moves,
        "jumps":     v.verify_character_jumps,
        "collision": v.verify_wall_collision,
        "player":    v.verify_scene_has_player,
        "floor":     v.verify_scene_has_floor,
    }
    if target in checks:
        print(f"  {checks[target]()}")
    else:
        _err(f"unknown check '{target}'. Use: all, moves, jumps, collision, player, floor")


def cmd_save(client: PiccoloClient) -> None:
    r = client.save_level()
    if r.success: _ok("level saved")
    else:         _err(r.error)


def _dispatch(client: PiccoloClient, line: str) -> bool:
    tokens = line.strip().split()
    if not tokens:
        return True
    cmd, *args = tokens
    c = cmd.lower()
    try:
        if   c in ("help", "?"):              print(_HELP)
        elif c in ("state", "s"):             cmd_state(client, args)
        elif c == "step":                     cmd_step(client, args)
        elif c == "move":
            if args: cmd_move(client, args[0], args[1:])
            else:    _err("usage: move <forward|back|left|right> [frames]")
        elif c in _MOVE_MAP:                  cmd_move(client, c, args)
        elif c in ("jump", "j"):              cmd_jump(client)
        elif c == "stop":                     cmd_stop(client)
        elif c in ("snapshot", "ss"):         cmd_snapshot(client)
        elif c in ("restore", "rs"):          cmd_restore(client)
        elif c in ("capabilities", "caps"):   cmd_capabilities(client)
        elif c == "verify":                   cmd_verify(client, args)
        elif c == "save":                     cmd_save(client)
        elif c in ("quit", "exit", "q"):      return False
        else:                                 print(f"  unknown command '{cmd}'. type 'help'.")
    except Exception as exc:
        _err(str(exc))
    return True


def run_repl(port: int = _DEFAULT_PORT) -> None:
    client, proc = connect_or_spawn(port)

    if proc:
        def _on_exit():
            if proc.poll() is None:
                print("\n[repl] Stopping engine…")
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
        atexit.register(_on_exit)
        signal.signal(signal.SIGINT, lambda *_: sys.exit(0))

    if readline is not None:
        try:
            readline.read_history_file(str(HISTORY_FILE))
        except (FileNotFoundError, OSError):
            pass
        readline.set_history_length(500)
        atexit.register(lambda: readline.write_history_file(str(HISTORY_FILE)))
    else:
        print("[repl] readline unavailable — command history disabled "
              "(pip install pyreadline3 to enable on Windows)")

    print("Piccolo REPL — type 'help' for commands, 'quit' to exit.\n")
    while True:
        try:
            line = input("piccolo> ")
        except (EOFError, KeyboardInterrupt):
            print()
            break
        if not _dispatch(client, line):
            break


if __name__ == "__main__":
    import argparse
    p = argparse.ArgumentParser(description="Piccolo engine interactive REPL.")
    p.add_argument("--port", type=int, default=_DEFAULT_PORT,
                   help="MCP port (default: PICCOLO_AGENT_PORT env var or 7777)")
    run_repl(port=p.parse_args().port)
