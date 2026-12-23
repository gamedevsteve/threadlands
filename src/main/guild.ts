/**
 * The Guildhall: the guild artisan's conversation, in guild.json beside the
 * realm and the board.
 *
 * Kept out of realm.json for the same reason the board is: nothing said in the
 * Guildhall can then cost a settlement its session id. Written atomically.
 *
 * The skills themselves are not in here. They are files in `~/.claude/skills`,
 * which is the artisan's folder and the only place it can write — see
 * `skillsWall` in artisan.ts. This file holds one thing: who the artisan is
 * and what has been said to it.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { skillsRoot } from "./skills.js";
import type { Artisan, Guild } from "../shared/types.js";

/** Transcripts are capped on disk; the SDK's own session history is the archive. */
const CHAT_KEPT_ON_DISK = 200;

/**
 * The artisan, before it has ever been spoken to.
 *
 * `id` is a fixed word rather than a uuid, like the warden's: there is exactly
 * one artisan, the renderer refers to it by name, and it must never read as a
 * settlement.
 */
function freshArtisan(cwd: string): Artisan {
  return {
    id: "artisan",
    name: "The guild artisan",
    cwd,
    model: null,
    state: "idle",
    sessionId: null,
    flag: null,
    chat: [],
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    costUsd: 0,
    maxBudgetUsd: null,
    windowSpentUsd: 0,
    windowResetsAt: null,
    lastActiveAt: Date.now(),
    error: null,
  };
}

export class GuildStore {
  private readonly file: string;
  /** The artisan's folder: your skills, and nothing else it can reach. */
  readonly skillsDir: string;
  guild: Guild;

  /**
   * `skillsDir` is injectable so a spike can run the real artisan against a
   * scratch folder. The app always passes the real one.
   */
  constructor(dir: string, skillsDir: string = skillsRoot()) {
    this.file = join(dir, "guild.json");
    this.skillsDir = skillsDir;
    // The folder has to exist before a session can have it as its cwd, and on
    // a machine that has never had a skill of its own it does not.
    mkdirSync(this.skillsDir, { recursive: true });
    this.guild = { artisan: freshArtisan(this.skillsDir) };
    this.load();
  }

  private load(): void {
    if (!existsSync(this.file)) return;
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8")) as Partial<Guild>;
      this.guild = { artisan: { ...freshArtisan(this.skillsDir), ...(raw.artisan ?? {}) } };
      const a = this.guild.artisan;
      // Nothing is running at boot: a live state on disk is always a lie.
      a.id = "artisan";
      a.cwd = this.skillsDir;
      a.state = a.sessionId ? "dormant" : "idle";
      a.flag = null;
    } catch (e) {
      // One that will not parse is kept aside rather than overwritten.
      console.error(`[guild] could not read guild.json, starting fresh: ${e}`);
      try { renameSync(this.file, `${this.file}.unreadable-${Date.now()}`); } catch { /* best effort */ }
    }
  }

  save(): void {
    const onDisk: Guild = {
      artisan: { ...this.guild.artisan, chat: this.guild.artisan.chat.slice(-CHAT_KEPT_ON_DISK) },
    };
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(onDisk, null, 2));
    renameSync(tmp, this.file);
  }
}
