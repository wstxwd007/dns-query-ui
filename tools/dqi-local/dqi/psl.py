"""PSL exact/wildcard/exception resolution for registrable-domain boundaries."""
from pathlib import Path
from .domain import normalize_domain


def _psl_rule_name(text: str) -> str:
    """PSL contains valid single-label TLD rules unlike DNS host input."""
    value = text.strip().lower().encode("idna").decode("ascii")
    if "." not in value:
        value = "example." + value
        return normalize_domain(value).split(".", 1)[1]
    return normalize_domain(value)


class PublicSuffixList:
    def __init__(self, path: str | Path):
        self.exact = set()
        self.wildcards = set()
        self.exceptions = set()
        for raw in Path(path).read_text(encoding="utf-8").splitlines():
            rule = raw.strip()
            if not rule or rule.startswith("//"):
                continue
            rule = rule.split("//", 1)[0].strip()
            if not rule:
                continue
            if rule.startswith("!"):
                self.exceptions.add(_psl_rule_name(rule[1:]))
            elif rule.startswith("*."):
                self.wildcards.add(_psl_rule_name(rule[2:]))
            else:
                # Single-label TLDs are legitimate PSL entries.
                self.exact.add(_psl_rule_name(rule))

    def public_suffix(self, domain: str) -> str:
        name = normalize_domain(domain)
        parts = name.split(".")
        matches = [(1, 0, False)]  # Default '*' rule.
        for idx in range(len(parts)):
            suffix = ".".join(parts[idx:])
            labels = len(parts) - idx
            if suffix in self.exceptions:
                matches.append((labels, 2, True))
            if suffix in self.exact:
                matches.append((labels, 1, False))
            if idx > 0 and suffix in self.wildcards:
                matches.append((labels + 1, 1, False))
        labels, _, exception = max(matches)
        if exception:
            labels -= 1
        return ".".join(parts[-labels:])

    def registrable_domain(self, domain: str) -> str | None:
        name = normalize_domain(domain)
        suffix = self.public_suffix(name)
        labels = name.split(".")
        count = len(suffix.split("."))
        return ".".join(labels[-(count + 1):]) if len(labels) > count else None

    def safe_suffix_rule(self, domain: str) -> bool:
        name = normalize_domain(domain)
        return self.registrable_domain(name) is not None
