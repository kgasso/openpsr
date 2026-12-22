# SPDX-License-Identifier: GPL-3.0-or-later
"""The GRE PSR-500 family as a radio type: one 65,408-byte memory layout and one
transfer protocol for ten models, as far as factory-default images show
(docs/radios/psr500/memory-map.md, "Models"). Only the PSR-500, PSR-600, PRO-106, PRO-197, PRO-651 and PRO-652 are validated.
"""
from ...link import SerialSettings
from ..base import RadioDefinition
from .checks import write_blockers
from .image import validate
from .remote import send_func_key, send_key
from .transport import (DEFAULT_BAUD, DEFAULT_UPLOAD_GAP_S, IMAGE_SIZE, get_lcd, get_status,
                        read_image, wait_for_scanner, write_image)

PSR500 = RadioDefinition(
    id="psr500",
    name="GRE PSR-500 family",
    image_size=IMAGE_SIZE,
    serial=SerialSettings(DEFAULT_BAUD),  # 8N1, no flow control, DTR and RTS asserted
    upload_gap_s=DEFAULT_UPLOAD_GAP_S,
    validated_on=("GRE PSR-500", "GRE PSR-600", "RadioShack PRO-106", "RadioShack PRO-197", "RadioShack PRO-651", "RadioShack PRO-652"),
    validate=validate,
    write_blockers=write_blockers,
    get_status=get_status,
    get_lcd=get_lcd,
    send_key=send_key,
    send_func_key=send_func_key,
    read_image=read_image,
    write_image=write_image,
    wait_for_scanner=wait_for_scanner,
)
