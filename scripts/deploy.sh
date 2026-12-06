#!/bin/sh
set -eu

package_dir=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd -P)
pi_cmd=${PI_DEV_WORKFLOW_PI:-pi}
usage() {
  printf '%s\n' 'Usage: deploy.sh [--local] [--approve] install|doctor|uninstall|update OLD_DIR|rollback CURRENT_DIR'
  printf '%s\n' 'Run update or rollback from the package version you want to activate.'
  exit 2
}

scope=
approval=
while [ "$#" -gt 0 ]; do
  case "$1" in
    --local) scope=--local; shift ;;
    --approve) approval=--approve; shift ;;
    *) break ;;
  esac
done
[ -z "$approval" ] || [ -n "$scope" ] || usage
action=${1:-}
case "$action" in
  install|uninstall|doctor) [ "$#" -eq 1 ] || usage ;;
  update|rollback) [ "$#" -eq 2 ] || usage ;;
  *) usage ;;
esac

invoke() {
  command_name=$1
  source=$2
  set -- "$command_name" "$source"
  if [ -n "$scope" ]; then set -- "$@" --local; fi
  if [ -n "$approval" ]; then set -- "$@" --approve; fi
  "$pi_cmd" "$@"

}

case "$action" in
  doctor)
    "$pi_cmd" --version
    "$pi_cmd" list
    node --version
    node --check "$package_dir/extensions/index.ts"
    printf '%s\n' 'In Pi, run /workflow-doctor and /dev --dry-run <task>.'
    ;;
  install) invoke install "$package_dir" ;;
  uninstall) invoke remove "$package_dir" ;;
  update|rollback)
    old_dir=$(CDPATH='' cd -- "$2" && pwd -P)
    [ "$old_dir" != "$package_dir" ] || usage
    [ -f "$old_dir/package.json" ] || usage
    invoke remove "$old_dir"
    if ! invoke install "$package_dir"; then
      printf '%s\n' 'Registration failed. Restoring the previous package.' >&2
      if ! invoke install "$old_dir"; then
        printf '%s\n' 'Previous registration could not be restored. Inspect pi list and reinstall the previous package.' >&2
      fi
      exit 1
    fi
    ;;
esac
