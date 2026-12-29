from types import SimpleNamespace

from kikostats.monitoring.system import read_system


def make_psutil(cpu=12.5, total=64_000, available=40_000):
    seen = {}

    def cpu_percent(interval="unset"):
        seen["interval"] = interval
        return cpu

    return SimpleNamespace(
        seen=seen,
        cpu_percent=cpu_percent,
        virtual_memory=lambda: SimpleNamespace(total=total, available=available),
    )


def test_read_system_reports_cpu_and_ram(modules):
    fake = make_psutil()
    modules(psutil=fake)

    assert read_system() == {"cpu": 12.5, "ram_used": 24_000, "ram_total": 64_000}
    assert fake.seen["interval"] is None  # non-blocking


def test_read_system_without_psutil_returns_nones(modules):
    modules(psutil=None)

    assert read_system() == {"cpu": None, "ram_used": None, "ram_total": None}


def test_read_system_field_error_becomes_none(modules):
    fake = make_psutil()

    def boom():
        raise OSError("no /proc")

    fake.virtual_memory = boom
    modules(psutil=fake)

    assert read_system() == {"cpu": 12.5, "ram_used": None, "ram_total": None}
