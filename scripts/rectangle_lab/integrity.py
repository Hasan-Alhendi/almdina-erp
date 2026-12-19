"""Audit the XML run configuration independently of the placement reader."""

from argparse import ArgumentParser
from collections import Counter
from decimal import Decimal
from hashlib import sha256
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile

from .run import envelope, outside_repo, store_once

EXPECTED = dict(which_optimization_engine=1, cutter_thickness=Decimal("0.5"), size_tolerance=0,
                subtract_band_thickness_from_part_size=0, add_grinding_thickness_to_part_size=0,
                minimal_break_width=0, minimal_break_length_2d=0, trim_everything_from_beginning=1,
                random_seed=1, optimization_level=300)


def audit_xml(archive):
    counts = Counter()

    def audit_entry(name, node):
        config = node.find("./technical_parameters/rectangular")
        if config is None:
            raise ValueError(f"{name}: no rectangular configuration")
        mismatch = {key: config.findtext(key) for key, expected in EXPECTED.items()
                    if config.findtext(key) is None or Decimal(config.findtext(key)) != expected}
        if mismatch:
            raise ValueError(f"{name}: unexpected rectangular settings: {mismatch}")
        counts[name.split("/")[0]] += 1

    with ZipFile(archive) as source:
        for name in sorted(source.namelist()):
            if (name.startswith(("Input/", "Output/", "Reference/")) and name.endswith(".xml")):
                audit_entry(name, ElementTree.fromstring(source.read(name)))
    return dict(counts=dict(counts), archive_sha256=sha256(archive.read_bytes()).hexdigest(),
                configuration={k: str(v) for k, v in EXPECTED.items()})


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--reference", type=Path, required=True)
    parser.add_argument("--output", type=outside_repo, required=True)
    args = parser.parse_args()
    result = audit_xml(args.reference)
    store_once(args.output / "xml-configuration-audit.json", envelope(result))
    print(result["counts"])


if __name__ == "__main__":
    main()
