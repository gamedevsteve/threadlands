/**
 * The only bridge. The renderer gets these functions and nothing else — no
 * require, no SDK, no filesystem.
 */
import { contextBridge, ipcRenderer } from "electron";
import type { Settlement } from "../shared/types.js";

contextBridge.exposeInMainWorld("keep", {
  getRealm: () => ipcRenderer.invoke("getRealm"),
  found: (input: unknown) => ipcRenderer.invoke("found", input),
  raze: (id: string) => ipcRenderer.invoke("raze", id),
  move: (id: string, hex: { q: number; r: number }) => ipcRenderer.invoke("move", id, hex),
  send: (id: string, text: string) => ipcRenderer.invoke("send", id, text),
  listSkills: () => ipcRenderer.invoke("listSkills"),
  openSkill: (path: string) => ipcRenderer.invoke("openSkill", path),
  attachImage: (id: string, name: string, type: string, bytes: Uint8Array) =>
    ipcRenderer.invoke("attachImage", id, name, type, bytes),
  answerFlag: (id: string, answer: boolean | string) => ipcRenderer.invoke("answerFlag", id, answer),
  interrupt: (id: string) => ipcRenderer.invoke("interrupt", id),
  openTerminal: (id: string) => ipcRenderer.invoke("openTerminal", id),
  openExternal: (url: string) => ipcRenderer.invoke("openExternal", url),
  testNotification: () => ipcRenderer.invoke("testNotification"),
  getAvatar: () => ipcRenderer.invoke("getAvatar"),
  setAvatar: () => ipcRenderer.invoke("setAvatar"),
  clearAvatar: () => ipcRenderer.invoke("clearAvatar"),
  pickFolder: (startIn?: string | null) => ipcRenderer.invoke("pickFolder", startIn),
  toggleMaximize: () => ipcRenderer.invoke("toggleMaximize"),
  onWindowState: (cb: (big: boolean) => void) =>
    ipcRenderer.on("windowState", (_e, big: boolean) => cb(big)),
  budgets: () => ipcRenderer.invoke("budgets"),
  models: () => ipcRenderer.invoke("models"),
  setModel: (id: string, model: string | null) => ipcRenderer.invoke("setModel", id, model),
  setBudget: (id: string, usd: number | null) => ipcRenderer.invoke("setBudget", id, usd),
  setPermissionMode: (id: string, mode: string | null) =>
    ipcRenderer.invoke("setPermissionMode", id, mode),
  setArt: (id: string, art: string) => ipcRenderer.invoke("setArt", id, art),
  onModels: (cb: (m: unknown[]) => void) => ipcRenderer.on("models", (_e, m: unknown[]) => cb(m)),
  saveDefaults: (d: unknown) => ipcRenderer.invoke("saveDefaults", d),
  onSettlement: (cb: (s: Settlement) => void) =>
    ipcRenderer.on("settlement", (_e, s: Settlement) => cb(s)),
  onRemoved: (cb: (id: string) => void) => ipcRenderer.on("removed", (_e, id: string) => cb(id)),
  onBudgets: (cb: (b: unknown[]) => void) => ipcRenderer.on("budgets", (_e, b: unknown[]) => cb(b)),
  getBoard: () => ipcRenderer.invoke("getBoard"),
  boardOp: (op: unknown) => ipcRenderer.invoke("boardOp", op),
  onBoard: (cb: (b: unknown) => void) => ipcRenderer.on("board", (_e, b: unknown) => cb(b)),
  getRookery: () => ipcRenderer.invoke("getRookery"),
  rookeryOp: (op: unknown) => ipcRenderer.invoke("rookeryOp", op),
  importPlan: (id: string) => ipcRenderer.invoke("importPlan", id),
  saveLetter: (id: string, format: string, replies: boolean) => ipcRenderer.invoke("saveLetter", id, format, replies),
  shareLetter: (id: string, format: string, replies: boolean) => ipcRenderer.invoke("shareLetter", id, format, replies),
  makePlain: (id: string, replies: boolean) => ipcRenderer.invoke("makePlain", id, replies),
  onRookery: (cb: (r: unknown) => void) => ipcRenderer.on("rookery", (_e, r: unknown) => cb(r)),
  wardenSend: (text: string) => ipcRenderer.invoke("wardenSend", text),
  wardenAnswerFlag: (answer: boolean | string) => ipcRenderer.invoke("wardenAnswerFlag", answer),
  wardenInterrupt: () => ipcRenderer.invoke("wardenInterrupt"),
  wardenSetModel: (model: string | null) => ipcRenderer.invoke("wardenSetModel", model),
  wardenSetBudget: (usd: number | null) => ipcRenderer.invoke("wardenSetBudget", usd),
  onFocusBoard: (cb: () => void) => ipcRenderer.on("focusBoard", () => cb()),
  getGuild: () => ipcRenderer.invoke("getGuild"),
  artisanSend: (text: string) => ipcRenderer.invoke("artisanSend", text),
  artisanAnswerFlag: (answer: boolean | string) => ipcRenderer.invoke("artisanAnswerFlag", answer),
  artisanInterrupt: () => ipcRenderer.invoke("artisanInterrupt"),
  artisanSetModel: (model: string | null) => ipcRenderer.invoke("artisanSetModel", model),
  artisanSetBudget: (usd: number | null) => ipcRenderer.invoke("artisanSetBudget", usd),
  onGuild: (cb: (g: unknown) => void) => ipcRenderer.on("guild", (_e, g: unknown) => cb(g)),
  onSkills: (cb: (s: unknown[]) => void) => ipcRenderer.on("skills", (_e, s: unknown[]) => cb(s)),
  onFocusGuild: (cb: () => void) => ipcRenderer.on("focusGuild", () => cb()),
  getCouncils: () => ipcRenderer.invoke("getCouncils"),
  councilOp: (op: unknown) => ipcRenderer.invoke("councilOp", op),
  onCouncils: (cb: (c: unknown) => void) => ipcRenderer.on("councils", (_e, c: unknown) => cb(c)),
  onFocusCouncil: (cb: (colonyId: string) => void) =>
    ipcRenderer.on("focusCouncil", (_e, id: string) => cb(id)),
  refoundAsFork: (id: string) => ipcRenderer.invoke("refoundAsFork", id),
  onFocusSettlement: (cb: (id: string) => void) =>
    ipcRenderer.on("focusSettlement", (_e, id: string) => cb(id)),
});
