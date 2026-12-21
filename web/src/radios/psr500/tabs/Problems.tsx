// SPDX-License-Identifier: GPL-3.0-or-later
import { useState } from "preact/hooks";
import { type Fix, type FixArg, applyFix, describeFix, listChoices, systemChoices } from "../lib/fixes";
import type { FixableProblem, ScanOrderLink, TabId } from "../lib/problems";
import { change, store, useImage } from "../../../shell/lib/useStore";
import { Button, Pill } from "../../../shell/ui/kit";

const AREAS: Record<TabId, string> = {
  general: "General",
  scanlists: "Scan lists",
  weather: "Weather",
  advanced: "Advanced",
  conventional: "Conventional",
  search: "Search",
  sweepers: "Sweepers",
  listing: "Scanlist mapping",
  trunking: "Trunking",
  problems: "Problems",
};

export function Problems(props: { problems: FixableProblem[]; go: (t: TabId) => void; goScanOrder?: (link: ScanOrderLink) => void }) {
  const img = useImage();
  /** the fix whose choice (a system, a list or a typed name) is showing under its row */
  const [open, setOpen] = useState<{ row: number; fix: number } | null>(null);
  const [name, setName] = useState("");
  /** what the last fix did, with Undo */
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<{ row: number; message: string } | null>(null);

  const run = (row: number, fix: Fix, arg?: FixArg) => {
    let label = fix.label;
    try {
      label = describeFix(img, fix.action, arg);
    } catch {
      // the fix says why when it is applied
    }
    const message = change(label, (i) => applyFix(i, fix.action, arg));
    if (message) {
      setError({ row, message });
      return;
    }
    setError(null);
    setOpen(null);
    setName("");
    setDone(label);
  };

  const press = (row: number, fixIndex: number, fix: Fix) => {
    setError(null);
    if (!fix.choice) {
      run(row, fix);
      return;
    }
    const same = open?.row === row && open.fix === fixIndex;
    setOpen(same ? null : { row, fix: fixIndex });
    setName("");
  };

  const choiceRow = (row: number, fix: Fix) => {
    if (fix.choice === "text") {
      const go = () => run(row, fix, name);
      return (
        <div class="fix-choice" role="group" aria-label={fix.label}>
          <input
            class="input"
            type="text"
            value={name}
            maxLength={16}
            placeholder="Name, up to 16 characters"
            aria-label="Name"
            data-share-edit="problem-fix-name"
            autoFocus
            onInput={(e) => {
              setName((e.currentTarget as HTMLInputElement).value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") go();
            }}
          />
          <Button small onClick={go}>
            Apply
          </Button>
        </div>
      );
    }
    const choices = fix.choice === "system" ? systemChoices(img) : listChoices(img);
    if (!choices.length) {
      return (
        <div class="fix-choice muted" role="note">
          There is no system to assign to. Add one on the Trunking tab.
        </div>
      );
    }
    return (
      <div class="fix-choice" role="group" aria-label={fix.choice === "system" ? "Choose a system" : "Choose a scan list"}>
        {choices.map((c) => (
          <Button key={String(c.value)} small onClick={() => run(row, fix, c.value)}>
            {c.label}
          </Button>
        ))}
      </div>
    );
  };

  return (
    <>
      <header>
        <div class="grow">
          <h2>Problems</h2>
          <p>Checks on the image you have open. Warnings do not stop you saving. A fix is one step in Undo.</p>
        </div>
      </header>
      {done ? (
        <div class="banner" role="status">
          <div class="body">{done}</div>
          <Button
            small
            onClick={() => {
              store.undo();
              setDone(null);
              setOpen(null);
            }}
          >
            Undo
          </Button>
          <button type="button" class="close" aria-label="Dismiss" onClick={() => setDone(null)}>
            ×
          </button>
        </div>
      ) : null}
      {props.problems.length === 0 ? (
        <div class="banner" role="status">
          <div class="body">No problems found.</div>
        </div>
      ) : (
        <ul class="problem-list">
          {props.problems.map((p, i) => {
            const fixes = p.fixes ?? [];
            return (
              <li key={i}>
                <Pill kind={p.severity === "error" ? "error" : p.severity === "warning" ? "warn" : "info"}>{p.severity === "error" ? "Error" : p.severity === "warning" ? "Warning" : "Info"}</Pill>
                <span class="area muted">{AREAS[p.area]}</span>
                <span>{p.message}</span>
                <span class="fixes">
                  {fixes.map((f, fi) => (
                    <Button key={fi} small variant={f.secondary ? "ghost" : undefined} aria-expanded={f.choice ? open?.row === i && open.fix === fi : undefined} onClick={() => press(i, fi, f)}>
                      {f.choice ? `${f.label}…` : f.label}
                    </Button>
                  ))}
                  <Button small variant={fixes.length ? "ghost" : undefined} onClick={() => props.go(p.area)}>
                    Show
                  </Button>
                  {p.order && props.goScanOrder ? (
                    <Button small variant="ghost" title="See this on the Scan order view of the Scanlist mapping tab" onClick={() => props.goScanOrder!(p.order!)}>
                      Scan order
                    </Button>
                  ) : null}
                </span>
                {open?.row === i && fixes[open.fix] ? choiceRow(i, fixes[open.fix]!) : null}
                {error?.row === i ? (
                  <div class="fix-error error" role="alert">
                    {error.message}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
