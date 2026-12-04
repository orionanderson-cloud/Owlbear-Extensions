// End-of-turn dialog: offers to take Marked! labels off the token whose turn just ended.
import OBR from "./vendor/obr-sdk.js";
import { readSettings, marksOn, tickedByDefault } from "./state.js";

const MODAL_ID = "ringbearer-activations/marks";
const $ = (id) => document.getElementById(id);
const tokenId = new URL(location.href).searchParams.get("token");
let marks = [];

const close = () => OBR.modal.close(MODAL_ID).catch(() => {});

function setStatus(text, kind = "") {
  $("status").textContent = text;
  $("status").className = kind;
}

async function remove(ids) {
  if (!ids.length) return close();
  for (const b of document.querySelectorAll("button")) b.disabled = true;
  try {
    // Deleting the label's PATH also deletes its text and counter (they're attached to it).
    await OBR.scene.items.deleteItems(ids);
    close();
  } catch (err) {
    setStatus(`Couldn't remove: ${err?.message ?? err}`, "err");
    for (const b of document.querySelectorAll("button")) b.disabled = false;
  }
}

OBR.onReady(async () => {
  try {
    const theme = await OBR.theme.getTheme();
    document.documentElement.dataset.mode = theme.mode;
    document.documentElement.style.setProperty("--paper", theme.background?.paper ?? "");
  } catch { /* cosmetic */ }

  const settings = readSettings(await OBR.room.getMetadata());
  const items = await OBR.scene.items.getItems();
  const token = items.find((i) => i.id === tokenId);
  marks = marksOn(items, tokenId, settings.skipMarks);
  if (!token || marks.length === 0) return close();

  const name = (token.text?.plainText || token.name || "This character").trim();
  $("title").textContent = `${name}'s turn is over`;

  const list = $("marks");
  for (const [n, m] of marks.entries()) {
    const li = document.createElement("li");
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.dataset.index = String(n);
    box.checked = tickedByDefault(m.name, settings.tickMarks);
    label.append(box, m.name);
    li.appendChild(label);
    list.appendChild(li);
  }

  const ticked = () => [...list.querySelectorAll("input:checked")].flatMap((b) => marks[Number(b.dataset.index)].ids);
  $("remove").onclick = () => remove(ticked());
  $("all").onclick = () => remove(marks.flatMap((m) => m.ids));
  $("keep").onclick = close;
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  $("remove").focus();
});
