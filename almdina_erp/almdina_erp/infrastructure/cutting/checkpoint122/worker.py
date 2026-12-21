"""Private JSON protocol; run only as an isolated Python process."""
import json
import sys

from policy122 import optimize
from verify_results import verify_plan


def main():
    request = json.load(sys.stdin)
    case = request["case"]
    plan, _ = optimize(case, float(request["budget"]))
    verify_plan(case, plan)
    json.dump(plan, sys.stdout, allow_nan=False, separators=(",", ":"))


if __name__ == "__main__":
    main()
