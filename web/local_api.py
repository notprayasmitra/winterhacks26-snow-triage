"""Development-only bridge from Vite to the repository's Python API. No cloud I/O."""

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.pop("SCENARIOS_TABLE", None)
os.environ.pop("BULLETINS_BUCKET", None)

from backend.handlers import plan, scenarios  # noqa: E402


def main() -> None:
    if sys.argv[1] == "GET /scenarios":
        response = scenarios.lambda_handler({"httpMethod": "GET"}, None)
    else:
        response = plan.lambda_handler({"httpMethod": "POST", "body": sys.stdin.read()}, None)
    print(json.dumps(response))


if __name__ == "__main__":
    main()
