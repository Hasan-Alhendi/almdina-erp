"""Private JSON protocol; run only as an isolated Python process."""
import json
import sys

from settings_policy import optimize_with_settings
from verify_results import verify_plan


def main():
    request = json.load(sys.stdin)
    case = request["case"]
    best_boards = int(case["board"]["stock_quantity"]) + 1

    def publish(stage, plan):
        nonlocal best_boards
        if plan["boards"] >= best_boards:
            return
        verify_plan(case, plan)
        best_boards = plan["boards"]
        print(json.dumps({"stage": stage, "incumbent": plan}, allow_nan=False, separators=(",", ":")),
              flush=True)

    plan = optimize_with_settings(case, float(request["budget"]),
                                  request["machine_type"], int(request["exact_piece_limit"]),
                                  capture_portfolio=bool(request.get("capture_portfolio")),
                                  target_boards=request.get("target_boards"), publish=publish)
    verify_plan(case, plan)
    print(json.dumps(plan, allow_nan=False, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    main()
