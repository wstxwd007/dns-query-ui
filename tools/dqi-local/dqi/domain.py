"""Conservative, DNS-oriented ASCII domain normalization."""
import ipaddress
import re

_LABEL = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")


def normalize_domain(value: str) -> str:
    if not isinstance(value, str):
        raise ValueError("domain must be text")
    name = value.strip().rstrip(".").lower()
    if not name or "//" in name or any(c in name for c in "/:@?# \\%"):
        raise ValueError("expected a DNS hostname, not a URL or path")
    try:
        name = name.encode("idna").decode("ascii")
    except (UnicodeError, ValueError) as e:
        raise ValueError("invalid IDN") from e
    if len(name) > 253 or "." not in name:
        raise ValueError("invalid hostname length or structure")
    labels = name.split(".")
    if any(not _LABEL.fullmatch(s) for s in labels):
        raise ValueError("invalid DNS label")
    try:
        ipaddress.ip_address(name)
        raise ValueError("IP address is not a domain")
    except ValueError as err:
        if str(err) == "IP address is not a domain":
            raise
    return name
