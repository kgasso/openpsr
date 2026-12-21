// SPDX-License-Identifier: GPL-3.0-or-later
import { Button, Modal } from "../../../shell/ui/kit";

/** The keys of the channels table's spreadsheet mode, grouped by what they do. */
const GROUPS: { title: string; keys: [string, string][] }[] = [
  {
    title: "Moving",
    keys: [
      ["Arrow keys", "Move between cells"],
      ["Shift+Up, Shift+Down", "Select several rows of a column"],
      ["Tab, Shift+Tab", "Next or previous cell; at the end of a row it goes to the next row"],
    ],
  },
  {
    title: "Editing",
    keys: [
      ["Enter, F2, double-click", "Edit the cell"],
      ["Any character", "Start editing with that character (a number starts the scan lists)"],
      ["Space", "Open the editor of a Lists, Flags or Alert cell"],
      ["Enter, Tab", "Save, then edit the cell below or beside it (Shift reverses the direction)"],
      ["Esc", "Cancel the edit; the cell stays selected"],
      ["Delete, Backspace", "Empty the cell (or set it to its default)"],
    ],
  },
  {
    title: "Blocks",
    keys: [
      ["Ctrl+C, Ctrl+V", "Copy and paste cells, also to and from a spreadsheet"],
      ["Ctrl+D", "Fill down: copy the cell above (or the first selected cell) over the rest, replacing what is there"],
      ["Ctrl+Z, Ctrl+Y", "Undo and redo; each edit, paste or fill is one step"],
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
  return (
    <Modal title="Keyboard shortcuts" size="narrow" onClose={props.onClose} footer={<Button onClick={props.onClose}>Close</Button>}>
      <p class="muted small">Spreadsheet mode of the channels table. Press ? in the table to open this again.</p>
      {GROUPS.map((g) => (
        <section class="section" key={g.title}>
          <h3>{g.title}</h3>
          <table class="keys">
            <tbody>
              {g.keys.map(([k, what]) => (
                <tr key={k}>
                  <th scope="row">
                    <kbd>{k}</kbd>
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
