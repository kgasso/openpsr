// SPDX-License-Identifier: GPL-3.0-or-later
/** The front of a desktop scanner. */
import type { KeyName } from "@openpsr/core/psr500";
import { EyeMark, Gradient, Key, Label, Led, type PanelProps, Printed, Screen, StalkerMark, fill, paint } from "./parts";

export function DesktopPanel({ screen, led, onKey }: PanelProps) {
  const cap = (name: KeyName, cx: number, cy: number, w: number, h: number, o: { text?: string; rx?: number; size?: number } = {}) => {
    const rx = o.rx ?? 5;
    return (
      <Key label={o.text ?? name} onPress={() => onKey(name)}>
        <rect x={cx - w / 2 - 4} y={cy - h / 2 - 4} width={w + 8} height={h + 8} rx={rx + 3} style={fill("recess")} />
        <rect class="sc-cap" x={cx - w / 2} y={cy - h / 2} width={w} height={h} rx={rx} stroke-width="1.5" style={{ fill: "url(#sc-amber)", stroke: "var(--sc-amber-rim)" }} />
        <Label x={cx} y={cy + 1} size={o.size ?? 21} color="ink">
          {o.text ?? name}
        </Label>
      </Key>
    );
  };
  const round = (name: KeyName, cx: number, cy: number) => (
    <Key label={name === "." ? "Decimal point" : name} onPress={() => onKey(name)}>
      <circle class="sc-cap" cx={cx} cy={cy} r="31" style={{ fill: "url(#sc-amber)" }} />
      <circle cx={cx} cy={cy} r="22" style={fill("black")} />
      {name === "." ? (
        <circle cx={cx} cy={cy} r="7" style={fill("white")} />
      ) : (
        <Label x={cx} y={cy + 1} size={name === "ENT" ? 18 : 36} color="white" bold>
          {name}
        </Label>
      )}
    </Key>
  );
  const wedge = (name: KeyName, label: string, d: string, arrow: string) => (
    <Key label={label} onPress={() => onKey(name)}>
      <path class="sc-cap" d={d} stroke-width="2" style={{ fill: "url(#sc-amber)", stroke: "var(--sc-amber-edge)" }} />
      <path d={arrow} style={fill("ink")} />
    </Key>
  );
  const small = (x: number, y: number, s: string) => (
    <Label x={x} y={y} size={19} color="print" bold>
      {s}
    </Label>
  );

  const GRID: KeyName[][] = [
    ["SCAN", "DIM", "FUNC"],
    ["MAN", "PRI", "WX"],
    ["PROG", "SRCH", "TUNE"],
  ];
  const PAD: Array<Array<[KeyName, string]>> = [
    [["1", ""], ["2", "ABC"], ["3", "DEF"]],
    [["4", "GHI"], ["5", "JKL"], ["6", "MNO"]],
    [["7", "PQRS"], ["8", "TUV"], ["9", "WXYZ"]],
    [["0", ""], [".", ""], ["ENT", ""]],
  ];

  return (
    <svg class="scanner scanner-desktop" viewBox="0 0 1875 580" role="group" aria-label="Desktop scanner front panel">
      <defs>
        <Gradient id="sc-face" colors={[[0, "face-1"], [0.5, "face-2"], [1, "face-3"]]} />
        <Gradient id="sc-amber" colors={[[0, "amber-1"], [1, "amber-2"]]} />
        <Gradient id="sc-glow" colors={[[0, "glow-1"], [0.7, "paper"], [1, "glow-2"]]} radial />
      </defs>
      <rect width="1875" height="580" rx="14" stroke-width="4" style={{ fill: "url(#sc-face)", stroke: "var(--sc-edge)" }} />
      <Label x={235} y={55} size={40} color="brand" bold>
        OpenPSR
      </Label>

      <rect x="100" y="96" width="560" height="344" rx="46" stroke-width="5" style={paint("bezel", "bezel-rim")} />
      <rect x="118" y="112" width="524" height="310" rx="36" style={fill("bezel-inner")} />
      <Screen view={screen} x={165} y={154} glow="sc-glow" paper="paper" />

      {cap("F1", 217, 494, 86, 42, { rx: 21 })}
      {cap("F2", 374, 494, 86, 42, { rx: 21 })}
      {cap("F3", 532, 494, 86, 42, { rx: 21 })}

      <Led x={810} y={72} width={50} height={30} rx={4} edge="recess" color={led} />

      <rect x="712" y="130" width="250" height="260" rx="34" style={fill("recess")} />
      {wedge("UP", "Up", "M722 142 Q837 132 952 142 L882 208 L792 208 Z", "M810 190 L835 160 L860 190 Z")}
      {wedge("DOWN", "Down", "M722 378 Q837 388 952 378 L882 312 L792 312 Z", "M810 330 L835 360 L860 330 Z")}
      {wedge("LEFT", "Left", "M720 144 L790 210 L790 310 L720 376 Q710 260 720 144 Z", "M764 235 L736 260 L764 285 Z")}
      {wedge("RIGHT", "Right", "M954 144 L884 210 L884 310 L954 376 Q964 260 954 144 Z", "M910 235 L938 260 L910 285 Z")}
      {cap("SEL", 837, 260, 86, 94, { rx: 10, size: 28 })}

      {GRID.map((row, r) => row.map((name, c) => cap(name, 1025 + c * 98, 155 + r * 103, 66, 46)))}
      <Printed name="Signal Stalker" keyLabel="SCAN" x={1025} y={101} width={72} height={40} onPress={() => onKey("SCAN", true)}>
        <StalkerMark x={1025} y={101} color="print-mark" />
      </Printed>
      <Printed name="Skywarn" keyLabel="WX" x={1221} y={209} width={72} height={40} onPress={() => onKey("WX", true)}>
        <EyeMark x={1221} y={209} />
      </Printed>
      <Printed name="VS" keyLabel="PROG" x={1025} y={317} width={72} height={40} onPress={() => onKey("PROG", true)}>
        {small(1025, 317, "VS")}
      </Printed>
      {cap("PAUSE", 770, 465, 86, 48, { size: 22 })}
      {cap("L/OUT", 903, 465, 90, 48, { size: 22 })}
      {cap("ATT", 1025, 465, 66, 48, { size: 22 })}
      {cap("FAV", 1123, 465, 66, 48, { size: 22 })}
      {cap("CLR", 1221, 465, 66, 48, { size: 22 })}

      {PAD.map((row, r) =>
        row.map(([name, letters], c) => (
          <>
            {letters ? small(1320 + c * 100, 106 + r * 103.5, letters) : null}
            {round(name, 1320 + c * 100, 154 + r * 103.5)}
          </>
        )),
      )}
      <Printed name="DELAY" keyLabel="decimal point" x={1420} y={416} width={80} height={36} onPress={() => onKey(".", true)}>
        {small(1420, 416, "DELAY")}
      </Printed>

      {/* the volume and squelch knob has no remote command */}
      <g class="sc-faded">
        <title>Volume and squelch cannot be set remotely</title>
        <Label x={1697} y={62} size={24} color="print" bold>
          VOL ◉ SQ
        </Label>
        <circle cx="1697" cy="185" r="96" stroke-width="3" style={paint("knob", "bezel-rim")} />
        <circle cx="1697" cy="185" r="68" style={fill("bezel")} />
        <rect x="1634" y="181" width="66" height="9" rx="4" style={fill("white")} />
      </g>
    </svg>
  );
}
