// SPDX-License-Identifier: GPL-3.0-or-later
/** The Go to box (Ctrl+K): type a name, frequency or talkgroup ID, then jump to that row in its tab. */
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ScannerImage } from "@openpsr/core/psr500";
import { Modal } from "../../../shell/ui/kit";
import { findTargets, goItems, type GoHit } from "../lib/goto";

export function GoToDialog(props: { img: ScannerImage; onPick: (hit: GoHit) => void; onClose: () => void }) {
  const items = useMemo(() => goItems(props.img), [props.img]);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const { hits, total } = useMemo(() => findTargets(items, query), [items, query]);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [at, hits]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (hits.length) setAt((n) => (n + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const hit = hits[at];
      if (hit) props.onPick(hit);
    }
  };

  return (
    <Modal title="Go to" onClose={props.onClose}>
      <input
        class="input"
        type="text"
        role="combobox"
        aria-label="Name, frequency or talkgroup ID"
        aria-expanded={hits.length > 0}
        aria-controls="goto-list"
        aria-activedescendant={hits[at] ? `goto-${at}` : undefined}
        placeholder="Name, frequency in MHz, or talkgroup ID"
        autocomplete="off"
        value={query}
        onInput={(e) => (setQuery(e.currentTarget.value), setAt(0))}
        onKeyDown={onKeyDown}
      />
      <div class="goto-list" id="goto-list" role="listbox" aria-label="Matches" ref={list}>
        {hits.map((hit, i) => (
          <button type="button" key={`${hit.kind}:${hit.index}`} id={`goto-${i}`} class="goto-item" role="option" aria-selected={i === at} tabIndex={-1} onMouseMove={() => setAt(i)} onClick={() => props.onPick(hit)}>
            <span class="name">{hit.label}</span>
            <span class="muted small">{hit.detail}</span>
          </button>
        ))}
      </div>
      <p class="muted small" role="status">
        {!query.trim() ? "Arrow keys choose a match, Enter goes to it, Esc closes." : total === 0 ? "Nothing matches." : total > hits.length ? `${hits.length} of ${total} shown. Type more to narrow it.` : `${total} match${total === 1 ? "" : "es"}.`}
      </p>
    </Modal>
  );
}
