import os
import signal
import subprocess
import sys
from ipaddress import ip_address
from pathlib import Path

from .config import log, non_prefixed_settings, settings

if source_ref := os.getenv("IMMICH_SOURCE_REF"):
    log.info(f"Initializing Immich ML [{source_ref}]")
else:
    log.info("Initializing Immich ML")

module_dir = Path(__file__).parent

# on i915, Intel's runtime submits every allocation in the process with each run it gives OpenVINO's GPU plugin
if any(driver.resolve().name == "i915" for driver in Path("/sys/class/drm").glob("renderD*/device/driver")):
    os.environ.setdefault("NEOReadDebugKeys", "1")
    os.environ.setdefault("EnableDirectSubmission", "0")


def is_ipv6(host: str) -> bool:
    try:
        return ip_address(host).version == 6
    except ValueError:
        return False


bind_host = non_prefixed_settings.immich_host
if is_ipv6(bind_host):
    bind_host = f"[{bind_host}]"
bind_address = f"{bind_host}:{non_prefixed_settings.immich_port}"

if sys.platform == "darwin":
    import asyncio

    import uvicorn

    from .config import LOG_CONFIG, CustomUvicornServer

    if settings.workers > 1:
        log.warning(
            f"Running single in-process worker on macOS (ignoring MACHINE_LEARNING_WORKERS={settings.workers}) "
            "to avoid fork() invalidating Metal/CoreML Mach ports"
        )

    clean_host = bind_host.strip("[]")
    config = uvicorn.Config(
        "immich_ml.main:app",
        host=clean_host,
        port=non_prefixed_settings.immich_port,
        timeout_keep_alive=settings.http_keepalive_timeout_s,
        timeout_graceful_shutdown=10,
        proxy_headers=True,
        access_log=True,
        log_config=LOG_CONFIG,
    )
    server = CustomUvicornServer(config=config)

    async def _serve_macos() -> None:
        loop = asyncio.get_running_loop()

        def _request_shutdown() -> None:
            server.should_exit = True

        for sig in (signal.SIGTERM, signal.SIGINT):
            try:
                loop.add_signal_handler(sig, _request_shutdown)
            except NotImplementedError:
                signal.signal(sig, lambda _s, _f: _request_shutdown())
        await server.serve()

    asyncio.run(_serve_macos())
    sys.exit(0)

try:
    with subprocess.Popen(
        [
            "python",
            "-m",
            "gunicorn",
            "immich_ml.main:app",
            "-k",
            "immich_ml.config.CustomUvicornWorker",
            "-c",
            module_dir / "gunicorn_conf.py",
            "-b",
            bind_address,
            "-w",
            str(settings.workers),
            "-t",
            str(settings.worker_timeout),
            "--keep-alive",
            str(settings.http_keepalive_timeout_s),
            "--graceful-timeout",
            "10",
            "--no-control-socket",
        ],
    ) as cmd:
        cmd.wait()
except KeyboardInterrupt:
    cmd.send_signal(signal.SIGINT)
exit(cmd.returncode)
