"""Convert a list of labels on stdin into a JSON manifest."""

import json
import sys


def labels(lines):
    return [line.rstrip("\r\n") for line in lines if line.rstrip("\r\n")]


if __name__ == "__main__":
    print(json.dumps(labels(sys.stdin), ensure_ascii=False))
