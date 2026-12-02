// Keys and defaults shared by the background script and the popover.
export const ID = "ringbearer-auras";
export const CONFIG_KEY = `${ID}/config`; // token metadata: { size: "auto" | number, auras: [aura] }
export const AURA_KEY = `${ID}/aura`;     // aura item metadata: { token, aura }
export const BASE = "https://orionanderson-cloud.github.io/Owlbear-Extensions/lancer-auras/";

// aura: { id, name, range, color, opacity, style: "fill" | "outline" | "dashed" | "bubble" | "smoke", gmOnly: boolean }
export const COLORS = ["#2f7cff", "#e53935", "#43a047", "#fdd835", "#8e24aa", "#fb8c00", "#00acc1", "#ec407a", "#ffffff", "#9e9e9e", "#a1887f"];
export const SIZES = [0.5, 1, 2, 3, 4];

export function newAura(n = 0) {
  return {
    id: Math.random().toString(36).slice(2, 10),
    name: "",
    range: 2,
    color: COLORS[n % COLORS.length],
    opacity: 0.25,
    style: "fill",
    gmOnly: false,
  };
}

export function readConfig(item) {
  const c = item?.metadata?.[CONFIG_KEY];
  return {
    size: c?.size ?? "auto",
    auras: Array.isArray(c?.auras) ? c.auras : [],
    showSpace: c?.showSpace, // undefined = on for Size 2+ when the token has auras
  };
}

/** A token's on-map width in hexes (scene dpi = one hex across). */
export function widthInHexes(item, sceneDpi) {
  if (!item?.image?.width || !item?.grid?.dpi || !sceneDpi) return 1;
  return (item.image.width * (sceneDpi / item.grid.dpi) * Math.abs(item.scale?.x ?? 1)) / sceneDpi;
}
