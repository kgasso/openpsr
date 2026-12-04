// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The known choices for a SAME entry (stored as plain text for the
 * event code and as bits 1-3 of the entry's flag byte for the alert). A stored value outside these lists
 * is still shown and kept as it is.
 */

/** SAME event codes, in list order. `***` means every message. */
export const SAME_EVENTS: ReadonlyArray<readonly [code: string, label: string]> = [
  ["***", "All Messages"],
  ["BZW", "Blizzard Warning"],
  ["CFA", "Coastal Flood Watch"],
  ["CFW", "Coastal Flood Warning"],
  ["DSW", "Dust Storm Warning"],
  ["FFA", "Flash Flood Watch"],
  ["FFW", "Flash Flood Warning"],
  ["FFS", "Flash Flood Statement"],
  ["FLA", "Flood Watch"],
  ["FLW", "Flood Warning"],
  ["FLS", "Flood Statement"],
  ["HWA", "High Wind Watch"],
  ["HWW", "High Wind Warning"],
  ["HUA", "Hurricane Watch"],
  ["HUW", "Hurricane Warning"],
  ["HLS", "Hurricane Statement"],
  ["SVA", "Severe Thunderstorm Watch"],
  ["SVR", "Severe Thunderstorm Warning"],
  ["SVS", "Severe Weather Statement"],
  ["SMW", "Special Marine Warning"],
  ["SPS", "Special Weather Statement"],
  ["TOA", "Tornado Watch"],
  ["TOR", "Tornado Warning"],
  ["TRA", "Tropical Storm Watch"],
  ["TRW", "Tropical Storm Warning"],
  ["TSA", "Tsunami Watch"],
  ["TSW", "Tsunami Warning"],
  ["WSA", "Winter Storm Watch"],
  ["WSW", "Winter Storm Warning"],
  ["EAN", "Emergency Action Notification"],
  ["EAT", "Emergency Action Termination"],
  ["NIC", "National Information Center"],
  ["AVA", "Avalanche Watch"],
  ["AVW", "Avalanche Warning"],
  ["CAE", "Child Abduction Emergency"],
  ["CDW", "Civil Danger Warning"],
  ["CEM", "Civil Emergency Message"],
  ["EQW", "Earthquake Warning"],
  ["EVI", "Evacuation Immediate"],
  ["FRW", "Fire Warning"],
  ["HMW", "Hazardous Materials Warning"],
  ["LEW", "Law Enforcement Warning"],
  ["LAE", "Local Area Emergency"],
  ["TOE", "911 Telephone Outage Emergency"],
  ["NUW", "Nuclear Power Plant Warning"],
  ["RHW", "Radiological Hazard Warning"],
  ["SPW", "Shelter in Place Warning"],
  ["VOW", "Volcano Warning"],
  ["ADR", "Administrative Message"],
  ["NPT", "National Periodic Test"],
  ["NMN", "Network Message Notification"],
  ["DMO", "Practice/Demo Warning"],
  ["RMT", "Required Monthly Test"],
  ["RWT", "Required Weekly Test"],
];

/** SAME alert types: the value is the number stored in bits 1-3 of the flag byte. */
export const SAME_ALERTS = ["None", "Default", "Siren 1", "Siren 2", "Siren 3", "Siren 4"] as const;

export const sameAlertName = (alert: number): string => SAME_ALERTS[alert] ?? `#${alert}`;

/** Options for the event code select, plus the entry's current code when it is not in the known list. */
export function eventOptions(current: string): { value: string; label: string }[] {
  const out = SAME_EVENTS.map(([code, label]) => ({ value: code, label: `${label} (${code})` }));
  if (!SAME_EVENTS.some(([code]) => code === current)) out.push({ value: current, label: `${current || "(blank)"} (not in the known list)` });
  return out;
}

/** Options for the alert select, plus the current value when it is beyond Siren 4. */
export function alertOptions(current: number): { value: number; label: string }[] {
  const out: { value: number; label: string }[] = SAME_ALERTS.map((label, value) => ({ value, label }));
  if (current >= SAME_ALERTS.length) out.push({ value: current, label: `#${current} (not in the known list)` });
  return out;
}
