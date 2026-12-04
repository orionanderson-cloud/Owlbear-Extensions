// End-of-turn dialog: offers to take Marked! labels off the token whose turn just ended.
import OBR from "./vendor/obr-sdk.js";
import { readSettings, marksOn, MARK_KEPT_KEY } from "./state.js";

const MODAL_ID = "ringbearer-activations/marks";
const $ = (id) => document.getElementById(id);
const tokenId = new URL(location.href).searchParams.get("token");
let marks = [];

const close = () => OBR.modal.close(MODAL_ID).catch(() => {});

function setStatus(text, kind = "") {
  $("status").textContent = text;
  $("status").className = kind;
}

/** Take the ticked labels off, and flag the unticked ones so they aren't asked about again. */
async function finish(removeIds, keepIds) {
  for (const b of document.querySelectorAll("button")) b.disabled = true;
  try {
    if (keepIds.length) {
      await OBR.scene.items.updateItems(keepIds, (drafts) => {
        for (const d of drafts) d.metadata[MARK_KEPT_KEY] = true;
      });
    }
    // Deleting the label's PATH also deletes its text and counter (they're attached to it).
    if (removeIds.length) await OBR.scene.items.deleteItems(removeIds);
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
    box.checked = true;
    label.append(box, m.name);
    li.appendChild(label);
    list.appendChild(li);
  }

  const ids = (checked) => [...list.querySelectorAll("input")]
    .filter((b) => b.checked === checked).flatMap((b) => marks[Number(b.dataset.index)].ids);
  $("remove").onclick = () => finish(ids(true), ids(false));
  $("skip").onclick = close;
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  $("remove").focus();
});
