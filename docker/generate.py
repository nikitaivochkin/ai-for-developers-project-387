"""Generate the root Dockerfile using tool versions from mise.toml."""

import argparse
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCKERFILE = ROOT / "Dockerfile"
TEMPLATE = ROOT / "docker" / "Dockerfile.template"


def generate() -> str:
    with (ROOT / "mise.toml").open("rb") as config:
        tools = tomllib.load(config)["tools"]
    content = TEMPLATE.read_text()
    for tool in ("node", "python", "uv"):
        content = content.replace(f"@{tool.upper()}_VERSION@", tools[tool])
    return content


def check() -> None:
    if DOCKERFILE.read_text() != generate():
        raise SystemExit(
            "Dockerfile differs from mise.toml and its template. "
            "Run mise run generate-dockerfile and commit the result."
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check", action="store_true", help="compare fresh output to Dockerfile"
    )
    if parser.parse_args().check:
        check()
    else:
        DOCKERFILE.write_text(generate())
