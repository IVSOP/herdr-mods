// Git branch operations for Source Control actions.
export async function currentBranch(git) {
  let ref = null,
    sha = null;
  try {
    ref = (await git(["symbolic-ref", "--quiet", "HEAD"])).trim();
  } catch {}
  try {
    sha = (await git(["rev-parse", "--verify", "HEAD"])).trim();
  } catch {}
  return { ref, name: ref?.startsWith("refs/heads/") ? ref.slice(11) : null, sha };
}
export async function branchTarget(git, name) {
  const config = async (key) => {
    try {
      return (await git(["config", "--get", key])).trim();
    } catch {
      return null;
    }
  };
  const remote = await config(`branch.${name}.remote`),
    merge = await config(`branch.${name}.merge`);
  if (Boolean(remote) !== Boolean(merge))
    throw new Error("The branch upstream is incomplete. Configure it before continuing.");
  if (merge && !merge.startsWith("refs/heads/")) throw new Error("The upstream must be a branch.");
  return remote
    ? { remote, ref: merge, label: remote === "." ? merge.slice(11) : `${remote}/${merge.slice(11)}` }
    : null;
}
async function checkedTarget(git, expected, action) {
  const current = await currentBranch(git),
    name = typeof expected === "string" ? expected : expected?.name;
  if (!current.name) throw new Error(`Check out a branch before ${action}.`);
  if (current.name !== name) throw new Error("The current branch changed. Refresh source control before continuing.");
  const target = await branchTarget(git, current.name);
  if (typeof expected === "object" && (target?.label ?? null) !== (expected?.upstream ?? null))
    throw new Error("The upstream changed. Refresh source control before continuing.");
  return { current, target };
}
export async function pushCurrent(git, expected) {
  const { current, target } = await checkedTarget(git, expected, "pushing");
  if (!current.sha) throw new Error("Create a commit before publishing this branch.");
  await git([
    "push",
    "--no-follow-tags",
    "--recurse-submodules=no",
    ...(!target ? ["--set-upstream"] : []),
    "--",
    target?.remote ?? "origin",
    `${current.ref}:${target?.ref ?? current.ref}`,
  ]);
}
export async function pullCurrent(git, expected) {
  const { target } = await checkedTarget(git, expected, "pulling");
  if (!target) throw new Error("Set an upstream branch before pulling.");
  await git(["pull", "--ff-only", "--no-rebase", "--no-autostash", "--", target.remote, target.ref]);
}
