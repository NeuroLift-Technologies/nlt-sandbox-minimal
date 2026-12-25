import { copyFileSync, mkdirSync } from "node:fs";

mkdirSync(".terminal-assets", { recursive: true });
for (const [source, target] of [
  ["xterm/lib/xterm.mjs", "xterm.mjs"],
  ["xterm/css/xterm.css", "xterm.css"],
  ["addon-fit/lib/addon-fit.mjs", "addon-fit.mjs"],
  ["xterm/LICENSE", "xterm-license.txt"],
  ["addon-fit/LICENSE", "addon-fit-license.txt"],
]) {
  copyFileSync("node_modules/@xterm/" + source, ".terminal-assets/" + target);
}
copyFileSync("src/terminal.js", ".terminal-assets/terminal.js");
