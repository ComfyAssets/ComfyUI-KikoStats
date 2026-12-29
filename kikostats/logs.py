"""Logging for KikoStats: one logger, and warnings that are not repeated."""

import logging
import threading

logger = logging.getLogger("kikostats")

_seen: set = set()
_lock = threading.Lock()


def warn_once(key: str, message: str, *args: object) -> None:
    """Log a warning the first time `key` is seen, and stay quiet after that."""
    with _lock:
        if key in _seen:
            return
        _seen.add(key)
    logger.warning(message, *args)


def reset() -> None:
    """Forget which warnings were logged. For tests."""
    with _lock:
        _seen.clear()
