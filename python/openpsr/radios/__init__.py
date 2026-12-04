# SPDX-License-Identifier: GPL-3.0-or-later
"""Every radio type OpenPSR knows."""
from __future__ import annotations

from typing import Tuple

from .base import RadioDefinition
from .psr500.radio import PSR500

RADIOS: Tuple[RadioDefinition, ...] = (PSR500,)
