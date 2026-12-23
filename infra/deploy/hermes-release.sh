#!/usr/bin/env bash
# Runs on Hermes via deploy-hermes.sh. No in-place source deletion and no DB rollback.
set -euo pipefail
umask 077
[[ $# == 11 || $# == 13 ]] || { echo 'Invalid release arguments.' >&2; exit 2; }
ACTION=$1 DIR=$2 RELEASES_DIR=$3 CURRENT=$4 STATE=$5 BACKUPS=$6 SYSTEMD=$7 WORKER_CONFIG=$8 MIN_FREE_KB=$9
COMMIT=${10} ARCHIVE=${11}
ARTIFACT_DIGEST=${12:-} CONTROL_ARCHIVE=${13:-}
CONTROL_ROOT=''
CONTROL_DIR=''
fail() { echo "[!] $*" >&2; exit 1; }
for path in "$DIR" "$RELEASES_DIR" "$CURRENT" "$STATE" "$BACKUPS" "$SYSTEMD" "$WORKER_CONFIG"; do
  [[ "$path" =~ ^/[A-Za-z0-9_-]+(/[A-Za-z0-9_.-]+)*$ && "$path" != *'/..'* && "$path" != *'/.' ]] \
    || fail 'Deployment paths must be normalized absolute paths containing only safe path characters.'
done
[[ "$MIN_FREE_KB" =~ ^[1-9][0-9]*$ ]] || fail 'MIN_FREE_KB must be a positive integer.'
[[ "$CURRENT" != "$DIR" && "$RELEASES_DIR" != "$DIR" && "$STATE" != "$DIR" && "$BACKUPS" != "$DIR" ]] \
  || fail 'Release, pointer, state and backup paths must be separate from the legacy directory.'
[[ -d "$DIR" && -f "$DIR/.env.production" ]] || fail 'Stable legacy directory/configuration is missing.'
CONFIG="$DIR/.env.production"
WEB_OVERRIDE="$SYSTEMD/aistudy-web.service.d/50-aistudy-release.conf"
WORKER_GUARD="$SYSTEMD/aistudy-worker.service.d/90-aistudy-protocol-guard.conf"
WORKER_PROTOCOL='delivery-leases-v1'
INCOMPLETE="$STATE/activation-incomplete"
WORKER_REQUIRED=0
RECOVERY_REQUIRED=0
RECOVERY_TARGET=''
RECOVERY_STATE=''
WORKER_HELPER=''
RELEASE=''
TRANSITION=''
DEGRADED=0
FORWARD_ONLY=0
ACTIVATION_BEGUN=0
SUCCESS_REQUESTED=0
REPAIR_ADOPTED=0
FORWARD_GUARD="$STATE/migration-forward-only"
managed() {
  local session_target='' exact_target=''
  if [[ "$ACTION" == deploy || "$ACTION" == repair-pre-migration || "$ACTION" == complete-postmigration ]]; then session_target=$RELEASE; fi
  case "$1" in activate|success|query-success) exact_target=$(current_target) || return 1;; esac
  HERMES_TRANSITION="$TRANSITION" HERMES_RELEASE="$session_target" HERMES_TARGET="$exact_target" HERMES_WORKER_REQUIRED="$WORKER_REQUIRED" HERMES_STATE="$STATE" HERMES_CURRENT="$CURRENT" node "$HERMES_SUPERVISOR_HELPER" request "$1"
}
if [[ "$ACTION" != status && "$ACTION" != logs ]]; then
  [[ -n "${HERMES_SUPERVISOR_SOCKET:-}" && -f "${HERMES_SUPERVISOR_HELPER:-}" ]] || fail 'Managed supervisor entry is required.'
  managed ping || fail 'Managed supervisor identity could not be confirmed.'
fi

atomic_link() {
  local target=$1 link=$2 temporary="${2}.next.$$"
  if [[ -e "$temporary" || -L "$temporary" ]]; then echo 'Unexpected temporary pointer already exists.' >&2; return 1; fi
  ln -s -- "$target" "$temporary" || return 1
  if ! mv -Tf -- "$temporary" "$link"; then
    rm -f -- "$temporary" || echo 'Could not remove this attempt’s temporary pointer.' >&2
    return 1
  fi
  return 0
}
validate_target() {
  local target=$1
  # Retain the original managed root when new releases move to another disk,
  # so both preflight and rollback still recognize the previous application.
  [[ "$target" == "$DIR" || "$target" == "$RELEASES_DIR/"* || "$target" == "${DIR}-releases/"* ]] \
    || fail 'Release pointer escapes managed directories.'
  [[ -f "$target/apps/web/.next/standalone/apps/web/server.js" ]] || fail 'Release has no prepared standalone server.'
}
current_target() {
  [[ -L "$CURRENT" ]] || fail 'Current release pointer is missing or is not a symlink.'
  readlink -f -- "$CURRENT"
}
worker_required() {
  local marker intended
  if systemctl is-active --quiet aistudy-worker.service || systemctl is-enabled --quiet aistudy-worker.service; then printf 1; return; fi
  if [[ -L "$CURRENT" ]]; then
    marker=$(worker_pause_file "$(current_target)") || return 1
    if [[ ! -f "$marker" && -f "$WORKER_GUARD" ]]; then
      # A partial recovery may have restored CURRENT but not its unit. Preserve
      # the intent stored behind the still-active legacy guard in that case.
      marker=$(sed -n 's/^ConditionPathExists=!//p' "$WORKER_GUARD")
      [[ "$marker" == "$STATE/worker-pauses/"*.pause ]] || marker=''
    fi
    if [[ -f "$marker" ]]; then
      IFS= read -r intended < "$marker"
      if [[ "$intended" == 1 ]]; then printf 1; return; fi
    fi
  fi
  printf 0
}
begin_activation() {
  ACTIVATION_BEGUN=1
  printf '%s\n' "$TRANSITION" > "$INCOMPLETE.next.$$"
  mv -Tf -- "$INCOMPLETE.next.$$" "$INCOMPLETE"
}
report_incomplete() {
  echo 'INCOMPLETE: deployment/rollback activation did not complete; inspect the current pointer and service configuration before restarting.' >&2
}
lease_worker() {
  [[ -f "$1/.worker-protocol" ]] || return 1
  case "$(cat "$1/.worker-protocol")" in delivery-leases-v1|delivery-leases-study-v1|delivery-leases-study-v2) return 0 ;; *) return 1 ;; esac
}
study_release() {
  [[ -f "$1/.worker-protocol" ]] || return 1
  case "$(cat "$1/.worker-protocol")" in delivery-leases-study-v1|delivery-leases-study-v2) return 0 ;; *) return 1 ;; esac
}
study_v2_release() {
  [[ -f "$1/.worker-protocol" && "$(cat "$1/.worker-protocol")" == delivery-leases-study-v2 ]]
}
worker_pause_file() {
  local hash
  hash=$(printf '%s' "$1" | sha256sum) || return 1
  printf '%s/worker-pauses/%s.pause' "$STATE" "${hash%% *}"
}
worker_paused() {
  local marker
  marker=$(worker_pause_file "$1") || return 1
  [[ -f "$marker" ]]
}
reload_manager() {
  if [[ "$ACTION" == complete-postmigration ]]; then
    node --input-type=module -e 'const {systemctlCommand}=await import(process.argv[1]); if(!systemctlCommand(["daemon-reload"]).ok) process.exit(1)' "file://$CONTROL_DIR/hermes-writer-control.mjs"
  else systemctl daemon-reload; fi
}
install_worker_guard() {
  local marker temporary="$WORKER_GUARD.next.$$"
  marker=$(worker_pause_file "$1") || return 1
  mkdir -p -- "$(dirname -- "$WORKER_GUARD")" || return 1
  # This owned drop-in also blocks enabled services at boot and direct starts.
  # Other drop-ins are retained. Pause records survive configuration rollback.
  printf '[Unit]\nConditionPathExists=!%s\n' "$marker" > "$temporary" || return 1
  chmod 644 -- "$temporary" || return 1
  mv -Tf -- "$temporary" "$WORKER_GUARD" || return 1
  reload_manager || return 1
}
pause_worker() {
  local marker temporary
  marker=$(worker_pause_file "$1") || return 1
  temporary="$marker.next.$$"
  mkdir -p -- "$STATE/worker-pauses" || return 1
  chmod 700 -- "$STATE/worker-pauses" || return 1
  if [[ ! -f "$marker" ]]; then
    printf '%s\nTarget: %s\nTransition: %s\nReason: lease worker may have executed; reconcile interrupted work before legacy startup.\n' "$2" "$1" "$TRANSITION" > "$temporary" || return 1
    mv -Tf -- "$temporary" "$marker" || return 1
  fi
  return 0
}
report_worker_pause() {
  echo "DEGRADED: web restored; legacy worker remains stopped. Administrator reconciliation is required before removing $(worker_pause_file "$1")." >&2
}
restoration_worker_requirement() {
  local target=$1 required=$2 saved=$3
  if [[ -f "$saved/study-v2-app-start-attempted" ]] && ! study_v2_release "$target"; then
    echo 'Refusing recovery to an application without Study text-question and photo-recognition support after Study v2 startup; retain the compatible release and inspect the incomplete activation.' >&2
    return 1
  fi
  if [[ -f "$saved/study-app-start-attempted" ]] && ! study_release "$target"; then
    echo 'Refusing recovery to a pre-Study application after Study Web startup; retain the compatible release and inspect the incomplete activation.' >&2
    return 1
  fi
  if ! lease_worker "$target" && [[ -f "$saved/lease-worker-start-attempted" ]]; then
    pause_worker "$target" "$required" || return 1
  fi
  if worker_paused "$target"; then
    # A failed activation may already have pointed the guard at its new target.
    # Restore the persistent legacy condition before restoring the old pointer.
    install_worker_guard "$target" || return 1
    printf 0
  else printf '%s' "$required"; fi
}
worker_command() {
  bash "$WORKER_HELPER" "$1" --state-dir "$2" --systemd-dir "$SYSTEMD" --config-dir "$WORKER_CONFIG"
}
stop_worker() {
  # Recovery also requires BOTH writers to be proven stopped.
  managed stop
}
snapshot_configuration() {
  local destination=$1
  mkdir -p -- "$destination"
  if [[ -f "$WEB_OVERRIDE" ]]; then cp -p -- "$WEB_OVERRIDE" "$destination/web-override"; else touch "$destination/web-override.absent"; fi
  if [[ -f "$WORKER_GUARD" ]]; then cp -p -- "$WORKER_GUARD" "$destination/worker-protocol-guard.before"; else touch "$destination/worker-protocol-guard.before.absent"; fi
  worker_command --snapshot "$destination"
}
restore_configuration() {
  local saved=$1
  stop_worker || return 1
  if [[ -f "$saved/web-override" ]]; then
    mkdir -p -- "$(dirname -- "$WEB_OVERRIDE")" || return 1
    cp -p -- "$saved/web-override" "$WEB_OVERRIDE" || return 1
  elif [[ -f "$saved/web-override.absent" ]]; then
    rm -f -- "$WEB_OVERRIDE" || return 1
  else
    echo 'Missing web configuration snapshot.' >&2; return 1
  fi
  worker_command --restore "$saved" || return 1
  systemctl daemon-reload || return 1
  return 0
}
restart_services() {
  local required=$1 target=$2
  [[ "$required" == 0 || "$required" == 1 ]] || return 1
  install_worker_guard "$target" || return 1
  # Web can persist Study answer conditions even when the worker is disabled.
  if study_release "$target" && [[ -n "$TRANSITION" ]]; then touch "$TRANSITION/study-app-start-attempted" || return 1; fi
  # 0091 pasted questions and 0092 recognition jobs are unreadable by Study v1.
  # Persist before either process can run, including a failed startup command.
  if study_v2_release "$target" && [[ -n "$TRANSITION" ]]; then touch "$TRANSITION/study-v2-app-start-attempted" || return 1; fi
  if [[ "$required" == 1 ]]; then
    if worker_paused "$target"; then report_worker_pause "$target"; return 1; fi
    # A failed restart may already have executed work. Persist before the call.
    if lease_worker "$target" && [[ -n "$TRANSITION" ]]; then touch "$TRANSITION/lease-worker-start-attempted" || return 1; fi
  fi
  managed activate || return 1
  return 0
}
completion_health() {
  local required=$1 expected=$2 body remaining limit
  local deadline=$((SECONDS + 1000))
  # A time window, not an attempt count: fast connection/identity failures must
  # leave cold parser/OCR its full startup opportunity. Each leaf uses only the
  # remaining window, so no final 30s probe runs past the readiness deadline.
  while (( (remaining = deadline - SECONDS) > 0 )); do
    limit=$((remaining < 5 ? remaining : 5))
    body=$(timeout --signal=KILL "${limit}s" curl -fsS --max-time "$limit" http://127.0.0.1:18090/api/health 2>/dev/null || true)
    if [[ "$body" == *'"status":"ok"'* ]]; then
      remaining=$((deadline - SECONDS)); ((remaining > 0)) || break
      limit=$((remaining < 15 ? remaining : 15))
      if [[ "$required" == 0 ]] || timeout --signal=KILL "${limit}s" systemctl is-active --quiet aistudy-worker.service; then
        [[ -f "$STATE/runtime-identity.mjs" ]] || { echo 'Runtime identity inspector is missing.' >&2; return 1; }
        remaining=$((deadline - SECONDS)); ((remaining > 0)) || break
        limit=$((remaining < 30 ? remaining : 30))
        if timeout --signal=KILL "${limit}s" node "$STATE/runtime-identity.mjs" "$CONFIG" "$expected" "$required"; then return 0; fi
      fi
    fi
    remaining=$((deadline - SECONDS)); ((remaining > 0)) || break
    limit=$((remaining < 2 ? remaining : 2))
    sleep "$limit"
  done
  echo 'Completion readiness deadline expired; no automatic completion reentry.' >&2
  return 1
}
health() {
  local required=$1 expected=$2 profile=${3:-}
  if [[ "$ACTION" == complete-postmigration ]]; then completion_health "$required" "$expected"; return; fi
  local body attempt attempts=120
  local -a identity_args=("$CONFIG" "$expected" "$required")
  if [[ -n "$profile" ]]; then identity_args+=("$profile"); fi
  # Cold parser imports + OCR probe can exceed two minutes. Readiness, not
  # systemd active, controls success; a bounded retry also covers startup backoff.
  for ((attempt=1; attempt<=attempts; attempt++)); do
    body=$(curl -fsS --max-time 5 http://127.0.0.1:18090/api/health 2>/dev/null || true)
    if [[ "$body" == *'"status":"ok"'* ]]; then
      if [[ "$required" == 1 ]] && ! systemctl is-active --quiet aistudy-worker.service; then return 1; fi
      [[ -f "$STATE/runtime-identity.mjs" ]] || { echo 'Runtime identity inspector is not installed; first complete a managed deployment.' >&2; return 1; }
      if node "$STATE/runtime-identity.mjs" "${identity_args[@]}"; then return 0; fi
    fi
    sleep 2
  done
  echo 'Web/worker health check failed.' >&2
  return 1
}
finish() {
  local result=$1 rollback_result=0 restored_required can_restore=1
  trap - EXIT
  # Result/cancellation is fixed. Drain every launched child before any finish
  # effect, including a Node whose $! assignment has not run. Repeated signals
  # cannot interrupt this wait; an UNKNOWN owner must stay owned, not be killed.
  trap '' INT TERM HUP
  wait || true
  if [[ "$result" != 0 && "$SUCCESS_REQUESTED" == 1 ]]; then
    # Lost ACK is not failed commit. One authenticated read; never replay success/start.
    if managed query-success; then
      RECOVERY_REQUIRED=0
      FORWARD_ONLY=0 # Authenticated committed implies both durable guards are absent.
      if [[ "$DEGRADED" == 1 ]]; then result=3; else result=0; fi
      echo "Durable activation commit confirmed after missing acknowledgement." >&2
    else
      FORWARD_ONLY=1
      echo "Commit fenced or unprovable; forward repair required (health is not commit proof)." >&2
    fi
  fi
  if [[ "$ACTION" != status && "$ACTION" != logs && ( "$ACTION" != repair-pre-migration || "$REPAIR_ADOPTED" == 1 ) && "$result" != 0 && ( "$FORWARD_ONLY" == 1 || -e "$FORWARD_GUARD" || -e "$STATE/writers-fenced" ) ]]; then
    echo 'FORWARD FIX REQUIRED: unknown/partial migration or activation; preserve pointer/configuration/database and stop both writers.' >&2
    managed refence || echo 'UNCONFIRMED: refence persistence failed; old writers must not be restored.' >&2
    managed stop || echo 'UNCONFIRMED: one or both writers may still exist.' >&2
    # A dead owner/runner is not a dead PostgreSQL session. This independent
    # read-only observation may itself fail, and never authorizes writer resume.
    timeout --signal=KILL 15s node "$CONTROL_DIR/hermes-db.mjs" quiescence "$CONFIG" "$RELEASE" > "$TRANSITION/failure-quiescence.json" \
      && echo 'Database quiescence observed after failure (point-in-time only; guard retained).' >&2 \
      || echo 'UNCONFIRMED: database activity/backend completion; guard retained.' >&2
    RECOVERY_REQUIRED=0
  fi
  if [[ "$result" != 0 && "$RECOVERY_REQUIRED" == 1 ]]; then
    set +e
    echo 'Activation failed; restoring the previous release and service configuration.' >&2
    stop_worker || { rollback_result=1; can_restore=0; }
    if [[ "$can_restore" == 1 ]]; then
      restored_required=$(restoration_worker_requirement "$RECOVERY_TARGET" "$(cat "$RECOVERY_STATE/worker-required")" "$RECOVERY_STATE") || { rollback_result=1; can_restore=0; }
    fi
    if [[ "$can_restore" == 1 ]]; then
      echo 'Old-target restoration requires an independently approved compatibility profile and retained trusted inventory anchor; unavailable.' >&2
      can_restore=0; rollback_result=1
    fi
    if [[ "$can_restore" == 1 ]]; then
      atomic_link "$RECOVERY_TARGET" "$CURRENT" || { echo 'Rollback pointer restoration failed.' >&2; rollback_result=1; can_restore=0; }
    fi
    if [[ "$can_restore" == 1 ]]; then
      # Keep any legacy pause condition until BOTH pointer and unit are back.
      # The old unit may use an absolute legacy path independent of CURRENT.
      restore_configuration "$RECOVERY_STATE" || { echo 'Rollback service configuration restoration failed.' >&2; rollback_result=1; can_restore=0; }
    fi
    if [[ "$can_restore" == 1 ]]; then
      if restart_services "$restored_required" "$RECOVERY_TARGET"; then
        health "$restored_required" "$RECOVERY_TARGET" "$RECOVERY_STATE/worker-identity.json" || { echo 'Rollback health/identity verification failed.' >&2; rollback_result=1; }
      else echo 'Rollback service restart failed.' >&2; rollback_result=1; fi
    else
      echo 'Rollback activation halted; inspect the current pointer and service configuration before manual intervention.' >&2
    fi
    if [[ "$rollback_result" == 0 ]]; then
      atomic_link "$RECOVERY_STATE/worker-identity.json" "$STATE/current-identity" || rollback_result=1
    fi
    if [[ "$rollback_result" == 0 ]]; then rm -f -- "$INCOMPLETE" || rollback_result=1; fi
    if [[ "$rollback_result" == 0 ]] && worker_paused "$RECOVERY_TARGET"; then report_worker_pause "$RECOVERY_TARGET"
    elif [[ "$rollback_result" == 0 ]]; then echo 'Previous release restored; database migrations were retained.' >&2
    else echo 'Automatic application rollback failed; inspect the retained deployment state immediately.' >&2; fi
  fi
  if [[ -n "${HERMES_SUPERVISOR_SOCKET:-}" && "$FORWARD_ONLY" == 0 && ! -e "$FORWARD_GUARD" && "$rollback_result" == 0 ]]; then
    if [[ "$ACTIVATION_BEGUN" == 0 || "$RECOVERY_REQUIRED" == 1 ]]; then managed settled || true; fi
  fi
  if [[ -n "$ARCHIVE" && "$ARCHIVE" =~ ^/tmp/aistudy-source\.[A-Za-z0-9]+\.tar\.gz$ ]]; then rm -f -- "$ARCHIVE"; fi
  if [[ -n "$CONTROL_ARCHIVE" && "$CONTROL_ARCHIVE" =~ ^/tmp/aistudy-control\.[A-Za-z0-9]+\.tar\.gz$ ]]; then rm -f -- "$CONTROL_ARCHIVE"; fi
  [[ -z "$CONTROL_ROOT" ]] || rm -rf -- "$CONTROL_ROOT"
  exit "$result"
}
# Cancellation must not let Bash finish race the Python owner's fixed restore.
# Node records group signals while its owned Python child drains; Bash waits for
# that boundary before refence/stop/quiescence or any next deployment step.
COMPLETION_NODE_PID=''
completion_cancel() {
  local result=$1
  trap '' INT TERM HUP
  if [[ -n "$COMPLETION_NODE_PID" ]]; then
    wait "$COMPLETION_NODE_PID" || true
  else
    # The child can run before the shell publishes $!. Bare wait also covers
    # that launched-but-unpublished child; never enter finish ahead of it.
    wait || true
  fi
  exit "$result"
}
completion_node() {
  local result=0
  node "$@" &
  COMPLETION_NODE_PID=$!
  wait "$COMPLETION_NODE_PID" || result=$?
  COMPLETION_NODE_PID=''
  return "$result"
}
trap 'finish $?' EXIT
trap 'completion_cancel 130' INT
trap 'completion_cancel 143' TERM
trap 'completion_cancel 129' HUP

case "$ACTION" in deploy|restart|rollback|repair-pre-migration|complete-postmigration) ;;
  status)
    if [[ -e "$FORWARD_GUARD" || -e "$STATE/writers-fenced" ]]; then echo 'FORWARD FIX REQUIRED: active migration guard; writer state must be inspected.' >&2; exit 3; fi
    target=$(current_target); validate_target "$target"
    printf 'Current: %s\nSHA: ' "$target"
    if [[ -f "$target/.release-sha" ]]; then cat "$target/.release-sha"; else printf 'unrecorded legacy release\n'; fi
    if [[ -f "$INCOMPLETE" ]]; then report_incomplete; exit 3; fi
    systemctl status aistudy-web.service --no-pager --lines=0
    profile=''
    if [[ -L "$STATE/current-identity" ]]; then profile=$(readlink -f -- "$STATE/current-identity"); fi
    if worker_paused "$target"; then
      health 0 "$target" "$profile"
      report_worker_pause "$target"
      exit 3
    fi
    health "$(worker_required)" "$target" "$profile"
    exit ;;
  logs) journalctl -u aistudy-web.service -u aistudy-worker.service -f -n 50 --no-pager; exit ;;
  *) fail 'Unknown remote deployment action.' ;;
esac

if [[ "$ACTION" == complete-postmigration ]]; then
  # Independent supervisor admission and exclusive claim have already completed.
  # Reuse the same extracted signed e5 payload and incident, NEVER migrate/backup.
  RELEASE=$ARCHIVE
  ARCHIVE=''
  TRANSITION="$STATE/releases/20261110T081511-846613"
  CONTROL_DIR="$(dirname -- "$HERMES_SUPERVISOR_HELPER")"
  FORWARD_ONLY=1
  WORKER_REQUIRED=$(cat "$TRANSITION/worker-required")
  [[ "$WORKER_REQUIRED" == 1 ]] || fail 'Incident requires both writers.'
  # This helper remains payload-owned e5 bytes already verified in full.
  WORKER_HELPER="$RELEASE/infra/deploy/provision-worker.sh"
  # New reviewed control helper owns parser deadline AND escaped descendants.
  completion_node "$CONTROL_DIR/hermes-db.mjs" parser-owned "$CONFIG" "$RELEASE" "$DIR/.local/docling-venv/bin/python" "$DIR"
  managed prepare || fail 'Completion trusted boundary preparation failed.'
  printf '%s\n' "$COMMIT" > "$RELEASE/.release-sha"
  # Run the verified immutable e5 Python helper without rewriting its bytes.
  # Its internal reload receives the same 60s leaf budget, and the whole helper
  # tree stays bounded: leaves300 (includes failure restore reload60) + IO180.
  completion_node --input-type=module -e 'const {provisionCompletion,ownedNodeCLI}=await import(process.argv[1]); await ownedNodeCLI(()=>provisionCompletion(process.argv[2],process.argv.slice(3)))' "file://$CONTROL_DIR/hermes-writer-control.mjs" "$RELEASE/infra/deploy/provision-worker.py" --app-dir "$CURRENT" --release-dir "$RELEASE" --legacy-app-dir "$DIR" \
    --config-file "$CONFIG" --state-dir "$TRANSITION" --systemd-dir "$SYSTEMD" --config-dir "$WORKER_CONFIG" \
    --parser-python "$DIR/.local/docling-venv/bin/python" --writer-state-dir "$STATE"
  mkdir -p -- "$(dirname -- "$WEB_OVERRIDE")"
  printf '[Service]\nWorkingDirectory=%s\nEnvironmentFile=%s\nExecStart=\nExecStart=/usr/bin/python3 -I -S -B %s/writer-controls/hermes-trusted-loader.py exec %s aistudy-web.service\n' \
    "$CURRENT" "$CONFIG" "$STATE" "$STATE" > "$WEB_OVERRIDE"
  chmod 644 -- "$WEB_OVERRIDE"
  reload_manager
  cp -- "$(dirname -- "$HERMES_SUPERVISOR_HELPER")/hermes-health.mjs" "$STATE/runtime-identity.mjs.next"
  mv -Tf -- "$STATE/runtime-identity.mjs.next" "$STATE/runtime-identity.mjs"
  atomic_link "$RELEASE" "$CURRENT"
  restart_services "$WORKER_REQUIRED" "$RELEASE"
  health "$WORKER_REQUIRED" "$RELEASE"
  printf '%s\n' "$RELEASE" > "$TRANSITION/to-target"
  touch "$TRANSITION/succeeded"
  atomic_link "$TRANSITION" "$STATE/last-transition"
  SUCCESS_REQUESTED=1
  managed success
  SUCCESS_REQUESTED=0
  FORWARD_ONLY=0
  exit
fi

mkdir -p -- "$STATE"
chmod 700 -- "$STATE"
# The managed supervisor holds deploy.lock through owner exit and crash fencing.
if [[ "$ACTION" == repair-pre-migration ]]; then
  # The supervisor already checked the exact incident under deploy.lock. No
  # deletion/replacement of its guards or activation marker is authorized here.
  [[ -e "$FORWARD_GUARD" && -e "$STATE/writers-fenced" && -L "$CURRENT" ]] || fail 'Repair requires the retained fenced incident.'
  [[ "$ARTIFACT_DIGEST" =~ ^[0-9a-f]{64}$ && -n "$CONTROL_ARCHIVE" ]] || fail 'Repair requires same-commit attested artifact and controls.'
  FORWARD_ONLY=1
else
  [[ ! -e "$FORWARD_GUARD" && ! -e "$STATE/writers-fenced" ]] || { echo 'FORWARD FIX REQUIRED: active migration guard.' >&2; exit 3; }
fi
if [[ ! -e "$CURRENT" && ! -L "$CURRENT" ]]; then
  validate_target "$DIR"
  atomic_link "$DIR" "$CURRENT"
fi
OLD_TARGET=$(current_target)
validate_target "$OLD_TARGET"
WORKER_REQUIRED=$(worker_required)
# Restart also needs an owner-scoped durable receipt; no restart of the writers is added here.
mkdir -p -- "$STATE/releases"
TRANSITION="$STATE/releases/$(date -u +%Y%m%dT%H%M%S)-$$"
mkdir -- "$TRANSITION"
printf '%s\n' "$OLD_TARGET" > "$TRANSITION/from-target"
printf '%s\n' "$WORKER_REQUIRED" > "$TRANSITION/worker-required"
if [[ "$ACTION" == restart ]]; then
  if [[ -f "$INCOMPLETE" ]]; then report_incomplete; exit 3; fi
  if worker_paused "$OLD_TARGET"; then report_worker_pause "$OLD_TARGET"; exit 3; fi
  ACTIVATION_BEGUN=1
  restart_services "$WORKER_REQUIRED" "$OLD_TARGET"
  profile=''
  if [[ -L "$STATE/current-identity" ]]; then profile=$(readlink -f -- "$STATE/current-identity"); fi
  health "$WORKER_REQUIRED" "$OLD_TARGET" "$profile"
  SUCCESS_REQUESTED=1
  managed success
  SUCCESS_REQUESTED=0
  FORWARD_ONLY=0
  RECOVERY_REQUIRED=0
  echo 'Current release restarted and healthy.'
  exit
fi

RECOVERY_TARGET=$OLD_TARGET
RECOVERY_STATE=$TRANSITION
if [[ "$ACTION" == rollback ]]; then
  [[ -L "$STATE/last-transition" ]] || fail 'No successful managed transition is available for rollback.'
  PREVIOUS_STATE=$(readlink -f -- "$STATE/last-transition")
  [[ "$PREVIOUS_STATE" == "$STATE/releases/"* && ( -f "$PREVIOUS_STATE/succeeded" || -f "$PREVIOUS_STATE/degraded" ) ]] || fail 'Previous release metadata is incomplete.'
  [[ ! -f "$PREVIOUS_STATE/forward-armed" ]] || fail 'Refusing rollback across a migration boundary; old writers are not schema-compatible by proof.'
  RELEASE=$(cat "$PREVIOUS_STATE/from-target")
  validate_target "$RELEASE"
  if study_v2_release "$OLD_TARGET" && ! study_v2_release "$RELEASE"; then
    fail 'Refusing rollback to an application without Study text-question and photo-recognition support; keep a Study v2 release.'
  fi
  if study_release "$OLD_TARGET" && ! study_release "$RELEASE"; then
    fail 'Refusing rollback to a pre-Study application; use a release that preserves Study answer conditions.'
  fi
  [[ "$RELEASE" != "$OLD_TARGET" ]] || fail 'Rollback target equals the current release.'
  fail 'Old-target rollback requires an approved compatibility profile and retained trusted inventory anchor; unavailable.'
  WORKER_HELPER="$OLD_TARGET/infra/deploy/provision-worker.sh"
  if [[ ! -f "$WORKER_HELPER" ]]; then WORKER_HELPER="$RELEASE/infra/deploy/provision-worker.sh"; fi
  [[ -f "$WORKER_HELPER" ]] || fail 'Current release has no worker configuration recovery helper.'
  node "$STATE/runtime-identity.mjs" capture "$CONFIG" "$OLD_TARGET" "$WORKER_REQUIRED" "$TRANSITION/worker-identity.json"
  snapshot_configuration "$TRANSITION"
  RECOVERY_REQUIRED=1
  begin_activation
  # A managed source release may already have executed work, even if inactive.
  if lease_worker "$OLD_TARGET"; then touch "$TRANSITION/lease-worker-start-attempted"; fi
  stop_worker
  RESTORED_REQUIRED=$(restoration_worker_requirement "$RELEASE" "$(cat "$PREVIOUS_STATE/worker-required")" "$TRANSITION")
  restore_configuration "$PREVIOUS_STATE"
  atomic_link "$RELEASE" "$CURRENT"
  restart_services "$RESTORED_REQUIRED" "$RELEASE"
  health "$RESTORED_REQUIRED" "$RELEASE" "$PREVIOUS_STATE/worker-identity.json"
  if worker_paused "$RELEASE"; then DEGRADED=1; fi
else
  [[ "$COMMIT" =~ ^[0-9a-f]{40}$ && "$ARCHIVE" =~ ^/tmp/aistudy-source\.[A-Za-z0-9]+\.tar\.gz$ && -f "$ARCHIVE" ]] \
    || fail 'Verified release SHA/archive is missing.'
  mkdir -p -- "$RELEASES_DIR" "$BACKUPS"
  chmod 755 -- "$RELEASES_DIR"
  chmod 700 -- "$BACKUPS"
  for path in "$RELEASES_DIR" "$BACKUPS"; do
    available=$(df -Pk -- "$path" | awk 'NR == 2 { print $4 }')
    [[ "$available" =~ ^[0-9]+$ && "$available" -ge "$MIN_FREE_KB" ]] || fail 'Insufficient free disk space; live files and backups were retained.'
  done
  RELEASE="$RELEASES_DIR/$COMMIT-$(date -u +%Y%m%dT%H%M%S)-$$"
  if [[ -n "$ARTIFACT_DIGEST" || -n "$CONTROL_ARCHIVE" ]]; then
    [[ "$ARTIFACT_DIGEST" =~ ^[0-9a-f]{64}$ && "$CONTROL_ARCHIVE" =~ ^/tmp/aistudy-control\.[A-Za-z0-9]+\.tar\.gz$ && -f "$CONTROL_ARCHIVE" ]] || fail 'Trusted artifact controls are missing.'
    [[ "$MIN_FREE_KB" -ge 6291456 ]] || fail 'Artifact free-space floor is 6 GiB.'
    # Separately git-produced controls arrive over strict SSH, not from artifact.
    CONTROL_ROOT=$(mktemp -d "$STATE/control.XXXXXXXX")
    tar -xzf "$CONTROL_ARCHIVE" -C "$CONTROL_ROOT"
    CONTROL_DIR="$CONTROL_ROOT/infra/deploy"
    node "$CONTROL_DIR/verify-release-artifact.mjs" extract "$ARCHIVE" "$RELEASE" "$COMMIT" "$ARTIFACT_DIGEST"
    chmod 755 -- "$RELEASE"
    # Match privileged controls to independently transported reviewed Git bytes;
    # do not silently change the verified artifact tree or run blob-supplied code.
    diff -qr -- "$CONTROL_DIR" "$RELEASE/infra/deploy" >/dev/null || fail 'Artifact privileged controls differ from trusted Git.'
  else
    mkdir -m 755 -- "$RELEASE"
    tar -xzf "$ARCHIVE" -C "$RELEASE"
    CONTROL_DIR="$RELEASE/infra/deploy"
  fi
  # The version travels with the reviewed source. Unmarked historical archives
  # retain their original delivery-leases protocol, never acquire Study support.
  release_protocol=$WORKER_PROTOCOL
  if [[ -f "$RELEASE/.worker-protocol" ]]; then release_protocol=$(cat "$RELEASE/.worker-protocol"); fi
  case "$release_protocol" in delivery-leases-v1|delivery-leases-study-v1|delivery-leases-study-v2) ;; *) fail 'Unknown release data protocol.' ;; esac
  if study_v2_release "$OLD_TARGET" && ! study_v2_release "$RELEASE"; then
    fail 'Refusing deployment of an application without Study text-question and photo-recognition support; keep a Study v2 release.'
  fi
  if study_release "$OLD_TARGET" && ! study_release "$RELEASE"; then
    fail 'Refusing deployment of a pre-Study application; preserve Study answer conditions.'
  fi
  chmod -R a+rX -- "$RELEASE"
  ln -s -- "$CONFIG" "$RELEASE/.env.production"
  if [[ "$ACTION" == repair-pre-migration ]]; then
    node --input-type=module - "$CONTROL_DIR/hermes-writer-control.mjs" "$STATE" "$OLD_TARGET" "$WORKER_REQUIRED" "$TRANSITION/worker-identity.json" <<'REPAIRIDENTITY'
import { pathToFileURL } from 'node:url';
const [module, state, oldTarget, required, destination] = process.argv.slice(2);
const { captureRepairWorkerIdentity } = await import(pathToFileURL(module));
captureRepairWorkerIdentity(state, oldTarget, required, destination);
REPAIRIDENTITY
  else
    node "$CONTROL_DIR/hermes-health.mjs" capture "$CONFIG" "$OLD_TARGET" "$WORKER_REQUIRED" "$TRANSITION/worker-identity.json"
  fi
  cd -- "$RELEASE"
  if [[ -z "$ARTIFACT_DIGEST" ]]; then
    npm ci --no-audit --no-fund > "$TRANSITION/install.log" 2>&1
    # Legacy source mode only; artifact rejection never enters this branch.
    AISTUDY_COMMIT="$COMMIT" AISTUDY_RELEASE_VERIFIED_SHA=1 npm run build > "$TRANSITION/build.log" 2>&1
    mkdir -p apps/web/.next/standalone/apps/web/.next/static apps/web/.next/standalone/apps/web/public
    cp -a apps/web/.next/static/. apps/web/.next/standalone/apps/web/.next/static/
    if [[ -d apps/web/public ]]; then cp -a apps/web/public/. apps/web/.next/standalone/apps/web/public/; fi
  fi
  validate_target "$RELEASE"
  [[ -n "$(find apps/web/.next/standalone/apps/web/.next/static -type f -print -quit)" ]] || fail 'Standalone static assets are missing.'
  cp -- "$(dirname -- "$HERMES_SUPERVISOR_HELPER")/hermes-health.mjs" "$STATE/runtime-identity.mjs.next"
  mv -Tf -- "$STATE/runtime-identity.mjs.next" "$STATE/runtime-identity.mjs"
  if [[ "$ACTION" == repair-pre-migration ]]; then
    managed adopt-repair || fail 'One-shot repair adoption failed; no automatic retry is permitted.'
    REPAIR_ADOPTED=1
  fi
  node "$CONTROL_DIR/hermes-db.mjs" parser "$CONFIG" "$RELEASE" "$DIR/.local/docling-venv/bin/python" "$DIR"
  BACKUP="$BACKUPS/$(basename -- "$RELEASE").dump"
  if [[ -n "$ARTIFACT_DIGEST" ]]; then
    for tool in pg_dump pg_restore; do
      version=$("$tool" --version)
      [[ "$version" =~ ^$tool\ \(PostgreSQL\)\ 16\. ]] || fail 'Artifact deployment requires PostgreSQL 16 backup tools.'
    done
  fi
  # Pure read-only compatibility admission BEFORE backup, writer stop or any
  # migration write. Inspect the OLD manager inputs, not a running candidate;
  # old installations need not have the 95/96 boundary installed yet.
  node --input-type=module - "$CONTROL_DIR/hermes-config-durability.mjs" "$ACTION" "$DIR" "$RELEASES_DIR" "$CURRENT" "$STATE" "$BACKUPS" "$SYSTEMD" "$WORKER_CONFIG" "$MIN_FREE_KB" "$COMMIT" "$ARCHIVE" <<'PREFLIGHT'
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
const [module, ...args] = process.argv.slice(2);
const { preflightConfiguration } = await import(pathToFileURL(module));
preflightConfiguration(args, command => {
  const result = spawnSync('systemctl', command, { encoding: 'utf8', timeout: 5000 });
  return { ok: result.status === 0, stdout: result.stdout ?? '' };
});
PREFLIGHT
  node "$CONTROL_DIR/hermes-db.mjs" backup "$CONFIG" "$BACKUP"
  printf '%s\n' "$BACKUP" > "$TRANSITION/database-backup"
  WORKER_HELPER="$CONTROL_DIR/provision-worker.sh"
  [[ -f "$WORKER_HELPER" ]] || fail 'Release worker provisioning helper is missing.'
  snapshot_configuration "$TRANSITION"
  RECOVERY_REQUIRED=1
  begin_activation
  # Claim-token fencing changes the worker write protocol. Drain/stop the old
  # process before migrating so unfenced code cannot write across the transition.
  stop_worker
  node "$CONTROL_DIR/hermes-db.mjs" quiescence "$CONFIG" "$RELEASE" > "$TRANSITION/quiescence.json"
  node "$CONTROL_DIR/hermes-db.mjs" plan "$CONFIG" "$RELEASE" > "$TRANSITION/migration-plan.json"
  if [[ "$ACTION" == repair-pre-migration ]]; then
    node --input-type=module - "$CONTROL_DIR/hermes-writer-control.mjs" "$TRANSITION/migration-plan.json" "$RELEASE/packages/database/src/migrations" <<'REPAIRPLAN'
import { readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const [module, plan, directory] = process.argv.slice(2);
const { validateRepairPlan } = await import(pathToFileURL(module));
validateRepairPlan(JSON.parse(readFileSync(plan)), readdirSync(directory).filter(id => /^\d{4}_.+\.sql$/.test(id)).sort());
REPAIRPLAN
    node --input-type=module - "$CONTROL_DIR/hermes-writer-control.mjs" "$CONFIG" "$RELEASE" <<'REPAIRLEDGER'
import { pathToFileURL } from 'node:url';
const [module, config, release] = process.argv.slice(2);
const { verifyRepairLedger } = await import(pathToFileURL(module));
verifyRepairLedger(config, release);
REPAIRLEDGER
    echo 'Repair ledger verified through 0117; write runner forbidden.'
  elif node -e 'const p=JSON.parse(require("fs").readFileSync(process.argv[1])); process.exit(p.readOnly===true && p.registryReadyWithoutWrites===true && Array.isArray(p.pending) && p.pending.length===0 ? 0 : 1)' "$TRANSITION/migration-plan.json"; then
    echo 'Registry ready and no pending migrations proven; write runner skipped.'
  else
    FORWARD_ONLY=1
    managed arm || fail 'Migration guard persistence/fence failed; runner was not invoked.'
    # Close the observation window between the initial stop and installation of
    # the start/boot fence. A condition does not stop an already running unit.
    managed stop || fail 'Writers not confirmed stopped behind the migration fence; runner was not invoked.'
    node "$CONTROL_DIR/hermes-db.mjs" migrate "$CONFIG" "$RELEASE"
    touch "$TRANSITION/migration-succeeded"
  fi
  printf '%s\n' "$COMMIT" > "$RELEASE/.release-sha"
  printf '%s\n' "$release_protocol" > "$RELEASE/.worker-protocol"
  # Provision validates the effective wrapper too, including no-pending deploys.
  managed prepare || fail 'Trusted writer boundary preparation failed.'
  bash "$WORKER_HELPER" --app-dir "$CURRENT" --release-dir "$RELEASE" --legacy-app-dir "$DIR" \
    --config-file "$CONFIG" --state-dir "$TRANSITION" --systemd-dir "$SYSTEMD" --config-dir "$WORKER_CONFIG" \
    --parser-python "$DIR/.local/docling-venv/bin/python" --writer-state-dir "$STATE"
  mkdir -p -- "$(dirname -- "$WEB_OVERRIDE")"
  cat > "$WEB_OVERRIDE" <<UNIT
[Service]
WorkingDirectory=$CURRENT
EnvironmentFile=$CONFIG
ExecStart=
ExecStart=/usr/bin/python3 -I -S -B $STATE/writer-controls/hermes-trusted-loader.py exec $STATE aistudy-web.service
UNIT
  chmod 644 -- "$WEB_OVERRIDE"
  systemctl daemon-reload
  atomic_link "$RELEASE" "$CURRENT"
  restart_services "$WORKER_REQUIRED" "$RELEASE" activate
  health "$WORKER_REQUIRED" "$RELEASE"
fi
printf '%s\n' "$RELEASE" > "$TRANSITION/to-target"
if [[ "$DEGRADED" == 1 ]]; then touch "$TRANSITION/degraded"; else touch "$TRANSITION/succeeded"; fi
if [[ "$ACTION" == rollback ]]; then
  atomic_link "$PREVIOUS_STATE/worker-identity.json" "$STATE/current-identity"
else
  rm -f -- "$STATE/current-identity"
fi
atomic_link "$TRANSITION" "$STATE/last-transition"
# The trusted terminal commit retires activation-incomplete after receipt fsync.
SUCCESS_REQUESTED=1
managed success
SUCCESS_REQUESTED=0
FORWARD_ONLY=0
RECOVERY_REQUIRED=0
if [[ "$DEGRADED" == 1 ]]; then report_worker_pause "$RELEASE"; exit 3; fi
printf '部署完成: %s (%s)\n' "$RELEASE" "$ACTION"
