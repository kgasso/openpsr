// SPDX-License-Identifier: GPL-3.0-or-later
import type { Problem, TabId } from "../lib/problems";
import { Button, Pill } from "../../../shell/ui/kit";

const AREAS: Record<TabId, string> = {
  general: "General",
  scanlists: "Scan lists",
  weather: "Weather",
  advanced: "Advanced",
  conventional: "Conventional",
  search: "Search",
  sweepers: "Sweepers",
  listing: "Scanlist listing",
  trunking: "Trunking",
  problems: "Problems",
};

export function Problems(props: { problems: Problem[]; go: (t: TabId) => void }) {
  return (
    <>
      <header>
        <div class="grow">
          <h2>Problems</h2>
          <p>Checks on the image you have open. Warnings do not stop you saving.</p>
        </div>
      </header>
      {props.problems.length === 0 ? (
        <div class="banner" role="status">
          <div class="body">No problems found.</div>
        </div>
      ) : (
        <ul class="problem-list">
          {props.problems.map((p, i) => (
            <li key={i}>
              <Pill kind={p.severity === "error" ? "error" : p.severity === "warning" ? "warn" : "info"}>{p.severity === "error" ? "Error" : p.severity === "warning" ? "Warning" : "Note"}</Pill>
              <span class="area muted">{AREAS[p.area]}</span>
              <span>{p.message}</span>
              <Button small onClick={() => props.go(p.area)}>
                Show
              </Button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
