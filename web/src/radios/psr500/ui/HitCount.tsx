// SPDX-License-Identifier: GPL-3.0-or-later
import { Button } from "../../../shell/ui/kit";

/** An object's hit count with a Clear button. Clearing takes effect on Save. */
export function HitCount(props: { count: number; cleared: boolean; onClear: () => void }) {
  return (
    <div class="toolbar">
      <span>
        Hit count <span class="mono">{props.cleared ? 0 : props.count}</span>
      </span>
      <Button small disabled={props.cleared || props.count === 0} onClick={props.onClear} title="Reset the scanner's hit count to 0">
        Clear
      </Button>
      {props.cleared && props.count !== 0 ? <span class="muted small">Takes effect when you save.</span> : null}
    </div>
  );
}
