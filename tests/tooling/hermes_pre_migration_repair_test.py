"""Synthetic incident/manager facts, real descriptor-based read-only state reads.
No production state, PostgreSQL, systemd mutations or role grants.
"""
import contextlib
import fcntl
import functools
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2] / 'infra/deploy'
spec = importlib.util.spec_from_file_location('bootstrap', ROOT / 'hermes-trusted-loader.py')
bootstrap = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bootstrap)
bootstrap.TRUSTED_UID = os.geteuid()
state = bootstrap.SourceLoader(ROOT).load('hermes-writer-state.py')
state.TRUSTED_UID = os.geteuid()
GENERATED_CHECK = sys.stdin.read() if '--generated-check' in sys.argv else None
if GENERATED_CHECK is not None:
    sys.argv.remove('--generated-check')


class Repair(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='repair-incident-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.state = self.root / 'state'
        self.state.mkdir(mode=0o700)
        self.addCleanup(patch.stopall)
        self.setup_incident()
        self.systemd = self.root / 'systemd'
        self.systemd.mkdir()
        self.values, self.stopped, self.conditions = {}, {}, {}
        for unit in ('aistudy-web.service', state.WORKER):
            directory = self.systemd / (unit + '.d')
            directory.mkdir()
            self.write(self.systemd / unit, '[Service]\nExecStart=/usr/bin/node server.js\n'
                       + ('MemoryMax=1024M\nMemoryHigh=896M\n' if unit == state.WORKER else ''))
            primary = directory / ('50-aistudy-release.conf' if unit != state.WORKER else '90-aistudy-protocol-guard.conf')
            self.write(primary, '[Service]\nWorkingDirectory=/opt/aistudy\n')
            fence = directory / '95-aistudy-migration-fence.conf'
            self.write(fence, '[Unit]\nConditionPathExists=!' + str(self.state / 'writers-fenced') + '\n')
            self.values[unit] = {
                'Id': unit, 'ControlGroup': '',
                'ExecStartEx': '{ path=/usr/bin/node ; argv[]=/usr/bin/node server.js ; flags= ; start_time=[n/a] ; stop_time=[n/a] ; pid=0 ; code=(null) ; status=0 ; }',
                'ExecStartPre': '', 'ExecStartPost': '', 'ExecCondition': '', 'ExecReload': '',
                'NeedDaemonReload': 'no', 'WorkingDirectory': '/opt/aistudy',
                'User': 'aistudy-worker' if unit == state.WORKER else '',
                'Group': 'aistudy-worker' if unit == state.WORKER else '',
                'FragmentPath': str(self.systemd / unit), 'DropInPaths': str(primary) + ' ' + str(fence),
                'EnvironmentFiles': '/opt/aistudy/.env.production (ignore_errors=no)',
                'NoNewPrivileges': 'yes', 'CapabilityBoundingSet': '', 'ProtectSystem': 'strict',
                'PrivateTmp': 'yes', 'ProtectHome': 'yes', 'ReadWritePaths': '/var/lib/aistudy',
                'Restart': 'on-failure', 'MemoryMax': '1073741824', 'MemoryHigh': '939524096'}
            self.stopped[unit] = {'LoadState': 'loaded', 'ActiveState': 'inactive', 'SubState': 'dead',
                'MainPID': '0', 'ControlPID': '0', 'Job': '', 'ControlGroup': '', 'NeedDaemonReload': 'no'}
            self.conditions[unit] = [['ConditionPathExists', False, True, str(self.state / 'writers-fenced'), 0]]
        self.manager_extra = ''
        self.configuration_extra = ''
        self.hook_proofs = {}
        self.env_extra = {unit: ('/etc/aistudy/worker-runtime.env (ignore_errors=no)' if unit == state.WORKER
                               else '/opt/aistudy/.env.production (ignore_errors=no)') for unit in self.values}
        self.owner_alive = False
        original = state.present
        def present(path):
            if str(path) in ('/proc/679352', '/proc/521470'):
                return self.owner_alive
            if str(path) == '/run/aistudy-writer-broker':
                return False
            if str(path) == '/sys/fs/cgroup/cgroup.controllers':
                return True
            return original(path)
        patch.object(state, 'present', present).start()
        patch.dict(state.RESOURCE_ROOTS, {str(self.systemd): str(self.root / 'systemd.control')}).start()
        self.commands = []
        def manager(command, **options):
            self.commands.append(command)
            if command[0] not in ('/usr/bin/busctl', '/usr/bin/systemctl') or command[1] not in ('--system', 'show'):
                raise AssertionError('Unexpected external command: ' + repr(command))
            if command[0] == '/usr/bin/busctl':
                unit = next(unit for unit in self.values if unit.replace('-', '_2d').replace('.', '_2e') in command[5])
                if command[-1] == 'Conditions':
                    raw = json.dumps({'type': 'a(sbbsi)', 'data': self.conditions[unit]})
                else:
                    self.assertEqual(command[6], 'org.freedesktop.systemd1.Service')
                    proof = self.hook_proofs[(unit, command[-1])]
                    if isinstance(proof, Exception):
                        raise proof
                    raw = proof
            elif '--all' in command:
                unit = command[-1]
                raw = ''.join(key + '=' + value + '\n' for key, value in self.stopped[unit].items())
                raw += 'DropInPaths=' + self.values[unit]['DropInPaths'] + '\n' + self.manager_extra
            else:
                unit = command[2]
                raw = ''.join(key + '=' + value + '\n' for key, value in self.values[unit].items())
                raw += 'EnvironmentFiles=' + self.env_extra[unit] + '\n' + self.configuration_extra
            return subprocess.CompletedProcess(command, 0, raw, '')
        patch.object(state.subprocess, 'run', manager).start()

    def setup_incident(self):
        # The November completion suite imports this historical fixture.
        patch.object(state, 'REPAIR_BASELINE', state.COMPLETION_BASELINE).start()
        self.incident = self.state / 'releases' / state.COMPLETION_ORIGINAL
        self.incident.mkdir(parents=True, mode=0o700)
        self.old = self.root / 'old'
        self.old.mkdir()
        self.write(self.old / '.release-sha', '1e511' + 'a' * 35 + '\n')
        self.current = self.root / 'current'
        self.current.symlink_to(self.old)
        (self.state / 'last-transition').symlink_to(self.state / 'releases' / '20261108T160832-39068')
        self.write(self.state / 'migration-forward-only', json.dumps({
            'transition': str(self.incident), 'reason': 'owner exited without durable success', 'ownerPid': 679352}))
        self.write(self.state / 'deploy.lock', '')
        self.write(self.state / 'writers-fenced', 'fenced\n')
        self.write(self.state / 'activation-incomplete', str(self.incident) + '\n')
        self.write(self.incident / 'from-target', str(self.old) + '\n')
        backup = self.root / (state.REPAIR_BASELINE + '-original.dump')
        self.write(backup, 'full original backup fixture')
        self.write(self.incident / 'database-backup', str(backup) + '\n')
        self.write(self.incident / 'forward-armed', 'generic crash reason is not a migration boundary')

    def write(self, path, contents):
        path.write_text(contents)
        path.chmod(0o600)

    def snapshot(self):
        return {str(path): (path.lstat().st_mode, path.lstat().st_mtime_ns,
                           path.lstat().st_ctime_ns, os.readlink(path) if path.is_symlink()
                           else path.read_bytes() if path.is_file() else None)
                for path in self.root.rglob('*')}


class Protocol2Repair(Repair):
    def setup_incident(self):
        self.incident = self.state / 'releases' / '20261218T113840-521470'
        self.previous = self.state / 'releases' / state.REPAIR_PREVIOUS
        self.releases, self.backups = self.root / 'releases', self.root / 'backups'
        self.old = self.releases / (state.REPAIR_OLD_SHA + '-' + state.REPAIR_PREVIOUS)
        self.candidate = self.releases / state.REPAIR_CANDIDATE
        for path in (self.incident, self.previous, self.old, self.candidate, self.backups,
                     self.state / 'writer-controls', self.state / 'commit-receipts'):
            path.mkdir(parents=True, mode=0o700)
        self.write(self.old / '.release-sha', state.REPAIR_OLD_SHA + '\n')
        self.current = self.root / 'current'
        self.current.symlink_to(self.old)
        (self.state / 'last-transition').symlink_to(self.previous)
        self.write(self.state / 'migration-forward-only', json.dumps({
            'transition': None, 'reason': 'owner exited without durable success', 'ownerPid': None}))
        self.write(self.state / 'deploy.lock', '')
        self.write(self.state / 'writers-fenced', 'Writers fenced; managed forward repair required.\n')
        self.write(self.state / 'activation-incomplete', str(self.incident) + '\n')
        self.write(self.incident / 'from-target', str(self.old) + '\n')
        self.backup = self.backups / (state.REPAIR_CANDIDATE + '.dump')
        self.write(self.backup, 'original backup')
        self.write(self.incident / 'database-backup', str(self.backup) + '\n')
        self.current_ids = sorted(p.name for p in (ROOT.parents[1] / 'packages/database/src/migrations').glob('*.sql'))
        ids = [name for name in self.current_ids if int(name.split('_', 1)[0]) <= 117]
        self.assertEqual(len(ids), 117)
        self.plan = dict(readOnly=True, registryReadyWithoutWrites=True, pending=[], applied=[], alreadyApplied=ids)
        self.write(self.incident / 'migration-plan.json', json.dumps(self.plan))

    def setUp(self):
        super().setUp()
        files, effective, contents = [], {}, {}
        for name in bootstrap.SOURCES:
            path = self.state / 'writer-controls' / name
            self.write(path, 'installed ' + name)
            files.append({'path': str(path), 'identity': state.read_trusted(path)[1]})
        for unit, values in self.values.items():
            directory = self.systemd / (unit + '.d')
            worker = unit == state.WORKER
            wrapper = directory / '96-aistudy-writer-exec.conf'
            command = f'/usr/bin/python3 -I -S -B {self.state}/writer-controls/hermes-trusted-loader.py exec {self.state} {unit}'
            self.write(wrapper, '[Service]\nExecStart=\nExecStart=' + ('!' if worker else '') + command + '\n'
                       + ('CapabilityBoundingSet=CAP_SETUID CAP_SETGID\nNoNewPrivileges=yes\n' if worker else ''))
            files.append({'path': str(wrapper), 'identity': state.read_trusted(wrapper)[1]})
            flags = 'no-setuid' if worker else ''
            launch = '{ path=/usr/bin/python3 ; argv[]=' + command + ' ; flags=' + flags + ' ; '
            values['ExecStartEx'] = launch + 'start_time=[n/a] ; stop_time=[n/a] ; pid=0 ; code=(null) ; status=0 ; }'
            values['DropInPaths'] += ' ' + str(wrapper)
            if worker:
                high = self.root / 'systemd.control' / (unit + '.d') / '50-MemoryHigh.conf'
                high.parent.mkdir(parents=True)
                self.write(high, '[Service]\nMemoryHigh=2G\n')
                self.write(directory / 'memory.conf', '[Service]\nMemoryMax=1G\nMemoryHigh=896M\n')
                values['DropInPaths'] = str(high) + ' ' + values['DropInPaths'] + ' ' + str(directory / 'memory.conf')
                values['CapabilityBoundingSet'] = 'cap_setuid cap_setgid'
            else:
                self.write(directory / state.LEGACY_CWD, state.LEGACY_CWD_BYTES.decode())
                values['DropInPaths'] = str(directory / state.LEGACY_CWD) + ' ' + values['DropInPaths']
            effective[unit] = {**values, 'ExecStartEx': launch + '}',
                               'EnvironmentFiles': values['EnvironmentFiles'] + ' ' + self.env_extra[unit]}
            del effective[unit]['ControlGroup']
            for path in [values['FragmentPath'], *values['DropInPaths'].split()]:
                contents[path] = Path(path).read_bytes()
        stat = self.old.stat()
        config = dict(files=files, effective=effective, resourceBinding=state.resource_binding(str(self.systemd), effective, contents))
        binding = dict(protocol=2, owner=state.REPAIR_OWNER, target=str(self.old), transition=str(self.previous),
                       action='deploy', required='1', targetIdentity=[stat.st_dev, stat.st_ino], config=config)
        self.receipt = self.state / 'commit-receipts' / (state.REPAIR_OWNER + '.json')
        self.write(self.state / 'protocol2-transition.json', json.dumps(binding))
        self.write(self.receipt, json.dumps(dict(binding, phase='terminal')))
        self.args = list(map(str, (self.state, self.current, self.systemd, self.releases, self.backups)))

    def check(self):
        before = self.snapshot()
        try:
            if GENERATED_CHECK is not None:
                return self.generated_check()
            return state.repair_check(*self.args)
        finally:
            self.assertEqual(before, self.snapshot(), 'check wrote persistent state')
            if str(self.state / 'repair-adopted') not in before:
                self.assertFalse((self.state / 'repair-adopted').exists())

    def generated_check(self, code=None):
        # Execute the actual shell-generated program unchanged. Object seams are
        # installed after its real memory loader has loaded state, before lock IO.
        # Never substitute the loader, SystemdManager or filesystem/resource code.
        namespace, output = {'__name__': 'generated_repair_check'}, io.StringIO()
        bound = False
        def trace(frame, event, arg):
            nonlocal bound
            if frame.f_code.co_filename != '<repair-check>':
                return None
            if not bound and 'm' in namespace:
                bound = True
                module, entry = namespace['m'], namespace['bootstrap']
                module.TRUSTED_UID = os.geteuid()
                module.present = state.present
                module.RESOURCE_ROOTS = dict(state.RESOURCE_ROOTS)
                entry.safe_open = functools.partial(entry.safe_open, uid=os.geteuid())
                sys.settrace(previous)
                return None
            return trace
        active = True
        def no_writes(event, args):
            if not active:
                return
            if event == 'open':
                if args[2] & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND):
                    raise AssertionError('check opened a writable file')
            if event in ('os.mkdir', 'os.remove', 'os.rename', 'os.rmdir', 'os.chmod',
                         'os.chown', 'os.link', 'os.symlink', 'os.truncate', 'subprocess.Popen', 'socket.connect'):
                raise AssertionError('check attempted a side effect: ' + event)
        sys.addaudithook(no_writes)
        previous = sys.gettrace()
        try:
            with patch.object(sys, 'argv', ['repair-check', *self.args]), \
                    patch.object(os, 'fsync', side_effect=AssertionError('check fsync')), \
                    patch.object(os, 'write', side_effect=AssertionError('check write')), contextlib.redirect_stdout(output):
                sys.settrace(trace)
                exec(compile(code if code is not None else GENERATED_CHECK, '<repair-check>', 'exec'), namespace)
                self.assertTrue(bound)
                self.assertIs(namespace['loader'].modules['hermes-peer-broker.py'].state_api, namespace['m'])
                return json.loads(output.getvalue())
        finally:
            active = False
            sys.settrace(previous)
            if 'fd' in namespace:
                os.close(namespace['fd'])

    def test_exact_incident_is_read_only_and_does_not_claim_database_eligibility(self):
        result = self.check()
        self.assertTrue(result['eligible'])
        self.assertEqual(result['baseline'], 'd6a2125184a39c0b57903b854a7e441678322537')
        self.assertEqual(result['scope'], 'pre-migration-filesystem-manager-only')
        self.assertFalse(result['automaticRetry'])
        self.assertEqual(sum(command[:2] == ['/usr/bin/systemctl', 'show'] and '--all' not in command
                             for command in self.commands), 4)

    def test_omitted_empty_hooks_use_typed_proof_read_only_for_both_units(self):
        hooks = ('ExecStartPre', 'ExecStartPost', 'ExecCondition', 'ExecReload')
        for unit in self.values:
            for hook in hooks:
                del self.values[unit][hook]
                self.hook_proofs[(unit, hook)] = '{"type":"a(sasbttttuii)","data":[]}'
        self.assertTrue(self.check()['eligible'])
        self.assertEqual(len([cmd for cmd in self.commands if cmd[-1] in hooks]), 16)
        for unit in self.values:
            for hook in hooks:
                for bad in ('{"type":"as","data":[]}', '{"type":"a(sasbttttuii)","data":[[]]}',
                            '{"type":"a(sasbttttuii)","data":[["/evil",["/evil"],false,0,0,0,0,0,0,0]]}',
                            '{"type":"a(sasbttttuii)","data":null}', '{}',
                            subprocess.CalledProcessError(1, 'busctl', stderr='UnknownProperty')):
                    with self.subTest(unit=unit, hook=hook, bad=bad):
                        self.hook_proofs[(unit, hook)] = bad
                        with self.assertRaises((PermissionError, ValueError, subprocess.SubprocessError)):
                            self.check()
                self.hook_proofs[(unit, hook)] = '{"type":"a(sasbttttuii)","data":[]}'
        # Empty hook proof does not bypass other missing fields or env ordering.
        unit = state.WORKER
        original = self.values[unit].pop('MemoryMax')
        with self.assertRaises(PermissionError):
            self.check()
        self.values[unit]['MemoryMax'] = original
        self.values[unit]['EnvironmentFiles'], self.env_extra[unit] = self.env_extra[unit], self.values[unit]['EnvironmentFiles']
        with self.assertRaises(ValueError):
            self.check()

    @unittest.skipUnless(GENERATED_CHECK is not None, 'requires actual shell-generated code')
    def test_memory_inventory_is_complete_before_any_sibling_executes(self):
        for name in bootstrap.SOURCES:
            with self.subTest(name=name):
                code = GENERATED_CHECK.replace("bootstrap=types.ModuleType('bootstrap')",
                                               "sources.pop(" + repr(name) + ")\nbootstrap=types.ModuleType('bootstrap')")
                with self.assertRaises((KeyError, ValueError)):
                    self.generated_check(code)
        self.assertTrue(self.generated_check(GENERATED_CHECK)['eligible'])

    @unittest.skipUnless(GENERATED_CHECK is not None, 'requires actual shell-generated code')
    def test_read_only_existing_lock_and_dac_are_mandatory(self):
        lock = self.state / 'deploy.lock'
        lock.unlink()
        with self.assertRaises(FileNotFoundError):
            self.check()
        self.assertFalse(lock.exists(), 'check created its lock')
        self.write(lock, '')
        with lock.open('rb') as held:
            fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaises(BlockingIOError):
                self.check()
        for path, mode in ((lock, 0o644), (self.state, 0o777),
                           (self.systemd / state.WORKER, 0o666)):
            original = path.stat().st_mode & 0o777
            path.chmod(mode)
            with self.subTest(path=path), self.assertRaises(PermissionError):
                self.check()
            path.chmod(original)
        lock.unlink()
        lock.symlink_to(self.state / 'writers-fenced')
        with self.assertRaises(OSError):
            self.check()

    def test_owner_alive_refuses_without_signal_or_rewrite(self):
        self.owner_alive = True
        with self.assertRaisesRegex(ValueError, 'death'):
            self.check()

    def test_migration_boundary_and_adoption_are_never_retryable(self):
        for path in (self.candidate / '.release-sha', self.state / 'repair-adopted',
                     *(self.incident / name for name in ('migration-armed', 'migration-succeeded', 'forward-armed',
                                                         'to-target', 'succeeded', 'degraded', 'repair-adopted'))):
            with self.subTest(path=path.name):
                path.symlink_to(self.root / 'missing')
                with self.assertRaises(ValueError):
                    self.check()
                path.unlink()

    def test_strict_plan_and_protocol_evidence(self):
        path = self.incident / 'migration-plan.json'
        self.assertGreater(len(self.current_ids), len(self.plan['alreadyApplied']))
        for key, value in [('readOnly', 1), ('registryReadyWithoutWrites', False), ('pending', ['0118']),
                           ('alreadyApplied', self.current_ids),
                           ('applied', ['0117']), ('alreadyApplied', self.plan['alreadyApplied'][:-1]),
                           ('alreadyApplied', ['0001_fake.sql'] + self.plan['alreadyApplied'][1:])]:
            self.write(path, json.dumps({**self.plan, key: value}))
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.check()
        self.write(path, '{"readOnly":false,' + json.dumps(self.plan)[1:])
        with self.assertRaises(ValueError):
            self.check()
        self.write(path, json.dumps(self.plan))
        for path in (self.state / 'protocol2-transition.json', self.receipt, self.backup, self.incident / 'database-backup',
                     self.state / 'writers-fenced', self.incident / 'from-target', self.old / '.release-sha'):
            original = path.read_text()
            self.write(path, '' if path == self.backup else '{}')
            with self.subTest(path=path.name), self.assertRaises(ValueError):
                self.check()
            self.write(path, original)
        self.assertTrue(self.check()['eligible'])
        self.write(self.state / 'writer-controls' / bootstrap.SOURCES[0], 'changed')
        with self.assertRaises(ValueError):
            self.check()

    def test_manager_reload_or_pid_or_duplicate_fields_refuse(self):
        for extra in ('NeedDaemonReload=yes\n', 'MainPID=123\n', 'Job=1\n', 'Unknown=\n'):
            self.manager_extra = extra
            with self.assertRaises(ValueError):
                self.check()

    def test_unknown_or_duplicate_dropins_refuse_before_eligibility(self):
        unit = state.WORKER
        original = self.values[unit]['DropInPaths']
        unknown = self.systemd / (unit + '.d') / '99-admin.conf'
        self.write(unknown, '[Unit]\nConditionPathExists=\n')
        for suffix in (' ' + str(unknown), ' ' + original.split()[-1]):
            with self.subTest(suffix=suffix):
                self.values[unit]['DropInPaths'] = original + suffix
                with self.assertRaisesRegex(ValueError, 'Unknown effective unit input'):
                    self.check()

    def test_effective_fence_missing_reset_positive_or_trigger_only_refuse(self):
        unit = state.WORKER
        for rows in ([], [['ConditionPathExists', False, False, str(self.state / 'writers-fenced'), 0]],
                     [['ConditionPathExists', True, True, str(self.state / 'writers-fenced'), 0]],
                     [['ConditionPathExists', False, True, '/different/fence', 0]]):
            with self.subTest(rows=rows):
                self.conditions[unit] = rows
                with self.assertRaisesRegex(ValueError, 'Effective negative fence'):
                    self.check()
        # Even a known late input cannot reset the effective conditions. This
        # models a manager after parsing the reset, while exact 95 stays intact.
        late = self.systemd / (unit + '.d') / 'memory.conf'
        self.write(late, '[Unit]\nConditionPathExists=\n[Service]\nMemoryMax=1G\n')
        self.conditions[unit] = []
        with self.assertRaisesRegex(ValueError, 'Effective negative fence'):
            self.check()

    def test_reviewed_resources_remain_bound_and_cannot_hide_condition_reset(self):
        unit = state.WORKER
        memory = self.systemd / (unit + '.d') / 'memory.conf'
        self.write(memory, '[Service]\nMemoryMax=1G\nMemoryHigh=896M\n')
        self.assertTrue(self.check()['eligible'])
        for text in ('[Unit]\nConditionPathExists=\n[Service]\nMemoryMax=1G\n',
                     '[Service]\nMemoryHigh=2G\n'):
            self.write(memory, text)
            with self.subTest(text=text), self.assertRaises(ValueError):
                self.check()

    def test_missing_stale_and_malformed_effective_conditions_refuse(self):
        unit = state.WORKER
        valid = self.conditions[unit][0]
        for rows in (None, [valid, valid], [['ConditionPathExists', 0, 1, valid[3], 0]],
                     [['ConditionPathExists', False, True, valid[3]]]):
            self.conditions[unit] = rows
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                self.check()
        self.conditions[unit] = [valid]
        fence = self.systemd / (unit + '.d') / '95-aistudy-migration-fence.conf'
        self.values[unit]['DropInPaths'] = self.values[unit]['DropInPaths'].replace(' ' + str(fence), '')
        with self.assertRaises(ValueError):
            self.check()

    def test_complete_manager_parser_and_ordered_environment_fail_closed(self):
        unit = state.WORKER
        for extra in ('NeedDaemonReload=no\n', 'Unknown=\n', 'ExecStartEx=\n', 'malformed\n'):
            self.configuration_extra = extra
            with self.subTest(extra=extra), self.assertRaises(PermissionError):
                self.check()
        self.configuration_extra = ''
        original = self.values[unit]['EnvironmentFiles']
        for value in ('', '/unknown/env (ignore_errors=no)', self.env_extra[unit]):
            self.values[unit]['EnvironmentFiles'] = value
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.check()
        self.values[unit]['EnvironmentFiles'] = original
        del self.values[unit]['ProtectSystem']
        with self.assertRaises(PermissionError):
            self.check()

    def test_reload_pid_and_job_values_refuse_without_duplicate_fields(self):
        for key, value in (('NeedDaemonReload', 'yes'), ('MainPID', '123'), ('ControlPID', '123'), ('Job', '1')):
            with self.subTest(key=key):
                original = self.stopped[state.WORKER][key]
                self.stopped[state.WORKER][key] = value
                with self.assertRaises(ValueError):
                    self.check()
                self.stopped[state.WORKER][key] = original

    def test_wrong_guard_or_target_or_changed_wrapper_refuse(self):
        guard = self.state / 'migration-forward-only'
        original = guard.read_text()
        self.write(guard, '{}')
        with self.assertRaises(ValueError):
            self.check()
        self.write(guard, original)
        self.current.unlink()
        self.current.symlink_to(self.root / 'different')
        with self.assertRaisesRegex(ValueError, 'current target'):
            self.check()
        self.current.unlink()
        self.current.symlink_to(self.old)
        self.write(self.systemd / (state.WORKER + '.d') / '96-aistudy-writer-exec.conf', '[Service]\n')
        with self.assertRaisesRegex(ValueError, 'Historical fence'):
            self.check()


if __name__ == '__main__':
    unittest.main()
