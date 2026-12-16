"""Private, resumable MASAR rectangle benchmark. See docs/rectangle-lab.md."""

from argparse import ArgumentParser
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict
from hashlib import sha256
import json
import math
import os
import re
from pathlib import Path
import subprocess
import sys
from tempfile import NamedTemporaryFile
import time

from .engine import Settings, environment
from .geometry import canonical, digest
from .reference import audit, read_cases

ROOT = Path(__file__).resolve().parents[2]


def store_once(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        staging = Path(temp.name)
        try:
            temp.write(canonical(data).encode("utf-8"))
            temp.flush()
            os.fsync(temp.fileno())
            temp.close()
            try:
                if os.name == "nt":
                    staging.rename(path)  # Windows rename fails if the destination exists.
                else:
                    os.link(staging, path)
            except FileExistsError:
                if path.read_bytes() != staging.read_bytes():
                    raise
        finally:
            staging.unlink(missing_ok=True)


def envelope(data):
    return {"data": data, "sha256": digest(data)}


def checked(path):
    payload = json.loads(path.read_bytes())
    if payload["sha256"] != digest(payload["data"]):
        raise ValueError(f"checkpoint checksum mismatch: {path}")
    return payload["data"]


def read_checkpoint(path, identity):
    data = checked(path)
    if data["identity"] != identity or data["status"] not in {"valid", "invalid", "error", "timeout"}:
        raise ValueError(f"incompatible checkpoint: {path}")
    if data["status"] == "valid" and not (data["selected"]["valid"] and data["candidates"]
                                         and all(c["valid"] for c in data["candidates"])):
        raise ValueError(f"unverified valid checkpoint: {path}")
    return data


def source_hash(root):
    paths = sorted(p for p in (root / "almdina_erp/almdina_erp").rglob("*.py") if p.is_file())
    paths += [ROOT / "scripts/rectangle_lab" / name for name in ("run.py", "engine.py", "geometry.py", "reference.py")]
    paths += [ROOT / "scripts/benchmark_abc.py", ROOT / "scripts/research_direct_kerf.py"]
    return digest([(p.relative_to(root if p.is_relative_to(root) else ROOT).as_posix(),
                    sha256(p.read_bytes()).hexdigest()) for p in paths])


def isolated(task, timeout):
    started = time.perf_counter()
    try:
        process = subprocess.run([sys.executable, "-E", "-s", "-B", "-m", "scripts.rectangle_lab.engine"],
                                 cwd=ROOT, input=canonical(task).encode("ascii", "backslashreplace"),
                                 stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
        if process.returncode:
            data = dict(status="error", exit_code=process.returncode,
                        error=process.stderr.decode("utf-8", errors="replace")[-8000:])
        else:
            data = json.loads(process.stdout)
    except subprocess.TimeoutExpired:
        data = dict(status="timeout", timeout_seconds=timeout)
    except (OSError, ValueError) as error:
        data = dict(status="error", error=str(error))
    return dict(data, identity=task["identity"], process_seconds=time.perf_counter() - started)


def run(args):
    env = environment()
    git_root = args.engine_root or ROOT
    sha = args.engine_sha
    if sha is None:
        sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=git_root, text=True).strip()
    if not re.fullmatch("[0-9a-f]{40}", sha):
        raise ValueError("engine SHA must be a full Git object ID")
    settings = Settings(native=args.native, alignment=args.alignment, alns=args.alns,
                        pattern=args.pattern, corner=args.corner)
    settings_contract = settings.contract()
    build = dict(git_sha=sha, source=source_hash(git_root), settings=digest(settings_contract),
                 environment=digest(env), timeout=args.timeout, jobs=args.jobs, trial=args.trial)
    target = args.output / "runs" / digest(build)[:24]
    store_once(target / "manifest.json", envelope(dict(build=build, environment=env, settings=settings_contract)))
    cases = {case.order: data for case, data in read_cases(args.reference)}
    requested = sorted(set(args.order or cases))
    if missing := set(requested) - cases.keys():
        raise ValueError(f"unknown orders: {sorted(missing)}")
    modes = (False, True) if args.trace == "both" else (args.trace == "on",)

    def perform(run_spec):
        order, data, trace, repeat = run_spec
        identity = dict(build, order=order, trace=trace, repeat=repeat, input=sha256(data).hexdigest())
        target_file = target / ("on" if trace else "off") / f"{order}-{repeat}.json"
        if target_file.exists():
            return read_checkpoint(target_file, identity)
        task = dict(identity=identity, case=json.loads(data), engine_root=str(git_root), settings=asdict(settings))
        result = isolated(task, args.timeout)
        try:
            store_once(target_file, envelope(result))
        except FileExistsError:
            return read_checkpoint(target_file, identity)
        return read_checkpoint(target_file, identity)

    print(target, flush=True)
    specs = [(order, cases[order], trace, repeat)
             for order in requested for repeat in range(args.repetitions)
             for trace in (modes if repeat % 2 == 0 else modes[::-1])]
    from collections import Counter
    counts = Counter()
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        for record in pool.map(perform, specs):
            identity = record["identity"]
            counts[record["status"]] += 1
            if args.verbose or record["status"] != "valid" or sum(counts.values()) % 25 == 0:
                print(identity["order"], "ON" if identity["trace"] else "OFF", record["status"],
                      record.get("selected", {}).get("metrics") and record["selected"]["metrics"]["boards"],
                      dict(counts), flush=True)
    print(dict(counts), flush=True)


def outside_repo(path):
    path = Path(path).resolve()
    if path.is_relative_to(ROOT):
        raise ValueError("private benchmark output must be outside the repository")
    return path


def main():
    parser = ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    audit_args = commands.add_parser("audit")
    audit_args.add_argument("--research", required=True, type=Path)
    run_args = commands.add_parser("run")
    for sub in (audit_args, run_args):
        sub.add_argument("--reference", required=True, type=Path)
        sub.add_argument("--output", required=True, type=outside_repo)
    for name in ("native", "alignment", "alns", "pattern", "corner", "timeout"):
        run_args.add_argument(f"--{name}", type=float,
                              default=180.0 if name == "timeout" else getattr(Settings(), name))
    run_args.add_argument("--order", action="append")
    run_args.add_argument("--trace", choices=("on", "off", "both"), default="off")
    run_args.add_argument("--repetitions", type=int, default=1)
    run_args.add_argument("--jobs", type=int, default=1)
    run_args.add_argument("--trial", default="initial")
    run_args.add_argument("--engine-root", type=lambda p: Path(p).resolve())
    run_args.add_argument("--engine-sha")
    run_args.add_argument("--verbose", action="store_true")
    args = parser.parse_args()
    if args.command == "audit":
        data = audit(args.reference, args.research)
        store_once(args.output / "reference-audit.json", envelope(data))
        print(data["summary"], flush=True)
    else:
        if (args.jobs < 1 or args.repetitions < 1 or args.native <= 0 or args.timeout <= 0
                or any(not math.isfinite(getattr(args, n)) or getattr(args, n) < 0
                       for n in ("native", "alignment", "alns", "pattern", "corner", "timeout"))):
            parser.error("budgets must be finite and nonnegative; native, timeout, jobs and repetitions must be positive")
        run(args)


if __name__ == "__main__":
    main()
