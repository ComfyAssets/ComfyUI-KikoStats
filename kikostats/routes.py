"""HTTP routes: what a browser tab needs to fill itself in when it opens."""

from typing import Any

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


def register_routes(routes: Any, sampler: Any, tracker: Any, per_node: bool) -> None:
    """Add GET /kikostats/state to a ComfyUI route table."""

    @routes.get("/kikostats/state")
    async def get_state(request: web.Request) -> web.Response:
        return web.json_response(build_state(sampler, tracker, per_node))
