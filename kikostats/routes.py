"""HTTP routes: what a browser tab needs to fill itself in when it opens."""

import asyncio
import math
from typing import Any, Optional

from aiohttp import web

from .monitoring import capabilities


def build_state(sampler: Any, tracker: Any, per_node: bool) -> dict:
    """Capabilities, recent samples (oldest first), finished runs (newest first), runs in flight."""
    return {
        "capabilities": {**capabilities(), "per_node": per_node},
        "samples": sampler.snapshot(),
        "runs": tracker.runs(),
        "active": tracker.active(),
    }


def parse_interval(body: Any) -> Optional[float]:
    """The `seconds` of an interval request, or None when it is not a finite number."""
    seconds = body.get("seconds") if isinstance(body, dict) else None
    if isinstance(seconds, bool) or not isinstance(seconds, (int, float)):
        return None
    try:
        seconds = float(seconds)
    except OverflowError:  # an integer too large to be a float
        return None
    return seconds if math.isfinite(seconds) else None


def register_routes(routes: Any, sampler: Any, tracker: Any, per_node: bool) -> None:
    """Add GET /kikostats/state and POST /kikostats/interval to a ComfyUI route table."""

    @routes.get("/kikostats/state")
    async def get_state(request: web.Request) -> web.Response:
        # Reading capabilities waits for the lock the sampler holds across driver calls,
        # so it must not run on the server's event loop.
        state = await asyncio.to_thread(build_state, sampler, tracker, per_node)
        return web.json_response(state)

    @routes.post("/kikostats/interval")
    async def post_interval(request: web.Request) -> web.Response:
        try:
            body = await request.json()
        except Exception:
            body = None
        seconds = parse_interval(body)
        if seconds is None:
            return web.json_response(
                {"error": "seconds must be a finite number"}, status=400
            )
        return web.json_response({"seconds": sampler.set_interval(seconds)})
