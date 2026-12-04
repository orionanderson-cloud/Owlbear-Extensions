import OBR from "./vendor/obr-sdk.js";
import {
  SETTINGS_KEY, SIDE_LABEL, readState, readSettings, remaining, nextSide, roundOver,
  startTurn, endTurn, refundActivation, spendActivation, setMax, setSide, setFirst,
  nextRound, resetCombat, removeEntry, emptyState, endedTurn, marksOn, DEFAULT_TICK_MARKS, DEFAULT_SKIP_MARKS,
} from "./state.js";
import { update, addItems, isToken } from "./store.js";

const $ = (id) => document.getElementById(id);
let isGM = false;
let editing = false;
let state = emptyState();
let items = new Map();
let confirmClear = null;
let settings = readSettings(null);
const MARKS_MODAL = "ringbearer-activations/marks";

function setStatus(text, kind = "") {
  $("status").textContent = text;
  $("status").className = kind;
}

const nameOf = (item) => (item?.text?.plainText || item?.name || "Unnamed token").trim();
const canAct = (entry) => isGM || entry.side === "pc";

/** Apply an action to the shared state; the change listener redraws. */
async function act(fn) {
  try {
    let before = null;
    state = await update((s) => { before = s; return fn(s); });
    render();
    const ended = endedTurn(before, state);
    if (ended) await askAboutMarks(ended);
  } catch (err) {
    setStatus(String(err?.message ?? err), "err");
  }
}

/** A turn just ended in this browser: if the token wears Marked! labels, ask whether to take them off. */
async function askAboutMarks(tokenId) {
  if (!settings.askMarks) return;
  const all = await OBR.scene.items.getItems();
  const count = marksOn(all, tokenId, settings.skipMarks).length;
  if (count === 0) return;
  const url = new URL("marks.html", import.meta.url);
  url.searchParams.set("token", tokenId);
  let width = 360, height = Math.min(420, 150 + 34 * count);
  try {
    width = Math.min(width, (await OBR.viewport.getWidth()) - 16);
    height = Math.min(height, (await OBR.viewport.getHeight()) - 40);
  } catch { /* defaults */ }
  await OBR.modal.open({ id: MARKS_MODAL, url: url.href, width, height });
}

function button(label, onClick, opts = {}) {
  const b = document.createElement("button");
  b.textContent = label;
  if (opts.title) b.title = opts.title;
  if (opts.className) b.className = opts.className;
  b.disabled = !!opts.disabled;
  b.onclick = onClick;
  return b;
}

function pips(entry) {
  const box = document.createElement("div");
  box.className = "pips";
  box.title = `${remaining(entry)} of ${entry.max} activation${entry.max === 1 ? "" : "s"} left`;
  if (entry.max === 0) {
    const p = document.createElement("span");
    p.className = "pip none";
    box.appendChild(p);
  }
  for (let i = 0; i < entry.max; i++) {
    const p = document.createElement("span");
    p.className = "pip" + (i < remaining(entry) ? " full" : "");
    box.appendChild(p);
  }
  return box;
}

function row(entry, up) {
  const item = items.get(entry.id);
  const li = document.createElement("li");
  const active = state.active === entry.id;
  li.className = "entry" + (active ? " active" : "") + (remaining(entry) === 0 && !active ? " spent" : "") + (up ? " up" : "");

  const img = document.createElement("img");
  img.className = "thumb";
  img.alt = "";
  if (item?.image?.url) img.src = item.image.url;
  li.appendChild(img);

  const name = document.createElement("div");
  name.className = "name";
  name.textContent = nameOf(item);
  name.title = "Select this token";
  if (item?.visible === false) {
    const tag = document.createElement("span");
    tag.className = "hiddenTag";
    tag.textContent = "(hidden)";
    name.appendChild(tag);
  }
  name.onclick = () => OBR.player.select([entry.id]).catch(() => {});
  li.appendChild(name);

  li.appendChild(pips(entry));

  const btns = document.createElement("div");
  btns.className = "btns";
  const allowed = canAct(entry);
  if (active) {
    btns.appendChild(button("End turn", () => act(endTurn), { className: "primary", disabled: !allowed }));
  } else {
    btns.appendChild(button("Start", () => act((s) => startTurn(s, entry.id)), {
      className: up && remaining(entry) > 0 ? "primary" : "",
      disabled: !allowed || remaining(entry) === 0,
      title: "Start this character's turn (uses one activation)",
    }));
  }
  btns.appendChild(button("↶", () => act((s) => refundActivation(s, entry.id)), {
    disabled: !allowed || entry.used === 0,
    title: "Undo: give one activation back",
  }));
  li.appendChild(btns);

  if (editing && isGM) {
    const edit = document.createElement("div");
    edit.className = "edit";
    edit.append(
      "Turns/round",
      button("−", () => act((s) => setMax(s, entry.id, entry.max - 1)), { disabled: entry.max === 0, title: "One fewer activation per round" }),
      button("+", () => act((s) => setMax(s, entry.id, entry.max + 1)), { disabled: entry.max >= 9, title: "One more activation per round" }),
      button("Spend", () => act((s) => spendActivation(s, entry.id)), { disabled: remaining(entry) === 0, title: "Use up an activation without taking a turn" }),
      button("⇄", () => act((s) => setSide(s, entry.id, entry.side === "pc" ? "npc" : "pc")), { title: entry.side === "pc" ? "Move to Enemies" : "Move to PCs" }),
      button("✕", () => act((s) => removeEntry(s, entry.id)), { className: "danger", title: "Remove from the tracker" }),
    );
    li.appendChild(edit);
  }
  return li;
}

function render() {
  const next = nextSide(state);
  $("round").textContent = state.round;

  const pill = $("next");
  if (state.entries.length === 0) {
    pill.hidden = true;
  } else {
    pill.hidden = false;
    pill.className = "pill " + (next ?? "");
    pill.textContent = next ? `Next: ${SIDE_LABEL[next]}` : state.active ? "Last turn" : "Round over";
    // Who goes first can be swapped until the first turn of the round has ended.
    pill.disabled = !isGM || state.lastSide !== null;
  }

  const active = state.entries.find((e) => e.id === state.active);
  $("activeBar").hidden = !active || (!isGM && items.get(active.id)?.visible === false);
  if (active) {
    $("activeName").textContent = nameOf(items.get(active.id));
    $("activeEnd").disabled = !canAct(active);
    $("activeUndo").disabled = !canAct(active);
  }

  const over = roundOver(state);
  $("roundDone").hidden = !over || !isGM;
  $("nextRoundNo").textContent = state.round + 1;
  $("newRound").hidden = !isGM || over;

  for (const section of document.querySelectorAll("section[data-side]")) {
    const side = section.dataset.side;
    const list = section.querySelector("ul");
    list.innerHTML = "";
    const entries = state.entries.filter((e) => e.side === side && (isGM || items.get(e.id)?.visible !== false));
    for (const e of entries) list.appendChild(row(e, next === side));
    const left = entries.reduce((n, e) => n + remaining(e), 0);
    const total = entries.reduce((n, e) => n + e.max, 0);
    section.querySelector(".count").textContent = entries.length ? `${left}/${total} activations left` : "";
    section.hidden = entries.length === 0;
  }

  const empty = $("empty");
  empty.hidden = state.entries.length > 0;
  empty.textContent = isGM
    ? "No one in the fight yet. Select tokens and click Add selected tokens, add every character token, or right-click tokens > Add to Activations."
    : "The GM hasn't added anyone yet.";

  $("gmTools").hidden = !isGM;
  $("editPanel").hidden = !editing;
  $("editBtn").hidden = !isGM;
  $("editBtn").classList.toggle("on", editing);
}

async function loadItems(list) {
  items = new Map((list ?? (await OBR.scene.items.getItems())).map((i) => [i.id, i]));
}

async function refreshAll() {
  if (!(await OBR.scene.isReady())) {
    state = emptyState(); items = new Map();
    render();
    $("empty").textContent = "Open a scene to track activations.";
    return;
  }
  state = readState(await OBR.scene.getMetadata());
  await loadItems();
  render();
}

OBR.onReady(async () => {
  try {
    const theme = await OBR.theme.getTheme();
    document.documentElement.dataset.mode = theme.mode;
    OBR.theme.onChange((t) => { document.documentElement.dataset.mode = t.mode; });
  } catch { /* cosmetic */ }

  isGM = (await OBR.player.getRole()) === "GM";
  OBR.player.onChange((p) => { const gm = p.role === "GM"; if (gm !== isGM) { isGM = gm; render(); } });

  settings = readSettings(await OBR.room.getMetadata());
  const showSettings = () => {
    $("mark").value = settings.mark;
    $("refresh").checked = settings.refreshReactions;
    $("askMarks").checked = settings.askMarks;
    $("tickMarks").value = settings.tickMarks;
    $("skipMarks").value = settings.skipMarks;
    $("tickMarks").disabled = $("skipMarks").disabled = !settings.askMarks;
  };
  showSettings();
  OBR.room.onMetadataChange((md) => { settings = readSettings(md); if (!["tickMarks", "skipMarks"].includes(document.activeElement?.id)) showSettings(); });
  const saveSettings = () => OBR.room.setMetadata({
    [SETTINGS_KEY]: {
      mark: $("mark").value,
      refreshReactions: $("refresh").checked,
      askMarks: $("askMarks").checked,
      tickMarks: $("tickMarks").value.trim(),
      skipMarks: $("skipMarks").value.trim(),
    },
  }).then(() => setStatus("Settings saved.", "ok")).catch((e) => setStatus(String(e?.message ?? e), "err"));
  $("mark").onchange = saveSettings;
  $("refresh").onchange = saveSettings;
  $("askMarks").onchange = () => { $("tickMarks").disabled = $("skipMarks").disabled = !$("askMarks").checked; saveSettings(); };
  $("tickMarks").onchange = saveSettings;
  $("skipMarks").onchange = saveSettings;
  $("tickMarks").placeholder = DEFAULT_TICK_MARKS;
  $("skipMarks").placeholder = DEFAULT_SKIP_MARKS;

  OBR.scene.onMetadataChange((md) => { state = readState(md); render(); });
  OBR.scene.items.onChange((list) => { loadItems(list); render(); });
  OBR.scene.onReadyChange(() => refreshAll());
  await refreshAll();

  $("activeEnd").onclick = () => act(endTurn);
  $("activeUndo").onclick = () => act((s) => refundActivation(s, s.active));
  $("next").onclick = () => act((s) => setFirst(s, nextSide(s) === "pc" ? "npc" : "pc"));
  const newRound = () => act(nextRound).then(() => setStatus(`Round ${state.round}. Everyone has their activations back.`, "ok"));
  $("newRound").onclick = newRound;
  $("roundDoneBtn").onclick = newRound;
  $("editBtn").onclick = () => { editing = !editing; render(); };

  $("addSelected").onclick = async () => {
    const ids = (await OBR.player.getSelection()) ?? [];
    const picked = [...items.values()].filter((i) => ids.includes(i.id) && isToken(i));
    if (!picked.length) { setStatus("Select some character tokens on the map first.", "err"); return; }
    const before = state.entries.length;
    state = await addItems(picked);
    render();
    setStatus(`Added ${state.entries.length - before}.`, "ok");
  };
  $("addAll").onclick = async () => {
    const picked = [...items.values()].filter((i) => i.layer === "CHARACTER");
    const before = state.entries.length;
    state = await addItems(picked);
    render();
    setStatus(state.entries.length > before ? `Added ${state.entries.length - before}.` : "No new character tokens to add.", "ok");
  };
  $("resetRound").onclick = () => act(resetCombat).then(() => setStatus("Back to round 1, everyone ready.", "ok"));
  $("clear").onclick = () => {
    if (!confirmClear) {
      $("clear").textContent = "Click again to remove everyone";
      confirmClear = setTimeout(() => { confirmClear = null; $("clear").textContent = "Remove everyone"; }, 3000);
      return;
    }
    clearTimeout(confirmClear); confirmClear = null;
    $("clear").textContent = "Remove everyone";
    act(() => ({ ...emptyState(), first: state.first })).then(() => setStatus("List cleared.", "ok"));
  };
});
