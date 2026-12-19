"""Generate the frontend SDK and backend models and routes from the same contract."""

import argparse
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
API = ROOT / "api"
OPENAPI = Path("api/openapi.json")
SDK = Path("frontend/generated")
BACKEND = Path("backend/generated")


def generate(target: str, spec: Path, output: Path, *options: str) -> None:
    subprocess.run(
        [
            "uvx",
            "--python",
            sys.executable,
            "--from",
            "openapi-generator-cli[jdk4py]==7.17.0",
            "openapi-generator-cli",
            "generate",
            "-g",
            target,
            "-i",
            str(spec),
            "-o",
            str(output),
            *options,
        ],
        check=True,
    )


def generate_contract(destination: Path) -> None:
    spec = destination / OPENAPI
    subprocess.run(
        [
            "npm",
            "exec",
            "--",
            "tsp",
            "compile",
            ".",
            "--option",
            f"@typespec/openapi3.emitter-output-dir={spec.parent}",
        ],
        cwd=API,
        check=True,
    )
    with tempfile.TemporaryDirectory() as temp:
        ts, py = Path(temp) / "ts", Path(temp) / "py"
        generate(
            "typescript-axios",
            spec,
            ts,
            "--additional-properties=useSingleRequestParameter=true,importFileExtension=.js",
        )
        generate(
            "python-fastapi",
            spec,
            py,
            "--additional-properties=packageName=generated",
            "-t",
            str(API / "templates/python-fastapi"),
        )

        sdk = destination / SDK
        backend = destination / BACKEND
        # The CLI wrapper can exit successfully even when Java failed to start.
        for source in (ts / "api.ts", py / "src/generated/apis/default_api.py"):
            if not source.is_file():
                raise RuntimeError(f"Generator did not produce {source.name}")
        for folder in (sdk, backend):
            if folder.exists():
                shutil.rmtree(folder)
        sdk.mkdir(parents=True)
        for source in ts.glob("*.ts"):
            shutil.copy(source, sdk)
        for folder in ("models", "apis"):
            shutil.copytree(py / "src/generated" / folder, backend / folder)


def check_generated() -> None:
    paths = [OPENAPI, SDK, BACKEND]
    with tempfile.TemporaryDirectory() as temp:
        output = Path(temp)
        generate_contract(output)
        # Git compares both trees to the commit that pre-push and CI will validate.
        different: set[str] = set()
        for tree in (ROOT, output):
            git = ["git", f"--work-tree={tree}"]
            changed = subprocess.check_output(
                [*git, "diff", "--name-only", "HEAD", "--", *paths], cwd=ROOT, text=True
            )
            different.update(changed.splitlines())
        new_outputs = subprocess.check_output(
            ["git", f"--work-tree={output}", "ls-files", "--others", "--", *paths],
            cwd=ROOT,
            text=True,
        )
        different.update(new_outputs.splitlines())
        if different:
            raise SystemExit(
                "Generated API differs. Run mise run generate-api and commit the changes:\n"
                + "\n".join(sorted(different))
            )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check", action="store_true", help="compare fresh output to tracked files"
    )
    if parser.parse_args().check:
        check_generated()
    else:
        generate_contract(ROOT)
