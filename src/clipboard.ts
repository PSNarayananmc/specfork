import { spawnSync } from "node:child_process";

function tryCommand(cmd: string, args: string[], text: string): boolean {
  try {
    const result = spawnSync(cmd, args, {
      input: text,
      stdio: ["pipe", "ignore", "ignore"],
      timeout: 1500,
    });
    return !result.error && result.status === 0;
  } catch {
    return false;
  }
}

export function copyToClipboard(text: string): boolean {
  if (!text) return false;

  const platform = process.platform;
  if (platform === "darwin") {
    return tryCommand("pbcopy", [], text);
  }
  if (platform === "win32") {
    return tryCommand("clip", [], text);
  }
  if (platform === "linux") {
    if (process.env.WAYLAND_DISPLAY && tryCommand("wl-copy", [], text)) {
      return true;
    }
    if (process.env.DISPLAY) {
      if (tryCommand("xclip", ["-selection", "clipboard"], text)) return true;
      if (tryCommand("xsel", ["--clipboard", "--input"], text)) return true;
    }
    return false;
  }
  return false;
}
