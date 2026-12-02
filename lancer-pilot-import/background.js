import OBR from "./vendor/obr-sdk.js";
import { ID, BUILD_KEY, openSheet, loadPilots, loadOptions, matchToken, applyPlan, tokenName } from "./common.js";

const icon = new URL("icon.svg", import.meta.url).href;
const TOKEN = [
  { key: "layer", value: "CHARACTER", coordinator: "||" },
  { key: "layer", value: "MOUNT" },
];

OBR.onReady(() => {
  // Right-click a token that has a build -> "Mech sheet"
  OBR.contextMenu.create({
    id: `${ID}/sheet-menu`,
    icons: [{
      icon,
      label: "Mech sheet",
      filter: { max: 1, every: [...TOKEN, { key: ["metadata", BUILD_KEY], value: undefined, operator: "!=" }] },
    }],
    onClick(context) {
      const item = context.items[0];
      if (item) openSheet(OBR, item.id);
    },
  });

  // Right-click tokens -> apply the pilot/mech with the same name
  OBR.contextMenu.create({
    id: `${ID}/apply-menu`,
    icons: [{ icon, label: "Apply Comp/Con build", filter: { every: TOKEN } }],
    async onClick(context) {
      const pilots = loadPilots();
      if (!Object.keys(pilots).length) {
        OBR.notification.show("No pilots loaded yet. Open Lancer Pilot Import in the top-left menu and load a Comp/Con export.", "WARNING");
        return;
      }
      const plan = [], missed = [];
      for (const item of context.items) {
        const m = matchToken(pilots, item);
        if (m) plan.push({ itemId: item.id, pilot: m.pilot, mechId: m.mechId });
        else missed.push(tokenName(item) || "(unnamed)");
      }
      try {
        await applyPlan(OBR, plan, loadOptions());
        if (missed.length) OBR.notification.show(`Updated ${plan.length}. No pilot or mech named: ${[...new Set(missed)].join(", ")}`, "WARNING");
        else OBR.notification.show(`Applied ${plan.length} build${plan.length === 1 ? "" : "s"}.`, "SUCCESS");
      } catch (err) {
        console.error(err);
        OBR.notification.show(`Pilot import failed: ${err?.message ?? err}`, "ERROR");
      }
    },
  });
});
