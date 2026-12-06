// SPDX-License-Identifier: GPL-3.0-or-later
/** What both front panels are made of: keys, the screen, the LED and the symbols by some keys. */
import type { Icons, KeyName, Light } from "@openpsr/core/psr500";
import type { ComponentChildren } from "preact";
import { useMemo } from "preact/hooks";
import { LCD_COLUMNS, LCD_ROWS, lcdDots } from "../../lib/lcdFont";
import type { ScreenCursor } from "../../lib/screenCursor";

export interface PanelProps {
  screen: ScreenView;
  /** the color showing on the LED, or null while it is dark */
  led: readonly [number, number, number] | null;
  /** with `func`, the function printed by the key (FUNC, then the key) */
  onKey: (key: KeyName, func?: boolean) => void;
}

export interface ScreenView {
  bytes: ArrayLike<number>;
  icons: Icons;
  light: Light;
  cursor?: ScreenCursor | null;
}

/** Colors are tokens (styles/tokens.css); SVG needs them through `style`. */
export const fill = (token: string) => ({ fill: `var(--sc-${token})` });
export const paint = (token: string, stroke: string) => ({ fill: `var(--sc-${token})`, stroke: `var(--sc-${stroke})` });

export function Gradient(props: { id: string; colors: ReadonlyArray<[number, string]>; radial?: boolean }) {
  const stops = props.colors.map(([offset, token]) => <stop offset={offset} style={{ stopColor: `var(--sc-${token})` }} />);
  return props.radial ? (
    <radialGradient id={props.id}>{stops}</radialGradient>
  ) : (
    <linearGradient id={props.id} x1="0" y1="0" x2="0" y2="1">
      {stops}
    </linearGradient>
  );
}

export function Label(props: { x: number; y: number; size: number; color: string; bold?: boolean; children: string }) {
  return (
    <text x={props.x} y={props.y} class="sc-text" font-size={props.size} font-weight={props.bold ? 700 : 400} style={fill(props.color)}>
      {props.children}
    </text>
  );
}

/** One thing to press, by mouse, touch or keyboard. A held Enter or space presses it only once. */
export function Key(props: { label: string; onPress: () => void; title?: string; children: ComponentChildren }) {
  return (
    <g
      class="sc-key"
      role="button"
      tabIndex={0}
      aria-label={props.label}
      onClick={props.onPress}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        if (!e.repeat) props.onPress();
      }}
    >
      {props.title ? <title>{props.title}</title> : null}
      {props.children}
    </g>
  );
}

/** A function printed beside a key: pressing it sends FUNC, then that key. */
export function Printed(props: {
  name: string;
  keyLabel: string;
  x: number;
  y: number;
  width: number;
  height: number;
  onPress: () => void;
  note?: string;
  children: ComponentChildren;
}) {
  const label = `${props.name} (FUNC then ${props.keyLabel})`;
  return (
    <Key label={label} title={props.note ? `${label}. ${props.note}` : label} onPress={props.onPress}>
      <rect class="sc-hit" x={props.x - props.width / 2} y={props.y - props.height / 2} width={props.width} height={props.height} rx="6" />
      {props.children}
    </Key>
  );
}

/* Our own symbols for the Signal Stalker and Skywarn labels. */
export function StalkerMark(props: { x: number; y: number; color: string; scale?: number }) {
  return (
    <g transform={`translate(${props.x} ${props.y}) scale(${props.scale ?? 1})`} fill="none" stroke-width="2.6" style={{ stroke: `var(--sc-${props.color})` }}>
      <path d="M0 -17 Q4 -13 10 -10 Q13 -5 17 0 Q13 5 10 10 Q4 13 0 17 Q-4 13 -10 10 Q-13 5 -17 0 Q-13 -5 -10 -10 Q-4 -13 0 -17 Z" />
      <circle r="9.5" />
      <circle r="3.8" />
    </g>
  );
}

export function EyeMark(props: { x: number; y: number; scale?: number }) {
  return (
    <g transform={`translate(${props.x} ${props.y}) scale(${props.scale ?? 1})`}>
      <path d="M-21 0 Q-12 -16 0 -16 Q12 -16 21 0 Q12 15 0 15 Q-12 15 -21 0 Z" style={fill("eye-white")} />
      <circle r="12" style={fill("eye")} />
      <circle cx="-2" cy="-6" r="2.8" style={fill("white")} />
    </g>
  );
}

export function Led(props: { x: number; y: number; width: number; height: number; rx: number; edge: string; color: PanelProps["led"] }) {
  const rgb = props.color ? `rgb(${props.color.join(" ")})` : null;
  return (
    <rect
      class="sc-led"
      data-color={props.color?.join(",") ?? "off"}
      x={props.x}
      y={props.y}
      width={props.width}
      height={props.height}
      rx={props.rx}
      stroke-width="4"
      style={{ fill: rgb ?? "var(--sc-led-clear)", stroke: `var(--sc-${props.edge})`, filter: rgb ? `drop-shadow(0 0 8px ${rgb})` : "none" }}
    />
  );
}

/* The screen is laid out in a 433 by 214 box and scaled to fit each panel. */
export const SCREEN_WIDTH = 433;
export const SCREEN_HEIGHT = 214;
const PITCH = 25.4;
const DOT_W = 4.4;
const DOT_H = 4.1;
const ROW_Y = [52, 90.5, 129, 167.5];

/** One dot of the character at `row` and `col`: x 0-4 across, y 0-7 down (7 is under the letters). */
const dot = (row: number, col: number, x: number, y: number) =>
  `M${(13 + col * PITCH + x * DOT_W).toFixed(1)} ${(ROW_Y[row]! + y * DOT_H).toFixed(1)}h${DOT_W - 0.5}v${DOT_H - 0.45}h-${DOT_W - 0.5}z`;
const across = [0, 1, 2, 3, 4];
const underline = (row: number, col: number) => across.map((x) => dot(row, col, x, 7)).join("");
const block = (row: number, col: number) => across.flatMap((x) => [0, 1, 2, 3, 4, 5, 6, 7].map((y) => dot(row, col, x, y))).join("");

/**
 * As the display draws it: a line under the character, which also blinks solid. A range
 * gets only a faint line, with a steady one under the character it is estimated to be on.
 */
function Cursor({ at }: { at: ScreenCursor }) {
  if (at.kind === "range")
    return (
      <g>
        <path class="sc-cursor-range" d={Array.from({ length: at.width }, (_, i) => underline(at.row, at.col + i)).join("")} />
        {at.likely === undefined ? null : <path class="sc-cursor-likely sc-lit" d={underline(at.row, at.likely)} data-row={at.row} data-col={at.likely} />}
      </g>
    );
  return (
    <g class="sc-cursor" data-row={at.row} data-col={at.col}>
      <path d={underline(at.row, at.col)} class="sc-lit" />
      <path d={block(at.row, at.col)} class="sc-lit sc-cursor-block" />
    </g>
  );
}

const CELLS = ROW_Y.slice(0, LCD_ROWS)
  .flatMap((y) => Array.from({ length: LCD_COLUMNS }, (_, c) => `M${12.5 + c * PITCH} ${y - 0.5}h${DOT_W * 5 + 0.6}v${DOT_H * 8}h-${DOT_W * 5 + 0.6}z`))
  .join("");

export function Screen(props: { view: ScreenView; x: number; y: number; scale?: number; glow: string; paper: string }) {
  const { bytes, icons, light, cursor } = props.view;
  const dots = useMemo(
    () =>
      lcdDots(bytes)
        .map((d) => dot(d.row, d.col, d.x, d.y))
        .join(""),
    [Array.prototype.join.call(bytes)],
  );
  const paper = light === "off" ? props.paper.replace("paper", "dark") : props.paper;
  const tone = (on: boolean) => ({ class: on ? "sc-lit" : "sc-unlit" });
  const letter = (x: number, s: string, on: boolean) => (
    <text x={x} y="31" class={`sc-text ${on ? "sc-lit" : "sc-unlit"}`} font-size="31" font-weight="700">
      {s}
    </text>
  );
  return (
    <g transform={`translate(${props.x} ${props.y}) scale(${props.scale ?? 1})`} data-light={light}>
      <rect width={SCREEN_WIDTH} height={SCREEN_HEIGHT} rx="5" style={{ fill: light === "off" ? `var(--sc-${paper})` : `url(#${props.glow})`, opacity: light === "dim" ? 0.62 : 1 }} />
      <g aria-hidden="true">
        {letter(27, "F", icons.f)}
        <rect x="50" y="18" width="26" height="26" {...tone(icons.t)} />
        <text x="63" y="31" class="sc-text" font-size="24" font-weight="700" style={fill(paper)}>
          T
        </text>
        {letter(96, "G", icons.g)}
        {letter(130, "A", icons.a)}
        {letter(180, "S", icons.s)}
        {[0, 1, 2, 3, 4].map((i) => (
          <rect x={200 + i * 18} y={43 - (9 + i * 4.6)} width="9" height={9 + i * 4.6} {...tone(icons.signalBars > i)} />
        ))}
        <g class={icons.battery && icons.batteryBlinking ? "sc-blink" : ""}>
          <rect x="295" y="20" width="40" height="21" rx="3" class={`sc-outline ${icons.battery ? "sc-lit" : "sc-unlit"}`} />
          <rect x="336" y="25" width="6" height="11" {...tone(icons.battery)} />
        </g>
        <path d="M359 43 L371 17 L383 43 Z" {...tone(icons.up)} />
        <path d="M386 17 L398 43 L410 17 Z" {...tone(icons.down)} />
        <path d={CELLS} class="sc-cells" />
        <path d={dots} class="sc-lit" />
        {cursor ? <Cursor at={cursor} /> : null}
      </g>
    </g>
  );
}
