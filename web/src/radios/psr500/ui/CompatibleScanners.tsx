// SPDX-License-Identifier: GPL-3.0-or-later
import { PSR500 } from "@openpsr/core/psr500";

/** The family's scanners by brand, for information only: nothing is chosen. */
const SCANNERS: ReadonlyArray<readonly [brand: string, models: readonly string[]]> = [
  ["GRE", ["PSR-500", "PSR-500C", "PSR-600", "PSR-600C"]],
  ["RadioShack", ["PRO-106", "PRO-197", "PRO-651", "PRO-652"]],
  ["Whistler", ["WS1040", "WS1065"]],
];

export function CompatibleScanners() {
  return (
    <div class="compatible">
      <h3>Compatible scanners</h3>
      <dl>
        {SCANNERS.map(([brand, models]) => (
          <div key={brand}>
            <dt>{brand}</dt>
            <dd>
              {models.map((model, i) => (
                <span key={model}>
                  <span class="model">
                    {model}
                    {PSR500.validatedOn.includes(`${brand} ${model}`) ? (
                      <>
                        <span class="mark" aria-hidden="true"> ✓</span>
                        <span class="sr-only"> (validated)</span>
                      </>
                    ) : null}
                    {i < models.length - 1 ? "," : ""}
                  </span>{" "}
                </span>
              ))}
            </dd>
          </div>
        ))}
      </dl>
      <p class="small">
        <span class="mark" aria-hidden="true">✓</span> Validated. The others are expected to work but have not been tried.
      </p>
    </div>
  );
}
