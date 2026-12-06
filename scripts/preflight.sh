#!/bin/sh
# Refuses a push that would move a package's content without moving its version, or that carries a lock
# `npm ci` cannot install.
#
# npm does not publish a version twice, so a forgotten bump does not publish wrong code: it leaves npm on
# the old tarball while the repository shows the new sources — silently, until someone reports a bug that
# was already fixed. This is the only gate left, and it runs by hand because the workflow sees the commit
# only after it is already on main.
#
#   scripts/preflight.sh        exit 1 and name the packages to bump
#   scripts/preflight.sh --allow   push anyway, for a change that does not move the package
set -eu

ALLOW=""
for arg in "$@"; do
	case "$arg" in
	--allow) ALLOW="yes" ;;
	*) echo "unknown option: $arg" >&2; exit 2 ;;
	esac
done

root=$(git rev-parse --show-toplevel)
cd "$root"

git fetch -q origin main 2>/dev/null || true
base=origin/main
git rev-parse --verify -q "$base" >/dev/null || { echo "no $base to compare against" >&2; exit 1; }

[ -z "$(git status --porcelain)" ] || {
	echo "uncommitted changes: they would not travel with the push" >&2
	exit 1
}

# The workflow's first step is `npm ci`, which stops dead on a lock that does not satisfy it: an install
# run with a flag that prunes peers leaves exactly that, and the run only says so after the push.
npm ci --dry-run --no-audit --no-fund >/dev/null 2>&1 || {
	echo "the lock does not satisfy npm ci: run npm install here, then commit the lock" >&2
	exit 1
}

changed=$(git diff --name-only --no-renames "$base"...HEAD)

blocked=""
exempt=""
for dir in plugins/*/; do
	plugin=$(basename "$dir")
	name=$(node -p "require('./${dir}package.json').name")
	case "$name" in @rizal72/*) ;; *) continue ;; esac
	printf '%s\n' "$changed" | grep -q "^plugins/$plugin/" || continue
	version=$(node -p "require('./${dir}package.json').version")
	shipped=$(
		git show "$base:plugins/$plugin/package.json" 2>/dev/null |
			node -e 'let s="";process.stdin.on("data",(d)=>(s+=d)).on("end",()=>{try{console.log(JSON.parse(s).version||"")}catch{console.log("")}})'
	)
	[ "$shipped" != "$version" ] && continue
	# An allowlist, not "anything that is not TypeScript": a manifest, a build config or an asset can still
	# change what ships, while a README or a test at the package root changes neither. Those travel with the
	# next version of that package and need no decision now. The `rune/` folder is the same kind of thing: the
	# `files` whitelist never packs it, so it moves nothing npm holds (docs/rune-plugins.md).
	shipping=$(printf '%s\n' "$changed" |
		grep -E "^plugins/$plugin/" |
		grep -vE "^plugins/$plugin/(rune/.*|[^/]+\.(md|test\.ts|test\.tsx))$" |
		head -1)
	if [ -z "$shipping" ]; then
		exempt="$exempt $plugin@$version"
		continue
	fi
	blocked="$blocked $plugin@$version"
done

if [ -n "$blocked" ]; then
	if [ "$ALLOW" = yes ]; then
		echo "warning: content without a version bump:$blocked — pushed anyway, npm stays where it is" >&2
		exit 0
	fi
	echo "the content moved but the version did not:" >&2
	for entry in $blocked; do
		echo "  $entry" >&2
		echo "    scripts/release.sh patch ${entry%@*}" >&2
	done
	exit 1
fi

for entry in $exempt; do
	echo "exempt, it changes nothing that runs: $entry"
done
echo "preflight ok: every changed package carries a new version, or changes nothing that runs"
