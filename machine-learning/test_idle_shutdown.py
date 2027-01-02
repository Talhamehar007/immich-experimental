import asyncio
import signal
from unittest.mock import MagicMock, patch

import pytest

from immich_ml import main as ml_main


@pytest.mark.asyncio
async def test_idle_shutdown_unloads_models_without_sigint_on_darwin(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(ml_main.sys, "platform", "darwin")
    monkeypatch.setattr(ml_main, "last_called", 1.0)
    monkeypatch.setattr(ml_main, "active_requests", 0)
    monkeypatch.setattr(ml_main.settings, "model_ttl", 10)
    monkeypatch.setattr(ml_main.settings, "model_ttl_poll_s", 1)

    clear_mock = MagicMock()
    kill_mock = MagicMock()
    monkeypatch.setattr(ml_main.model_cache, "clear", clear_mock)
    monkeypatch.setattr(ml_main.os, "kill", kill_mock)

    sleep_calls = 0

    async def fake_sleep(_seconds: float) -> None:
        nonlocal sleep_calls
        sleep_calls += 1
        if sleep_calls >= 1:
            raise asyncio.CancelledError

    with patch.object(ml_main.asyncio, "sleep", side_effect=fake_sleep):
        with pytest.raises(asyncio.CancelledError):
            await ml_main.idle_shutdown_task()

    clear_mock.assert_called_once()
    kill_mock.assert_not_called()
    assert ml_main.last_called is None


@pytest.mark.asyncio
async def test_idle_shutdown_sends_sigint_on_linux(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(ml_main.sys, "platform", "linux")
    monkeypatch.setattr(ml_main, "last_called", 1.0)
    monkeypatch.setattr(ml_main, "active_requests", 0)
    monkeypatch.setattr(ml_main.settings, "model_ttl", 10)
    monkeypatch.setattr(ml_main.settings, "model_ttl_poll_s", 1)

    kill_mock = MagicMock()
    monkeypatch.setattr(ml_main.os, "kill", kill_mock)

    await ml_main.idle_shutdown_task()

    kill_mock.assert_called_once_with(ml_main.os.getpid(), signal.SIGINT)
