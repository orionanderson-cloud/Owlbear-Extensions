// Keys and constants shared by the background script and the popover.
export const ID = "ringbearer-los";
export const HEX_KEY = `${ID}/hexes`;        // scene metadata: [[x, y], ...] centres of blocking cells
export const SETTINGS_KEY = `${ID}/settings`; // scene metadata: { walls, pinch }
export const BLOCK_KEY = `${ID}/blocks`;      // item metadata: true when the item blocks line of sight
export const LINE_CHANNEL = `${ID}/line`;     // broadcast: a player's current line
export const SHARE_KEY = `${ID}/share`;       // localStorage: "off" to keep my lines to myself
export const DEFAULT_SETTINGS = { walls: true, pinch: true };
export const COLORS = {
  clear: "#3fd47a",
  blocked: "#ff4d4d",
  warn: "#ffb347",
  cell: "#ffffff",
};
