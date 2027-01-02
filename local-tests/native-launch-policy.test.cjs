const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, 'native-launch.cjs'), 'utf8');
const preflight = source.slice(0, source.indexOf('const root='));
function check(foreground, consent) {
  const env = { BAYS_CODE_PATH: '/fixture/Code' };
  if (consent !== undefined) env.BAYS_ALLOW_TEST_FOCUS = consent;
  vm.runInNewContext(preflight, {
    process: { platform: 'darwin', env },
    require(name) {
      if (name === 'node:child_process') return {
        spawn() { throw Error('Preflight must not launch a window'); },
        execFileSync(executable) { return executable.includes('PlistBuddy') ? 'com.microsoft.VSCode\n' : foreground+'\n'; },
      };
      if (name === 'node:fs') return { existsSync: () => true };
      return require(name);
    },
  });
}
test('native launch refuses another foreground app by default', () => {
  assert.throws(() => check('other.app'), /Native UI launch refused/);
});
test('native launch accepts Code already foreground', () => {
  assert.doesNotThrow(() => check('com.microsoft.VSCode'));
});
test('explicit test-window focus consent permits isolated launch', () => {
  assert.doesNotThrow(() => check('other.app', '1'));
});
test('non-explicit focus values do not grant consent', () => {
  for (const value of ['0', 'true', 'yes', '']) assert.throws(() => check('other.app', value), /Native UI launch refused/);
});
test('focus consent changes only fresh-instance dispatch, preserving isolation arguments', () => {
  const line = source.split('\n').find(line => line.includes("child=spawn('/usr/bin/open'"));
  const expression = line.split("spawn('/usr/bin/open',")[1].split(',{stdio:')[0];
  for (const approved of [false, true]) {
    const args = vm.runInNewContext(expression, { allowTestFocus: approved, path, code: '/fixture/Code.app/Contents/MacOS/Code', args: ['--user-data-dir=/fixture/profile','--extensions-dir=/fixture/extensions','--new-window'] });
    assert.equal(args.includes('-g'), !approved);
    assert.ok(args.includes('-n'));
    assert.ok(args.includes('--new-window'));
    assert.ok(args.includes('--user-data-dir=/fixture/profile'));
    assert.ok(args.includes('--extensions-dir=/fixture/extensions'));
  }
});
