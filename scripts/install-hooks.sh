#!/bin/sh
# Install a git pre-push hook that scans exactly what is being pushed (every
# commit, file version, message and identity in the pushed range, and an
# annotated tag's own name, tagger and message: a tag ref passes the tag
# object's id, which the check reads) with the pre-publish check, so private
# data cannot leave this computer by a push of a branch, a tag, --all or --mirror.
# Optional; run it once by hand: sh scripts/install-hooks.sh
set -e
root=$(git rev-parse --show-toplevel)
hooks=$(git rev-parse --git-path hooks)
case "$hooks" in /*) ;; *) hooks="$root/$hooks" ;; esac
mkdir -p "$hooks"
hook="$hooks/pre-push"
if [ -e "$hook" ] && ! grep -q 'scripts/check.mjs' "$hook"; then
  echo "install-hooks: $hook exists and is not ours: leaving it alone" >&2
  exit 1
fi
cat > "$hook" <<'HOOK'
#!/bin/sh
# installed by scripts/install-hooks.sh: block the push if the pushed commits hold private data
cd "$(git rev-parse --show-toplevel)" || exit 1
export GIT_NO_REPLACE_OBJECTS=1 GIT_GRAFT_FILE=/dev/null/no-grafts   # replace refs and grafts must not hide what is pushed
zero=0000000000000000000000000000000000000000
status=0
while read -r local_ref local_sha remote_ref remote_sha; do
  [ "$local_sha" = "$zero" ] && continue          # a deleted branch pushes nothing
  if [ "$remote_sha" = "$zero" ]; then
    node scripts/check.mjs --repo --ref "$local_sha" || status=1     # new branch: everything it reaches
  else
    node scripts/check.mjs --repo --range "$remote_sha..$local_sha" || status=1
  fi
done
exit $status
HOOK
chmod +x "$hook"
echo "install-hooks: pre-push hook installed at $hook"
