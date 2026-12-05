// SPDX-License-Identifier: GPL-3.0-or-later
import { imageFromFileBytes } from "@openpsr/core/psr500";
import { render } from "preact";
import { App } from "./App";
import { store } from "./shell/lib/useStore";
import { startOfflineSupport } from "./shell/pwa";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/components.css";
import "./styles/remote.css";

render(<App />, document.getElementById("root")!);
startOfflineSupport();

// Dev-only hook so the page can be driven from the console or an automated browser.
if (import.meta.env.DEV) {
  (window as unknown as { openpsr: unknown }).openpsr = {
    store,
    open: (bytes: Uint8Array, label = "test.bin") => store.load(imageFromFileBytes(bytes), label),
  };
}
