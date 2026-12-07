# SPDX-License-Identifier: GPL-3.0-or-later
"""Known answers for V-Scanner folders: request frames, headers and the image mapping.

Written out by hand from docs/radios/psr500/protocol.md ("V-Scanner folders");
nothing here asks the codec for its answer. Folder names are made up.
"""

_LENGTHS = "fb06780e80e7"


def _header(first, name_hex, spaces, check_hex, *, lengths=_LENGTHS):
    return first + name_hex + "20" * spaces + lengths + check_hex


def vscanner():
    aaa = "414141"                                   # AAA
    made_up = "4d414445205550204e414d45"             # MADE UP NAME
    return dict(
        frames=dict(
            enter="025a01035e",
            leave="025a00035d",
            read=[
                dict(folder=0, address=0, length=26, hex="025230" "0000001a" "039f"),
                dict(folder=1, address=0, length=26, hex="025231" "0000001a" "03a0"),
                dict(folder=20, address=0, length=26, hex="025244" "0000001a" "03b3"),
                dict(folder=1, address=0, length=64781, hex="025231" "0000fd0d" "0390"),
                dict(folder=20, address=0, length=64781, hex="025244" "0000fd0d" "03a3"),
            ],
            write=[dict(folder=1, length=64781, hex="025731fd0d0395")],
            erase=[dict(folder=1, hex="0245310379"), dict(folder=5, hex="024535037d")],
            data=[dict(dataHex="010203", hex="02" "010203" "0309")],
            badFolders=[-1, 21, 99],
        ),
        headers=[
            dict(case="from a computer", hex=_header("11ff", aaa, 13, "6106"),
                 name="AAA", writer=0x11, ok=True),
            dict(case="saved by the scanner", hex=_header("28ff", made_up, 4, "b207"),
                 name="MADE UP NAME", writer=0x28, ok=True),
            dict(case="wrong check", hex=_header("11ff", aaa, 13, "6206"),
                 name="AAA", writer=0x11, ok=False),
            dict(case="other part lengths", hex=_header("11ff", aaa, 13, "6006", lengths="fb06780e80e6"),
                 name="AAA", writer=0x11, ok=False),
            dict(case="second byte not FF", hex=_header("1100", aaa, 13, "6205"),
                 name="AAA", writer=0x11, ok=False),
        ],
        emptyHeader="ff" * 26,
        mapping=dict(
            size=64781,
            # [offset in the memory image, offset in the folder]
            stored=[[0x0002, 26], [0x06FC, 1812], [0x0980, 1813], [0x17F7, 5516],
                    [0x1800, 5517], [0xFF7F, 64780]],
            # image offsets a folder does not hold; they come back as these bytes
            notStored=[[0x0000, 0x01], [0x0001, 0x05], [0x06FD, 0xFF], [0x097F, 0xFF],
                       [0x17F8, 0xFF], [0x17FF, 0xFF]],
        ),
        names=dict(
            accept=["A", "Sixteen chars ok"],
            reject=["", "   ", "Seventeen chars!!", "café"],
        ),
    )
