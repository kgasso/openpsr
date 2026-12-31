// SPDX-License-Identifier: GPL-3.0-or-later
import { keyLabel, onMac } from "../../../shell/lib/keys";
import { Button, Modal } from "../../../shell/ui/kit";

/**
 * The keys of the spreadsheet mode of the channels, talkgroup, search, sweeper and system tables, grouped by what they do. Each is the keys for most computers
 * (`Mod` is Ctrl, `Enter` is Enter), then, where a Mac differs by more than those words, what to show there.
 */
type Row = [keys: string, what: string, mac?: string];
const GROUPS: { title: string; keys: Row[] }[] = [
  {
    title: "Moving",
    keys: [
      ["Arrow keys", "Move between cells"],
      ["Shift+Up, Shift+Down", "Select several rows of a column"],
      ["Tab, Shift+Tab", "Next or previous cell; at the end of a row it goes to the next row"],
      ["Esc", "Leave the cells: Tab then goes to the headings and row buttons, Shift+Tab to the toolbar; an arrow key goes back"],
    ],
  },
  {
    title: "Editing",
    keys: [
      ["Enter, F2, double-click", "Edit the cell", "Enter, Fn+F2, double-click"],
      ["Any character", "Start editing with that character (a number starts the scan lists)"],
      ["Space", "Open the editor of a Lists, Flags or Alert cell"],
      ["Enter, Tab", "Save, then edit the cell below or beside it (Shift reverses the direction)"],
      ["Enter on the bottom row", "Save, then start a blank new row (not in the systems table); it is added once you type in it"],
      ["Esc while editing", "Cancel the edit; the cell stays selected"],
      ["Delete, Backspace", "Empty the cell (or set it to its default)", "delete, Fn+delete"],
    ],
  },
  {
    title: "Blocks",
    keys: [
      ["Mod+C, Mod+V", "Copy and paste cells, also to and from a spreadsheet"],
      ["Mod+D", "Fill down: copy the cell above (or the first selected cell) over the rest, replacing what is there"],
      ["Mod+Z, Mod+Y", "Undo and redo; each edit, paste or fill is one step", "Mod+Z, Shift+Mod+Z"],
    ],
  },
  {
    title: "In the scan lists box",
    keys: [
      ["1-5 8 fav", "Sets exactly these lists"],
      ["+7, -3, -1-4", "Adds or removes lists, leaving the rest"],
    ],
  },
];

export function SheetShortcuts(props: { onClose: () => void }) {
  const mac = onMac();
  return (
    <Modal title="Keyboard shortcuts" size="narrow" onClose={props.onClose} footer={<Button onClick={props.onClose}>Close</Button>}>
      <p class="muted small">Spreadsheet mode of the channels, talkgroup, search, sweeper and system tables. Press ? in the table to open this again.</p>
      {GROUPS.map((g) => (
        <section class="section" key={g.title}>
          <h3>{g.title}</h3>
          <table class="keys">
            <tbody>
              {g.keys.map(([k, what, macKeys]) => (
                <tr key={k}>
                  <th scope="row">
                    <kbd>{keyLabel(mac && macKeys ? macKeys : k, mac)}</kbd>
                  </th>
                  <td>{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </Modal>
  );
}
