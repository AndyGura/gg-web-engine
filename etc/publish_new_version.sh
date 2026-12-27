#!/bin/bash
set -e
set -o pipefail
pushd "$(dirname "$0")"
pushd ..

# Portable in-place sed: BSD sed (macOS, for anyone running this by hand) requires an explicit
# backup-suffix argument to -i; GNU sed (the release_action.yml runner) doesn't accept the split
# -i .bak form — `-i.bak` + cleanup works identically on both.
sedi() {
  sed -i.bak "$1" "$2" && rm -f "$2.bak"
}

libs=(
  "three"
  "ammo"
  "rapier2d"
  "rapier3d"
  "pixi"
  "matter"
  "audio"
  "multiplayer"
  "mobile-controls"
)

upgrade() {
    pushd ./packages/$1
    sedi 's/"version": "[0-9.]*",/"version": "'$2'",/' package.json
    sedi 's/"@gg-web-engine\/core": "[0-9.]*",/"@gg-web-engine\/core": "'$2'",/' package.json
    # --workspaces=false: install as a standalone project against the just-published registry
    # version of @gg-web-engine/core (this is the sanity check that the published tarball actually
    # works), not the local packages/core via the packages/* workspace. It also keeps these
    # parallel installs from racing on the shared root package-lock.json/node_modules.
    rm -rf node_modules/ package-lock.json dist/
    npm i --workspaces=false
    npm run prettier-format
    npm run build
    popd
}

wait_package_publish() {
    local package_name="$1"
    local desired_version="$2"
    local timeout_seconds=900
    echo Waiting $package_name@$desired_version to be available before continuation
    start_time=$(date +%s)
    while true; do
        # A brand-new package's first-ever publish hasn't been indexed yet, so `npm view` 404s
        # (nonzero exit) instead of returning an old version like an already-published package
        # would. With `set -e` a bare failing command here would kill the whole script instead of
        # retrying, so swallow the failure and treat it as just another "not yet available" tick.
        current_version=$(npm view "$package_name" version --force 2>/dev/null || echo "")
        end_time=$(date +%s)
        elapsed_time=$((end_time - start_time))
        if [ "$current_version" = "$desired_version" ]; then
            return
        else
          echo "$current_version != $desired_version"
        fi
        if [ $elapsed_time -ge $timeout_seconds ]; then
            echo "NPM package was not fully published after 15 minutes"
            exit 1
        fi
        sleep 30
    done
}

pushd ./packages/core
sedi 's/"version": "[0-9.]*",/"version": "'$1'",/' package.json
# --workspaces=false: see the comment in upgrade() above — keep this a standalone install/build,
# not resolved through the packages/* workspace. Each step is its own statement (not `&&`-joined)
# for the same reason as upgrade() below — a failure in `npm i`/`prettier-format` must not fall
# through to `npm publish` on a stale/missing dist.
rm -rf node_modules/ package-lock.json dist/
npm i --workspaces=false
npm run prettier-format
npm run build
npm publish --access public

echo sleeping 30s...
sleep 30
wait_package_publish "@gg-web-engine/core" $1
popd

pids=()
for ix in ${!libs[*]}
do
  upgrade ${libs[$ix]} $1 &
  pids+=($!)
done
for pid in "${pids[@]}"; do
  if ! wait $pid; then
    echo "Error: A background process failed."
    exit 1
  fi
done

for ix in ${!libs[*]}
do
  pushd ./packages/${libs[$ix]}
  npm publish --access public
  popd
done

echo sleeping 30s...
sleep 30
for ix in ${!libs[*]}
do
  wait_package_publish "@gg-web-engine/${libs[$ix]}" $1
done

# examples and starter templates pin the peer dependencies (firebase, rxjs) they share with the
# engine packages to the packages' own pins: one still on an older pin fails to install against
# packages whose peer moved on. Run from the repository root.
sync_peer_pins() {
  node - "$1" <<'NODE'
const fs = require('fs');
const file = process.argv[2];
const text = fs.readFileSync(file, 'utf8');
const deps = JSON.parse(text).dependencies ?? {};
let out = text;
for (const lib of fs.readdirSync('packages')) {
  const peers = JSON.parse(fs.readFileSync(`packages/${lib}/package.json`, 'utf8')).peerDependencies ?? {};
  for (const [name, version] of Object.entries(peers)) {
    if (name.startsWith('@gg-web-engine/') || !(name in deps)) continue;
    out = out.replace(new RegExp(`("${name.replace(/[/.]/g, '\\$&')}": )"[^"]*"`), `$1"${version}"`);
  }
}
fs.writeFileSync(file, out);
NODE
}
echo NPM packages published, re-linking examples...
examples=($(node -p "require('./examples/examples.json').examples.map(e => e.dir).join(' ')"))
upgrade_example() {
    sync_peer_pins ./examples/$1/package.json
    pushd ./examples/$1
    sedi 's/"@gg-web-engine\/core": "[0-9.]*",/"@gg-web-engine\/core": "'$2'",/' package.json
    for ix in ${!libs[*]}
    do
      sedi 's/"@gg-web-engine\/'${libs[$ix]}'": "[0-9.]*",/"@gg-web-engine\/'${libs[$ix]}'": "'$2'",/' package.json
    done
    rm -rf node_modules/ package-lock.json dist/
    npm i
    popd
}
example_pids=()
for ix in ${!examples[*]}
do
  upgrade_example ${examples[$ix]} $1 &
  example_pids+=($!)
done
for pid in "${example_pids[@]}"; do
  if ! wait $pid; then
    echo "Error: A background process failed."
    exit 1
  fi
done
# starter templates pin the engine version too, plus the peer pins (see sync_peer_pins). They commit
# no lockfile: each one is installed and built against the just-published packages as a check, then
# cleaned up again.
upgrade_template() {
    sedi 's/"@gg-web-engine\/core": "[0-9.]*",/"@gg-web-engine\/core": "'$2'",/' $1package.json
    for ix in ${!libs[*]}
    do
      sedi 's/"@gg-web-engine\/'${libs[$ix]}'": "[0-9.]*",/"@gg-web-engine\/'${libs[$ix]}'": "'$2'",/' $1package.json
    done
    sync_peer_pins $1package.json
    pushd $1
    rm -rf node_modules/ package-lock.json dist/
    npm i
    npm run build
    rm -rf node_modules/ package-lock.json dist/
    popd
}
template_pids=()
for template in ./templates/*/
do
  upgrade_template $template $1 &
  template_pids+=($!)
done
for pid in "${template_pids[@]}"; do
  if ! wait $pid; then
    echo "Error: A background process failed."
    exit 1
  fi
done
# the gallery's StackBlitz links open the examples at the release tag
sedi 's/"version": "[0-9.]*",/"version": "'$1'",/' ./examples/examples.json

echo "Reminder: "
echo "1) double-check readme code example"
echo "2) build examples, smoke-test them (documentation/scripts/capture-banners.mjs --check), deploy them"
echo "3) check stackblitz of all examples"
