/**
 * Threadlands — images dropped or pasted into a settlement's chat.
 *
 * The governor's conversation takes text, so an image goes to it as a file: it
 * is saved in `.threadlands/attachments/` inside the settlement's own folder,
 * and the message names the path. The governor opens it with its Read tool,
 * which shows it the image, and needs no permission to read inside its folder.
 *
 * `.threadlands/` is kept out of git (see `ignoreDrafts`), so a screenshot is
 * never committed with the work.
 */
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { extname, join } from "node:path";
import { ignoreDrafts } from "./rookerytools.js";

export const ATTACHMENTS = ".threadlands/attachments";

/** What the Read tool can show as an image. */
const KINDS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};
const MAX_BYTES = 20_000_000;

/** Save one image in the settlement's folder. Returns its path, relative to the folder. */
export function saveAttachment(cwd: string, name: string, type: string, bytes: Uint8Array): string {
  const fromName = extname(name).slice(1).toLowerCase().replace("jpeg", "jpg");
  const ext = KINDS[type] ?? (Object.values(KINDS).includes(fromName) ? fromName : null);
  if (!ext) throw new Error(`${name || "That file"} is not an image the governor can read (PNG, JPEG, GIF or WebP).`);
  if (bytes.byteLength > MAX_BYTES) throw new Error(`${name || "That image"} is too big (over 20 MB).`);
  if (!existsSync(cwd)) throw new Error(`The settlement's folder is missing: ${cwd}`);

  ignoreDrafts(cwd);
  const dir = join(cwd, ATTACHMENTS);
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const slug =
    name
      .replace(/\.[^.]+$/, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "image";
  let file = `${stamp}-${slug}.${ext}`;
  for (let i = 2; existsSync(join(dir, file)); i++) file = `${stamp}-${slug}-${i}.${ext}`;
  writeFileSync(join(dir, file), bytes);
  return `${ATTACHMENTS}/${file}`;
}
