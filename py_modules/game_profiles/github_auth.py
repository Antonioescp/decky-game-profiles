"""The GitHub sign-in used to publish profiles to the community catalog.

The frontend runs GitHub's device flow and hands the resulting user token
here. It is kept in its own file in the plugin settings directory, readable
by the owner only, and never goes into profiles.json, shared profiles or
logs. The token belongs to the catalog's GitHub App, so it can only read and
create issues in the repositories the app is installed on. It expires after
a few hours; the refresh token (valid for months) renews it.
"""

import json
import os
import re

from . import store

FILE_NAME = "github.json"
TOKEN = re.compile(r"^[A-Za-z0-9_]{20,255}$")
LOGIN = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$")


def _path(directory=None):
    return os.path.join(directory or store.settings_dir(), FILE_NAME)


def _expiry(value):
    """A timestamp in ms, or None for "does not expire"."""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value <= 0:
        return None
    return int(value)


def load(directory=None):
    """{"token", "login", "refreshToken", "expiresAt", "refreshExpiresAt"} or None."""
    try:
        with open(_path(directory), "r", encoding="utf-8") as handle:
            raw = json.load(handle)
    except (OSError, ValueError):
        return None
    if not isinstance(raw, dict):
        return None
    token, login = raw.get("token"), raw.get("login")
    if not isinstance(token, str) or not TOKEN.match(token):
        return None
    if not isinstance(login, str) or not LOGIN.match(login):
        return None
    refresh = raw.get("refreshToken")
    return {
        "token": token,
        "login": login,
        "refreshToken": refresh if isinstance(refresh, str) and TOKEN.match(refresh) else None,
        "expiresAt": _expiry(raw.get("expiresAt")),
        "refreshExpiresAt": _expiry(raw.get("refreshExpiresAt")),
    }


def save(token, login, directory=None, refresh_token=None, expires_at=None, refresh_expires_at=None):
    if not isinstance(token, str) or not TOKEN.match(token):
        raise ValueError("invalid token")
    if not isinstance(login, str) or not LOGIN.match(login):
        raise ValueError("invalid login")
    if refresh_token is not None and (not isinstance(refresh_token, str) or not TOKEN.match(refresh_token)):
        raise ValueError("invalid refresh token")
    record = {
        "token": token,
        "login": login,
        "refreshToken": refresh_token,
        "expiresAt": _expiry(expires_at),
        "refreshExpiresAt": _expiry(refresh_expires_at),
    }
    path = _path(directory)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    temporary = f"{path}.tmp"
    # Created owner-only from the start, not chmod-ed after writing.
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    os.fchmod(descriptor, 0o600)  # also when a stale temporary file existed
    with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
        json.dump(record, handle)
    os.replace(temporary, path)
    return {"login": login}


def clear(directory=None):
    try:
        os.remove(_path(directory))
    except FileNotFoundError:
        pass
    return True
