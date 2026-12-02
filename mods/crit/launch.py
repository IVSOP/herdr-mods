"""Start a repository review through Herdr Core and forward remote reviews locally."""

import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request


def run(args, deadline, check=True):
    result = subprocess.run(
        args, capture_output=True, text=True,
        timeout=max(0.1, min(10, deadline - time.monotonic())),
    )
    if check and result.returncode:
        raise RuntimeError(result.stderr.strip() or result.stdout.strip() or f"{args[0]} failed")
    return result


# Herdr's core keeps the environment it started with, so tools installed in per-user bin
# folders (Go, Cargo, pipx; Go may live in ~/go or ~/.local/share/go) may be missing from its PATH even when the user's shell has them.
WITH_USER_BIN = ["sh", "-c", 'PATH="$HOME/.local/bin:$HOME/go/bin:$HOME/.local/share/go/bin:$HOME/.cargo/bin:$PATH"; exec "$@"', "crit"]
CRIT_EXECUTABLE = "crit"


def crit_command(machine):
    return "crit" if machine else CRIT_EXECUTABLE


def remote(args, cwd, machine, deadline):
    return run(
        ["hc", "exec", *(["--on", machine] if machine else []), "--cwd", cwd, "--", *WITH_USER_BIN, *args], deadline
    ).stdout


def port(value):
    if type(value) is not int or not 1 <= value <= 65535:
        raise RuntimeError("Crit returned an invalid server port.")
    return value


def session(status, key):
    return next((entry for entry in status.get("sessions", []) if entry.get("id") == key), None)


def ssh_target(machine, deadline):
    machines = json.loads(run(["hc", "machine", "ls", "--json"], deadline).stdout)["machines"]
    entry = next((entry for entry in machines if entry.get("name") == machine), None)
    if not entry or entry.get("via"):
        raise RuntimeError(f"{machine} needs an SSH machine connection for automatic forwarding.")
    target = entry.get("target")
    if not isinstance(target, str) or not target or target.startswith("-") or any(c.isspace() or c == "\0" for c in target):
        raise RuntimeError("Herdr returned an invalid SSH target.")
    return target


def stop_tunnel(tunnel, deadline):
    run(["ssh", "-S", tunnel["control"], "-O", "exit", "--", tunnel["target"]], deadline, check=False)


def tunnel_for(target, server_port, previous, deadline):
    if previous:
        alive = run(["ssh", "-S", previous["control"], "-O", "check", "--", previous["target"]], deadline, check=False)
        if alive.returncode == 0:
            if previous["target"] == target and previous["remote_port"] == server_port:
                port(previous["port"])
                return previous
            stop_tunnel(previous, deadline)
    directory = Path(tempfile.mkdtemp(prefix="herdr-crit-"))
    control = str(directory / "ssh")
    try:
        # Retry the small gap between choosing a free port and SSH binding it.
        for _ in range(3):
            with socket.socket() as listener:
                listener.bind(("127.0.0.1", 0))
                local_port = listener.getsockname()[1]
            result = run([
                "ssh", "-M", "-S", control, "-fNT",
                "-o", "BatchMode=yes", "-o", "ExitOnForwardFailure=yes",
                "-o", "ConnectTimeout=8", "-o", "ServerAliveInterval=15",
                "-o", "ServerAliveCountMax=3", "-o", "ControlPersist=no",
                "-L", f"127.0.0.1:{local_port}:127.0.0.1:{server_port}", "--", target,
            ], deadline, check=False)
            if result.returncode == 0:
                return {"target": target, "control": control, "port": local_port, "remote_port": server_port}
            if "Address already in use" not in result.stderr:
                break
        raise RuntimeError(f"SSH tunnel failed: {result.stderr.strip()}")
    except Exception:
        if not Path(control).exists():
            directory.rmdir()
        raise


def ready(url, deadline):
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    while time.monotonic() < deadline:
        try:
            with opener.open(url + "/api/session", timeout=1) as response:
                json.load(response)
                return
        except urllib.error.HTTPError as error:
            if error.code != 503:
                raise RuntimeError(f"Crit could not load this review: {error.read().decode()}") from error
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            pass
        time.sleep(0.2)
    raise RuntimeError("Crit is still starting or unreachable. Click Start Crit again to reconnect.")


def locate(cwd, machine, storage, deadline):
    root = remote(["git", "--no-optional-locks", "rev-parse", "--show-toplevel"], cwd, machine, deadline).rstrip("\r\n")
    if not root:
        raise RuntimeError("Choose a Git repository first.")
    storage.mkdir(parents=True, exist_ok=True)
    identity = hashlib.sha256(json.dumps([machine, root]).encode()).hexdigest()[:16]
    return root, storage / f"{identity}.json", storage / f"{identity}.lock"


def crit_status(root, machine, deadline):
    try:
        status = json.loads(remote([crit_command(machine), "status", "--json"], root, machine, deadline))
    except RuntimeError as error:
        raise RuntimeError(f"Cannot run Crit on {machine or 'this computer'}. Install crit on its PATH. {error}") from error
    # Crit's documented-in-source identity for a bare Git review, excluding plan/PR/file sessions.
    key = hashlib.sha256((root + "\0" + status["branch"]).encode()).hexdigest()[:12]
    return status, session(status, key), key


def read_state(path):
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return {}


def tunnel_alive(tunnel, deadline):
    return bool(tunnel) and run(
        ["ssh", "-S", tunnel["control"], "-O", "check", "--", tunnel["target"]], deadline, check=False
    ).returncode == 0


LIST_SERVERS = r'''for f in "$HOME"/.crit/sessions/*.json; do
  [ -f "$f" ] || continue
  p=$(sed -n 's/.*"pid": *\([0-9][0-9]*\).*/\1/p' "$f" | head -n 1)
  [ -n "$p" ] && kill -0 "$p" 2>/dev/null && { tr -d '\n' < "$f"; echo; }
done; true'''


def file_of(args):
    """The single file a `crit <file>` session reviews, or None for a repository review."""
    if isinstance(args, list) and len(args) == 1 and isinstance(args[0], str) and not args[0].startswith("-"):
        return args[0]
    return None


def list_servers(machine, root, deadline):
    """Every live Crit server on this machine, found from the session files Crit keeps."""
    try:
        output = remote(["sh", "-c", LIST_SERVERS], "/", machine, deadline)
    except RuntimeError:
        return []
    servers = []
    for line in output.splitlines():
        try:
            item = json.loads(line)
            servers.append({
                "cwd": str(item["cwd"]),
                "branch": item.get("branch"),
                "pid": item.get("pid"),
                "id": str(item.get("review_path") or "").rstrip("/").rsplit("/", 1)[-1] or None,
                "port": port(item["port"]),
                "started_at": item.get("started_at"),
                "file": file_of(item.get("args")),
                "current": item["cwd"] == root and not file_of(item.get("args")),
            })
        except (ValueError, KeyError, RuntimeError, TypeError):
            continue
    return sorted(servers, key=lambda server: server["cwd"])


def review_details(raw, entry, key, root, machine, deadline):
    """Branch, round, comment counts and unresolved comments from the Crit CLI."""
    comments = raw.get("comments") or {}
    details = {
        "branch": raw.get("branch"),
        "session": key if entry else None,
        "round": raw.get("round"),
        "resolved": comments.get("resolved", 0),
        "unresolved": comments.get("unresolved", 0),
        "threads": [],
    }
    if details["unresolved"]:
        try:
            args = [crit_command(machine), "comments", "--json", *(["--session", key] if entry else [])]
            listed = json.loads(remote(args, root, machine, deadline))
            details["threads"] = [
                {
                    "path": item.get("path"),
                    "line": item.get("start_line"),
                    "body": str(item.get("body", "")),
                    "author": item.get("author"),
                    "replies": len(item.get("replies") or []),
                }
                for item in listed[:20]
                if isinstance(item, dict)
            ]
        except (RuntimeError, ValueError):
            pass
    return details


def status(cwd, machine, storage):
    """Report whether this repository's review server and tunnel are running, without changing anything."""
    deadline = time.monotonic() + 15
    try:
        root, state_path, _ = locate(cwd, machine, storage, deadline)
    except RuntimeError:
        # Not inside a repository: there is no repository review, but file reviews still exist.
        return {"root": None, "running": False, "tunnel": None, "servers": list_servers(machine, cwd, deadline)}
    raw, entry, key = crit_status(root, machine, deadline)
    tunnel = read_state(state_path).get("tunnel")
    alive = tunnel_alive(tunnel, deadline)
    details = review_details(raw, entry, key, root, machine, deadline)
    details["servers"] = list_servers(machine, root, deadline)
    if not entry:
        # The server is gone (e.g. approved from the UI); a leftover tunnel only forwards to nothing, so close it.
        if tunnel:
            stop_tunnel(tunnel, deadline)
            shutil.rmtree(Path(tunnel["control"]).parent, ignore_errors=True)
            state_path.unlink(missing_ok=True)
        return {"root": root, "running": False, "tunnel": None, **details}
    url = None
    if not machine:
        url = f"http://127.0.0.1:{port(entry['port'])}"
    elif alive and tunnel["remote_port"] == entry["port"]:
        url = f"http://127.0.0.1:{port(tunnel['port'])}"
    return {"root": root, "running": True, "url": url, "pid": entry.get("pid"), "tunnel": tunnel if alive else None, **details}


def stop(cwd, machine, storage):
    """Stop the review server and close the forwarded tunnel."""
    deadline = time.monotonic() + 20
    root, state_path, lock_path = locate(cwd, machine, storage, deadline)
    with lock_path.open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        tunnel = read_state(state_path).get("tunnel")
        if tunnel:
            stop_tunnel(tunnel, deadline)
            shutil.rmtree(Path(tunnel["control"]).parent, ignore_errors=True)
        _, entry, _ = crit_status(root, machine, deadline)
        if entry:
            remote([crit_command(machine), "stop"], root, machine, deadline)
        state_path.unlink(missing_ok=True)
        # Drop the finished background terminal Herdr kept for the server.
        listing = run(["hc", "ls", "--all", "--json", "--label", "herdr-crit=1"], deadline, check=False)
        try:
            for terminal in json.loads(listing.stdout).get("terminals", []):
                address = terminal.get("address") or terminal.get("id")
                if address and terminal.get("state") == "finished":
                    run(["hc", "rm", str(address)], deadline, check=False)
        except ValueError:
            pass
    return {"root": root, "running": False, "tunnel": None}


def stop_all(cwd, machine, storage):
    """Stop every other Crit server on this machine (not this repository's) and close their tunnels."""
    deadline = time.monotonic() + 20
    root = locate(cwd, machine, storage, deadline)[0]
    for server in list_servers(machine, root, deadline):
        if server["file"]:
            stop_file(server["cwd"], machine, storage, server["file"])
        elif not server["current"]:
            stop(server["cwd"], machine, storage)
    return status(cwd, machine, storage)


def file_identity(directory, name, machine, storage):
    storage.mkdir(parents=True, exist_ok=True)
    identity = hashlib.sha256(json.dumps([machine, directory, name, "file"]).encode()).hexdigest()[:16]
    return storage / f"{identity}.json", storage / f"{identity}.lock"


def find_file_server(machine, directory, name, deadline):
    return next(
        (s for s in list_servers(machine, directory, deadline) if s["file"] == name and s["cwd"] == directory), None
    )


def open_file(cwd, machine, storage, path):
    """Review one document with its own Crit server (reused when already running) and forward it if remote."""
    deadline = time.monotonic() + 25
    directory, _, name = path.rpartition("/")
    directory = directory or cwd
    if not name or name.startswith("-"):
        raise RuntimeError("Choose a file to review.")
    state_path, lock_path = file_identity(directory, name, machine, storage)
    with lock_path.open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        previous = read_state(state_path)
        target = ssh_target(machine, deadline) if machine else None
        server = find_file_server(machine, directory, name, deadline)
        if not server:
            started = json.loads(run([
                "hc", "run", "--bg", "--json", "--no-parent", "--no-notify",
                "--label", "herdr-crit=1", "--cwd", directory, *(["--on", machine] if machine else []),
                "--", *WITH_USER_BIN, crit_command(machine),
                "--no-open", "--host", "127.0.0.1", "--port", "0", "--public-url", "",
                name,
            ], deadline).stdout)
            address = started["address"]
            while time.monotonic() < deadline and not server:
                server = find_file_server(machine, directory, name, deadline)
                if server:
                    break
                process = json.loads(run(["hc", "get", address, "--json"], deadline).stdout)
                if process.get("state") == "finished":
                    output = run(["hc", "read", address, "--lines", "20"], deadline, check=False)
                    run(["hc", "rm", address], deadline, check=False)
                    raise RuntimeError(output.stdout.strip() or "Crit exited before the review started.")
                time.sleep(0.2)
            if not server:
                raise RuntimeError("Crit is still starting. Try opening the file again.")
        tunnel = tunnel_for(target, server["port"], previous.get("tunnel"), deadline) if machine else None
        url = f"http://127.0.0.1:{tunnel['port'] if tunnel else server['port']}"
        result = {
            "file": name, "directory": directory, "session": server["id"],
            "machine": machine, "url": url, "tunnel": tunnel,
        }
        temporary = state_path.with_suffix(".tmp")
        temporary.write_text(json.dumps(result))
        os.replace(temporary, state_path)
        try:
            ready(url, deadline)
        except Exception:
            if tunnel:
                stop_tunnel(tunnel, time.monotonic() + 2)
            raise
        return result


def stop_file(directory, machine, storage, name):
    deadline = time.monotonic() + 20
    state_path, lock_path = file_identity(directory, name, machine, storage)
    with lock_path.open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        tunnel = read_state(state_path).get("tunnel")
        if tunnel:
            stop_tunnel(tunnel, deadline)
            shutil.rmtree(Path(tunnel["control"]).parent, ignore_errors=True)
        remote([crit_command(machine), "stop", name], directory, machine, deadline)
        state_path.unlink(missing_ok=True)
    return {"file": name, "directory": directory, "running": False}


def launch(cwd, machine, storage):
    deadline = time.monotonic() + 25
    root, state_path, lock_path = locate(cwd, machine, storage, deadline)
    # Serialize launchers across panels/windows, so repeated clicks reuse the same review and tunnel.
    with lock_path.open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        previous = read_state(state_path)
        target = ssh_target(machine, deadline) if machine else None
        status, entry, key = crit_status(root, machine, deadline)
        if not entry:
            started = json.loads(run([
                "hc", "run", "--bg", "--json", "--no-parent", "--no-notify",
                "--label", "herdr-crit=1", "--cwd", root, *(["--on", machine] if machine else []),
                "--", *WITH_USER_BIN, crit_command(machine),
                "--no-open", "--host", "127.0.0.1", "--port", "0", "--public-url", "",
                "--vcs", "git",
            ], deadline).stdout)
            address = started["address"]
            while time.monotonic() < deadline:
                status = json.loads(remote([crit_command(machine), "status", "--json"], root, machine, deadline))
                entry = session(status, key)
                if entry:
                    break
                process = json.loads(run(["hc", "get", address, "--json"], deadline).stdout)
                if process.get("state") == "finished":
                    output = run(["hc", "read", address, "--lines", "20"], deadline, check=False)
                    run(["hc", "rm", address], deadline, check=False)
                    text = output.stdout.strip()
                    if "No changed files found" in text:
                        raise RuntimeError("No changes to review. Make or switch to a branch with changes against its base.")
                    raise RuntimeError(text or "Crit exited before the review started.")
                time.sleep(0.2)
            if not entry:
                raise RuntimeError("Crit is still starting. Click Start Crit again to reconnect.")
        server_port = port(entry["port"])
        tunnel = None
        if machine:
            tunnel = tunnel_for(target, server_port, previous.get("tunnel"), deadline)
        url = f"http://127.0.0.1:{tunnel['port'] if tunnel else server_port}"
        result = {"root": root, "machine": machine, "url": url, "tunnel": tunnel}
        temporary = state_path.with_suffix(".tmp")
        temporary.write_text(json.dumps(result))
        os.replace(temporary, state_path)
        try:
            ready(url, deadline)
        except Exception:
            if tunnel:
                stop_tunnel(tunnel, time.monotonic() + 2)
            raise
        return result


def stop_file_cli(directory, machine, storage, name):
    return stop_file(directory, machine, storage, name)


if __name__ == "__main__":
    try:
        action = {
            "start": launch, "status": status, "stop": stop, "stop-all": stop_all,
            "open-file": open_file, "stop-file": stop_file_cli,
        }[sys.argv[1]]
        print(json.dumps(action(sys.argv[2], sys.argv[3] or None, Path(sys.argv[4]), *sys.argv[5:])))
    except Exception as error:
        print(str(error) or type(error).__name__, file=sys.stderr)
        sys.exit(1)
