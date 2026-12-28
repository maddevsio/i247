"""Verify an attempt's Cobertura report against the delivered Git tree."""
import json
import os
from pathlib import Path
import subprocess
import sys
import xml.etree.ElementTree as ET


def verify(report_dir, run_id, attempt):
    evidence = json.loads((report_dir / "source.json").read_text())
    tree = subprocess.check_output(["git", "rev-parse", "HEAD^{tree}"], text=True).strip()
    if evidence != {"run": run_id, "attempt": attempt, "tree": tree}:
        raise ValueError("mismatched source attempt or Git tree")

    result = json.loads((report_dir / "coverage-summary.json").read_text())
    xml = ET.parse(report_dir / "cobertura-coverage.xml").getroot()
    tracked = set(subprocess.check_output(["git", "ls-tree", "-r", "--name-only", "-z", "HEAD"]).decode().split("\0"))
    files = set()
    for entry in xml.findall("./packages/package/classes/class"):
        source = entry.attrib["filename"]
        if source not in tracked or source in files:
            raise ValueError("coverage contains a duplicate or non-repository source path")
        files.add(source)
    if not files:
        raise ValueError("coverage has no repository source paths")
    lines = result["total"]["lines"]
    if int(xml.attrib["lines-valid"]) != lines["total"] or int(xml.attrib["lines-covered"]) != lines["covered"]:
        raise ValueError("Cobertura and Vitest line totals differ")


def main():
    try:
        verify(Path(sys.argv[1]), sys.argv[2], sys.argv[3])
    except (FileNotFoundError, KeyError, ValueError, ET.ParseError, subprocess.CalledProcessError) as error:
        reason = "missing report evidence" if isinstance(error, FileNotFoundError) else "mismatched or invalid report evidence"
        print(f"Coverage {reason}.", file=sys.stderr)
        return 1
    with open(os.environ["GITHUB_OUTPUT"], "a") as output:
        output.write("verified=true\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
