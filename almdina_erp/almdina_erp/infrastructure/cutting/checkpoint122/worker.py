"""Private JSON protocol; run only as an isolated Python process."""
import json
import sys

from settings_policy import optimize_with_settings
from verify_results import verify_plan


def main():
    request = json.load(sys.stdin)
    case = request["case"]
    plan = optimize_with_settings(case, float(request["budget"]),
                                  request["machine_type"], int(request["exact_piece_limit"]),
                                  capture_portfolio=bool(request.get("capture_portfolio")))
    verify_plan(case, plan)
    json.dump(plan, sys.stdout, allow_nan=False, separators=(",", ":"))


if __name__ == "__main__":
    main()
