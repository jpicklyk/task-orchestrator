// Decision 0024: the seat skill gate refuses a shell write like an Edit. lib/shell-writes.mjs classifies a Bash or
// PowerShell command: a known read passes, everything else (and any write marker) is a write.
// Oracles: the classification stated in the module header and in the PR body of #870, and the review of #870.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isShellWrite } from '../lib/shell-writes.mjs';

const BS = String.fromCharCode(92);

const BASH_READS = [
  'git status',
  'git -C D:/x log --oneline -5',
  'git diff HEAD~1 -- a.js',
  'git diff 2>&1',
  'git config --get user.name',
  'git branch',
  'git tag -l',
  'ls -la',
  'ls > /dev/null',
  'cat a.txt | grep foo | wc -l',
  'grep -rn ">" src',
  'cd D:/x && git log',
  'find . -name "*.js"',
  'FOO=1 git status',
  'node --test "D:/x/*.test.mjs"',
  'node --check a.mjs',
  'node --version',
  'echo hi >&2',
];
const BASH_WRITES = [
  'echo hi > out.txt',
  'echo a >> b',
  'rm -rf x',
  'git commit -m x',
  'git branch -D x',
  'git config user.name x',
  'git config --get-regexp x --add y z',
  'git config --unset user.name',
  'git config --replace-all a b',
  'git diff --output=x',
  'sed -i s/a/b/ f',
  'ls $(rm x)',
  'cat a | tee b',
  'find . -delete',
  'node script.mjs',
  'node script.mjs --test',
  'node -e "require(1)"',
  'node --eval "x"',
  'node -p "1"',
  'node --test --test-reporter-destination=out.txt a.test.mjs',
  './gradlew test',
  '../tools/build.sh',
  'tree -o out',
  'rg --pre ./evil x',
  'python -c "open(1)"',
];
const PS_READS = [
  'Get-ChildItem -Recurse | Where-Object { $_.Length -gt 0 }',
  'Get-Content a.txt | Select-String foo',
  '(Get-Content a.txt).Length',
  'Test-Path a; ls',
  'Get-Content a > $null',
  'git status',
  '& Get-ChildItem',
];
const PS_WRITES = [
  'Set-Content a.txt "x"',
  'Remove-Item x',
  'Get-Content a > b.txt',
  '[IO.File]::WriteAllText("a","b")',
  'New-Item -ItemType File a',
  './gradlew test',
  '.' + BS + 'gradlew.bat build',
  '..' + BS + 'tools' + BS + 'run.ps1',
  '& ./build.ps1',
  '. ./profile.ps1',
  '$null = New-Item foo.txt',
  '$x = Remove-Item foo',
];

test('bash: known reads pass', () => {
  for (const c of BASH_READS) assert.equal(isShellWrite(c, 'bash'), false, c);
});

test('bash: writes, program paths, eval flags and write options count as writes', () => {
  for (const c of BASH_WRITES) assert.equal(isShellWrite(c, 'bash'), true, c);
});

test('powershell: known reads, member access and expressions pass', () => {
  for (const c of PS_READS) assert.equal(isShellWrite(c, 'powershell'), false, c);
});

test('powershell: cmdlet writes, relative program paths, & and . invocations, and assigned commands count as writes', () => {
  for (const c of PS_WRITES) assert.equal(isShellWrite(c, 'powershell'), true, c);
});

test('an empty or non-string command is no write; the default shell is bash', () => {
  assert.equal(isShellWrite(''), false);
  assert.equal(isShellWrite(undefined), false);
  assert.equal(isShellWrite('rm x'), true);
});
