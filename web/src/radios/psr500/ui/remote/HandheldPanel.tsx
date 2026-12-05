// SPDX-License-Identifier: GPL-3.0-or-later
/** The front of a handheld scanner: the same keys as the desktop, some with other labels. */
import type { KeyName } from "@openpsr/core/psr500";
import { EyeMark, Gradient, Key, Label, Led, type PanelProps, Printed, Screen, StalkerMark, fill, paint } from "./parts";

const X1 = 398;
const X2 = 494;
const ROWS = [612, 712, 812, 912, 1012, 1112, 1212] as const;
/** Each printed label sits in the gap above its key. */
const above = (row: number) => ROWS[row]! - 48;

/* the direction pad: one oval, cut into four keys around SEL */
const CX = 206;
const CY = 712;
const RX = 136;
const RY = 104;

export function HandheldPanel({ screen, led, onKey }: PanelProps) {
  const halo = screen.light === "off" ? "sc-halo sc-halo-off" : "sc-halo";
  const cream = (cx: number, cy: number, w: number, h: number, rx: number) => (
    <>
      <rect class={halo} x={cx - w / 2 - 3} y={cy - h / 2 - 3} width={w + 6} height={h + 6} rx={rx + 3} />
      <rect class="sc-cap" x={cx - w / 2} y={cy - h / 2} width={w} height={h} rx={rx} stroke-width="2" style={{ fill: "url(#sc-cream)", stroke: "var(--sc-shell-edge)" }} />
    </>
  );
  const key = (name: KeyName, cx: number, cy: number, o: { text?: string; w?: number; rx?: number; size?: number } = {}) => (
    <Key label={o.text ?? name} onPress={() => onKey(name)}>
      {cream(cx, cy, o.w ?? 74, 46, o.rx ?? 13)}
      <Label x={cx} y={cy + 1} size={o.size ?? 20} color="bezel" bold>
        {o.text ?? name}
      </Label>
    </Key>
  );
  const light = (cx: number, cy: number) => (
    <Key label="Light" onPress={() => onKey("DIM")}>
      {cream(cx, cy, 74, 46, 13)}
      <circle cx={cx} cy={cy - 2} r="6.5" style={fill("bezel")} />
      <rect x={cx - 3.5} y={cy + 5} width="7" height="5" style={fill("bezel")} />
      {[[-1, 0], [1, 0], [-0.7, -0.7], [0.7, -0.7], [0, -1]].map(([dx, dy]) => (
        <line x1={cx + dx! * 10} y1={cy - 2 + dy! * 10} x2={cx + dx! * 16} y2={cy - 2 + dy! * 15} stroke-width="2.4" style={{ stroke: "var(--sc-bezel)" }} />
      ))}
    </Key>
  );
  const dark = (name: KeyName, text: string, cx: number, cy: number) => (
    <Key label={name === "." ? "Decimal point" : text} onPress={() => onKey(name)}>
      <circle class={halo} cx={cx} cy={cy} r="29" />
      <circle class="sc-cap" cx={cx} cy={cy} r="28" stroke-width="1.5" style={{ fill: "url(#sc-dark-key)", stroke: "var(--sc-key-ring)" }} />
      {name === "." ? (
        <circle cx={cx} cy={cy} r="7" style={fill("white")} />
      ) : (
        <Label x={cx} y={cy + 1} size={text.length > 1 ? 22 : 29} color="white" bold>
          {text}
        </Label>
      )}
    </Key>
  );
  const corner = (dx: number, dy: number) => `${CX + dx * 200} ${CY + dy * 153}`;
  const wedge = (name: KeyName, label: string, a: string, b: string, arrow: string) => (
    <Key label={label} onPress={() => onKey(name)}>
      <path class="sc-cap" d={`M${CX} ${CY} L${a} L${b} Z`} stroke-width="1.5" clip-path="url(#sc-pad)" style={{ fill: "url(#sc-cream)", stroke: "var(--sc-cream-rim)" }} />
      <path d={arrow} style={fill("ink")} />
    </Key>
  );
  const blue = (x: number, y: number, s: string) => (
    <Label x={x} y={y} size={17} color="blue-print" bold>
      {s}
    </Label>
  );

  /* [key, label printed on it] */
  const COLUMNS: Array<Array<[KeyName, string]>> = [
    [["FUNC", "FUNC"], ["DIM", ""]],
    [["MAN", "MAN"], ["SCAN", "SCAN"]],
    [["TUNE", "TUNE"], ["SRCH", "SRCH"]],
    [["ATT", "ATT"], ["PRI", "PRI"]],
    [["FAV", "FAV"], ["WX", "WX"]],
    [["PROG", "PGM"], ["L/OUT", "L/OUT"]],
    [["ENT", "ENT"], ["PAUSE", "PSE"]],
  ];
  const PAD: Array<Array<[KeyName, string, string]>> = [
    [["1", "1", ""], ["2", "2", "ABC"], ["3", "3", "DEF"]],
    [["4", "4", "GHI"], ["5", "5", "JKL"], ["6", "6", "MNO"]],
    [["7", "7", "PQRS"], ["8", "8", "TUV"], ["9", "9", "WXYZ"]],
    [["CLR", "CL", ""], ["0", "0", ""], [".", ".", ""]],
  ];

  return (
    <svg class="scanner scanner-handheld" viewBox="0 0 600 1300" role="group" aria-label="Handheld scanner front panel">
      <defs>
        <Gradient id="sc-shell" colors={[[0, "shell-1"], [0.5, "shell-2"], [1, "shell-3"]]} />
        <Gradient id="sc-cream" colors={[[0, "cream-1"], [1, "cream-2"]]} />
        <Gradient id="sc-dark-key" colors={[[0, "dark-key-1"], [1, "dark-key-2"]]} />
        <Gradient id="sc-glow-h" colors={[[0, "hand-glow-1"], [0.7, "hand-paper"], [1, "hand-glow-2"]]} radial />
        <clipPath id="sc-pad">
          <ellipse cx={CX} cy={CY} rx={RX} ry={RY} />
        </clipPath>
      </defs>
      <path
        d="M62 16 H538 Q582 16 582 62 L577 1182 Q575 1282 477 1284 H123 Q25 1282 23 1182 L18 62 Q18 16 62 16 Z"
        stroke-width="4"
        style={{ fill: "url(#sc-shell)", stroke: "var(--sc-shell-edge)" }}
      />
      <Label x={300} y={120} size={52} color="eye-white" bold>
        OpenPSR
      </Label>

      <rect x="52" y="172" width="496" height="290" rx="30" stroke-width="4" style={paint("hand-bezel", "shell-edge")} />
      <Screen view={screen} x={95} y={217} scale={0.947} glow="sc-glow-h" paper="hand-paper" />
      <Led x={444} y={22} width={46} height={52} rx={14} edge="shell-edge" color={led} />

      {key("F1", 166, 512, { w: 82, rx: 22, size: 22 })}
      {key("F2", 304, 512, { w: 82, rx: 22, size: 22 })}
      {key("F3", 442, 512, { w: 82, rx: 22, size: 22 })}

      <ellipse class={halo} cx={CX} cy={CY} rx={RX + 3} ry={RY + 3} />
      {wedge("UP", "Up", corner(-1, -1), corner(1, -1), `M${CX - 14} ${CY - 66} L${CX} ${CY - 88} L${CX + 14} ${CY - 66} Z`)}
      {wedge("DOWN", "Down", corner(-1, 1), corner(1, 1), `M${CX - 14} ${CY + 66} L${CX} ${CY + 88} L${CX + 14} ${CY + 66} Z`)}
      {wedge("LEFT", "Left", corner(-1, -1), corner(-1, 1), `M${CX - 96} ${CY - 14} L${CX - 119} ${CY} L${CX - 96} ${CY + 14} Z`)}
      {wedge("RIGHT", "Right", corner(1, -1), corner(1, 1), `M${CX + 96} ${CY - 14} L${CX + 119} ${CY} L${CX + 96} ${CY + 14} Z`)}
      <Key label="SEL" onPress={() => onKey("SEL")}>
        <ellipse class="sc-cap" cx={CX} cy={CY} rx="64" ry="46" stroke-width="3" style={{ fill: "url(#sc-cream)", stroke: "var(--sc-cream-edge)" }} />
        <Label x={CX} y={CY + 1} size={26} color="bezel" bold>
          SEL
        </Label>
      </Key>

      {COLUMNS.map((row, r) => row.map(([name, text], c) => (name === "DIM" ? light(c ? X2 : X1, ROWS[r]!) : key(name, c ? X2 : X1, ROWS[r]!, { text }))))}

      <Printed name="Key lock" keyLabel="Light" x={X2} y={above(0)} width={74} height={30} note="Read from where the symbol is printed; not tried." onPress={() => onKey("DIM", true)}>
        <g fill="none" stroke-width="3.4" style={{ stroke: "var(--sc-blue-print)" }}>
          <circle cx={X2 - 15} cy={above(0)} r="7" />
          <path d={`M${X2 - 8} ${above(0)} H${X2 + 21} M${X2 + 13} ${above(0)} v9 M${X2 + 21} ${above(0)} v9`} />
        </g>
      </Printed>
      <Printed name="Signal Stalker" keyLabel="SCAN" x={X2} y={above(1)} width={74} height={28} onPress={() => onKey("SCAN", true)}>
        <StalkerMark x={X2} y={above(1)} color="blue-print" scale={0.8} />
      </Printed>
      <Printed name="Skywarn" keyLabel="WX" x={X2} y={above(4)} width={74} height={28} onPress={() => onKey("WX", true)}>
        <EyeMark x={X2} y={above(4)} scale={0.8} />
      </Printed>
      <Printed name="VS" keyLabel="PGM" x={X1} y={above(5)} width={74} height={24} onPress={() => onKey("PROG", true)}>
        {blue(X1, above(5), "VS")}
      </Printed>

      {PAD.map((row, r) =>
        row.map(([name, text, letters], c) => (
          <>
            {letters ? blue(120 + c * 94, above(3 + r), letters) : null}
            {dark(name, text, 120 + c * 94, ROWS[3 + r]!)}
          </>
        )),
      )}
      <Printed name="DELAY" keyLabel="decimal point" x={308} y={above(6)} width={74} height={24} onPress={() => onKey(".", true)}>
        {blue(308, above(6), "DELAY")}
      </Printed>
    </svg>
  );
}
