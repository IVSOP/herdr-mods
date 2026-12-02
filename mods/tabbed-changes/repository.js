import { exec, shared, setShared } from "herdr";
import { READ, WRITE, tidy } from "./git.js";
import { ReadCache } from "./read-cache.js";
export const REPOSITORY_EVENT = "tabbed-changes.repository-changed";
const reads = new ReadCache();
export const invalidateReads = () => reads.invalidate();
export function invalidateRepository(source) {
  invalidateReads();
  setShared(REPOSITORY_EVENT, { root: source.root, on: source.on ?? null, version: `${Date.now()}-${Math.random()}` });
}
export function readGit(source, args) {
  const event = shared(REPOSITORY_EVENT);
  const version = event?.root === source.root && (event.on ?? null) === (source.on ?? null) ? event.version : null;
  const key = JSON.stringify([source.root, source.on ?? null, version, args]);
  return reads.read(key, () => exec("git", [...READ, ...args], { cwd: source.root, on: source.on ?? null }));
}
export function writeGit({ root, on }) {
  return async (args, env = []) => {
    const r = env.length
      ? await exec("env", [...env, "git", ...WRITE, ...args], { cwd: root, on })
      : await exec("git", [...WRITE, ...args], { cwd: root, on });
    if (r.code !== 0) throw new Error(tidy(r.stderr || r.stdout) || `git ${args[0]} failed`);
    return r;
  };
}
