# Sourced by the database shell scripts. Anything not clearly local counts as remote.
db_is_local() {
  local url="$1" authority hostport host
  [ -z "${PGHOSTADDR:-}${PGSERVICE:-}" ] || return 1
  case "$url" in *[?\&]host=*|*[?\&]hostaddr=*|*[?\&]service=*|*\?*%*) return 1;; esac
  [[ $url =~ ^postgres(ql)?://([^/?#]*) ]] || return 1
  authority=${BASH_REMATCH[2]}; hostport=${authority##*@}
  [[ $hostport != *,* ]] || return 1
  if [[ $hostport == \[* ]]; then host="${hostport%%]*}]"; else host=${hostport%%:*}; fi
  case "$host" in localhost|127.0.0.1|'[::1]') return 0;; *) return 1;; esac
}
require_db_environment() {
  db_is_local "$1" && return 0
  [ "${NODE_ENV:-}" = production ] && return 0
  echo "Refusing: this database is not on this machine. Set NODE_ENV=production if that is intended." >&2
  exit 2
}
