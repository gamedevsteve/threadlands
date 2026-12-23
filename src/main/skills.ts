/**
 * Threadlands — the Guildhall's skills room: every skill a governor can use.
 *
 * Read-only. It reads the same folders Claude Code reads skills from and
 * changes nothing, so nothing here can stop a settlement from starting.
 *
 *   - yours:        ~/.claude/skills/<name>/SKILL.md
 *   - your account: ~/.claude/skills/synced/<id>/<name>/SKILL.md, used as
 *                   `anthropic-skills:<name>`. There can be more than one synced
 *                   copy (one per account you have signed in with); the newest wins.
 *   - a project:    <settlement folder>/.claude/skills/<name>/SKILL.md, for that
 *                   settlement's governor only.
 *
 * Claude Code's own built-in skills are not on disk, so they are not listed.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Settlement } from "../shared/types.js";

export interface SkillInfo {
  /** What you type after the slash, e.g. "rebuild-live-site" or "anthropic-skills:pdf". */
  name: string;
  description: string;
  /** An optional extra "when to use" field some skills carry. */
  whenToUse: string | null;
  /** Can you run it by typing /name? */
  typed: boolean;
  /** Does the governor pick it up by itself when a request matches? */
  auto: boolean;
  argumentHint: string | null;
  source: "yours" | "account" | "project";
  /** For project skills: which settlement(s) it belongs to. */
  settlements: string[];
  path: string;
}

/** The handful of frontmatter fields a skill uses. Plain, folded (>) and literal (|) values. */
function frontmatter(text: string): Record<string, string> {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const out: Record<string, string> = {};
  const lines = m[1]!.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i]!.match(/^([A-Za-z_-]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1]!;
    let value = kv[2]!.trim();
    if (value === ">" || value === "|" || value === ">-" || value === "|-" || value === "") {
      const block: string[] = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1]!)) block.push(lines[++i]!.trim());
      value = block.join(value.startsWith("|") ? "\n" : " ");
    } else if (/^["']/.test(value)) {
      value = value.slice(1, value.endsWith(value[0]!) ? -1 : undefined);
    }
    out[key] = value;
  }
  return out;
}

function readSkill(path: string, fallbackName: string, prefix: string, source: SkillInfo["source"]): SkillInfo | null {
  try {
    const fm = frontmatter(readFileSync(path, "utf8"));
    const yes = (v?: string) => v === "true" || v === "yes";
    const no = (v?: string) => v === "false" || v === "no";
    return {
      name: prefix + (fm.name || fallbackName),
      description: fm.description ?? "",
      whenToUse: fm.when_to_use || fm["when-to-use"] || null,
      typed: !no(fm["user-invocable"]),
      auto: !yes(fm["disable-model-invocation"]),
      argumentHint: fm["argument-hint"] || null,
      source,
      settlements: [],
      path,
    };
  } catch {
    return null;
  }
}

/** The folders inside a folder, skipping hidden ones and files. Never throws. */
function folders(dir: string): string[] {
  try {
    return readdirSync(dir).filter((n) => {
      if (n.startsWith(".")) return false;
      try {
        return statSync(join(dir, n)).isDirectory();
      } catch {
        return false;
      }
    });
  } catch {
    return [];
  }
}

/** Every <dir>/<name>/SKILL.md under a folder. */
function skillsIn(dir: string, prefix: string, source: SkillInfo["source"], skip: string[] = []): SkillInfo[] {
  const out: SkillInfo[] = [];
  for (const name of folders(dir)) {
    if (skip.includes(name)) continue;
    const file = join(dir, name, "SKILL.md");
    if (!existsSync(file)) continue;
    const s = readSkill(file, name, prefix, source);
    if (s) out.push(s);
  }
  return out;
}

export function listSkills(settlements: Settlement[]): SkillInfo[] {
  const root = join(homedir(), ".claude", "skills");
  const yours = skillsIn(root, "", "yours", ["synced"]);

  // Account skills: the newest synced copy of each name.
  const account = new Map<string, { at: number; skill: SkillInfo }>();
  const synced = join(root, "synced");
  {
    for (const id of folders(synced)) {
      const dir = join(synced, id);
      let at = 0;
      try {
        at = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")).lastUpdated ?? statSync(dir).mtimeMs;
      } catch {
        at = 0;
      }
      for (const s of skillsIn(dir, "anthropic-skills:", "account")) {
        const had = account.get(s.name);
        if (!had || had.at < at) account.set(s.name, { at, skill: s });
      }
    }
  }

  // Project skills, merged when several settlements share a folder.
  const project = new Map<string, SkillInfo>();
  for (const st of settlements) {
    for (const s of skillsIn(join(st.cwd, ".claude", "skills"), "", "project")) {
      const had = project.get(s.path);
      if (had) had.settlements.push(st.name);
      else project.set(s.path, { ...s, settlements: [st.name] });
    }
  }

  const byName = (a: SkillInfo, b: SkillInfo) => a.name.localeCompare(b.name);
  return [
    ...yours.sort(byName),
    ...[...account.values()].map((x) => x.skill).sort(byName),
    ...[...project.values()].sort(byName),
  ];
}
