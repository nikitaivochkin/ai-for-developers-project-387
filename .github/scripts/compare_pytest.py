"""Return only structured test outcomes to compare.mjs."""

import ast
import json
import sys
from pathlib import Path

import pytest


def expected_assertion(item, error, expected):
    if type(error) is not AssertionError or error.args != (expected,):
        return False
    tb = error.__traceback__
    while tb.tb_next:
        tb = tb.tb_next
    if tb.tb_frame.f_code is not item.obj.__code__:
        return False
    # A traceback line can fall inside a multiline assert or cover several statements.
    sources = [
        node
        for node in ast.walk(ast.parse(item.path.read_bytes()))
        if isinstance(node, (ast.Assert, ast.Raise))
    ]
    markers = [
        node
        for node in sources
        if isinstance(node, ast.Assert)
        and isinstance(node.msg, ast.Constant)
        and node.msg.value == expected
    ]
    on_line = [
        node for node in sources if node.lineno <= tb.tb_lineno <= node.end_lineno
    ]
    return len(markers) == 1 and on_line == markers


class Reporter:
    def __init__(self, expected):
        self.expected = expected
        self.results = {}

    def pytest_collectreport(self, report):
        if report.failed:
            self.results["collection_failed"] = True

    @pytest.hookimpl(wrapper=True)
    def pytest_runtest_makereport(self, item, call):
        report = yield
        if (
            Path(item.obj.__code__.co_filename) != item.path
            or item.obj.__code__.co_name != item.name
            or hasattr(report, "wasxfail")
        ):
            self.results["mismatch"] = True
        elif report.when != "call":
            if not report.passed:
                self.results[report.nodeid] = report.when + "_failed"
        elif report.failed and call.excinfo:
            error = call.excinfo.value
            if expected_assertion(item, error, self.expected):
                self.results[report.nodeid] = "expected_failure"
            elif type(error) in (AssertionError, ModuleNotFoundError, ValueError):
                self.results[report.nodeid] = type(error).__name__
            else:
                self.results[report.nodeid] = "unexpected_exception"
        else:
            self.results[report.nodeid] = report.outcome
        return report


reporter = Reporter(sys.stdin.read())
# Disable rewriting to compare the exact assertion message without local values.
code = pytest.main(
    ["--assert=plain", "-p", "no:terminal", *sys.argv[1:]], plugins=[reporter]
)
print(json.dumps(reporter.results))
sys.exit(code)
