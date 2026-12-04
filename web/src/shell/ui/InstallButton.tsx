// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useState } from "preact/hooks";
import { installer } from "../pwa";
import { Button, Icon, toast } from "./kit";

/** Shown in the header while the browser offers to install the app; nothing otherwise. */
export function InstallButton() {
  const [available, set] = useState(installer.available);
  useEffect(() => {
    set(installer.available);
    return installer.subscribe(() => set(installer.available));
  }, []);
  if (!available) return null;
  return (
    <Button
      small
      variant="primary"
      icon={Icon.install()}
      title="Install OpenPSR as an app that also works offline"
      onClick={() => void installer.install().catch((e: Error) => toast(`Could not open the install dialog: ${e.message}`, "error"))}
    >
      <span>
        Install<span class="label-long"> app</span>
      </span>
    </Button>
  );
}
