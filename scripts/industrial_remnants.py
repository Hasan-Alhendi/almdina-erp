"""Evaluate generated snapshots offline using the System remnant evaluator."""
import argparse
import json
from pathlib import Path
import sys

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from almdina_erp.almdina_erp.domain.cutting.industrial_remnants import evaluate


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gallery", type=Path)
    parser.add_argument("--minimum", nargs=3, type=float, required=True)
    args = parser.parse_args()
    plans = json.loads(args.gallery.read_text(encoding="utf-8"))
    results = [dict(rank=p["industrial_rank"], shadow=evaluate(p, minimum=args.minimum))
               for p in plans]
    print(json.dumps(results, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
