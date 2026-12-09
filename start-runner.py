"""Keep the GitHub runner hidden; Task Scheduler owns this process."""
import os
from pathlib import Path
import subprocess
import sys

runner = Path(os.environ['LOCALAPPDATA']) / 'KamalanBusRunner'
env = dict(os.environ)
env['TPASS_PYTHON'] = str(Path(sys.executable).with_name('python.exe'))
env['ACTIONS_RUNNER_HOOK_JOB_STARTED'] = str(Path(__file__).with_name('runner-job-guard.sh'))
git_dir = Path.home() / '.cache/codex-runtimes/codex-primary-runtime/dependencies/native/git'
env['PATH'] = str(git_dir / 'usr/bin') + os.pathsep + str(git_dir / 'cmd') + os.pathsep + env['PATH']
with (runner / 'listener.out.log').open('a') as out:
    result = subprocess.run([str(runner / 'bin/Runner.Listener.exe'), 'run'], cwd=runner,
                            env=env, stdout=out, stderr=out,
                            creationflags=subprocess.CREATE_NO_WINDOW)
sys.exit(result.returncode)
