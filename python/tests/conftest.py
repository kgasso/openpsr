# SPDX-License-Identifier: GPL-3.0-or-later
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))  # lets tests `import synthetic`

from synthetic import build_image  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]  # repo root (research/ lives there)
RESEARCH_IMAGES = ROOT / "research" / "images"


@pytest.fixture
def image_bytes():
    return build_image()


@pytest.fixture
def image_file(tmp_path, image_bytes):
    p = tmp_path / "synthetic.bin"
    p.write_bytes(image_bytes)
    return p
