"""Exercise schedule aggregation/schema without a provider, network or production DB."""

import json
import os
import socket
from types import SimpleNamespace


if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Simplified-learning smoke requires DATABASE_URL=sqlite://")
os.environ["DEBUG"] = "false"


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in simplified-learning smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

from app.routers.review import _review_schedule
from app.schemas.user import ReviewOverviewResponse


projection = SimpleNamespace(items=[
    SimpleNamespace(data={"interval_days": interval})
    for interval in (1, 3, 7, 15, 30)
])
schedule = _review_schedule(projection)
assert [row.model_dump() for row in schedule] == [
    {"interval_days": interval, "count": 1}
    for interval in (1, 3, 7, 15, 30)
]
assert _review_schedule(None) == []
response = ReviewOverviewResponse(review_schedule=schedule)
assert ReviewOverviewResponse.model_validate_json(response.model_dump_json()).review_schedule == schedule
assert ReviewOverviewResponse.model_validate({}).review_schedule == []
print(json.dumps({
    "isolated_simplified_learning_smoke": "passed",
    "schedule_intervals": [row.interval_days for row in schedule],
    "disabled_compatible": True,
    "legacy_response_compatible": True,
    "production_database_touched": False,
}))
