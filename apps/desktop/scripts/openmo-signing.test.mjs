import assert from 'node:assert/strict';
import { test } from 'node:test';
import { developerIdentities, developerIdRequirement, signingTeam } from './openmo-signing.mjs';

test('applies the Developer ID certificate policy to both bundled helpers and extensions', () => {
  for (const id of [undefined, 'dev.openmo.desktop.agent-activity', 'dev.openmo.desktop.desktop-widgets']) {
    const rule = developerIdRequirement('ABCDE12345', id);
    assert.ok(rule.includes('certificate 1[field.1.2.840.113635.100.6.2.6] exists'));
    assert.ok(rule.includes('certificate leaf[field.1.2.840.113635.100.6.1.13] exists'));
    assert.ok(rule.includes('certificate leaf[subject.OU] = "ABCDE12345"'));
    if (id) assert.ok(rule.endsWith('identifier "' + id + '"'));
  }
  assert.throws(() => developerIdRequirement('invalid'));
});

test('counts valid Developer ID application identities without returning personal data', () => {
  const row = '  1) ' + 'A'.repeat(40) + ' "Developer ID Application: Company (ABCDE12345)"';
  assert.equal(developerIdentities([row, row.replace('Application', 'Installer'), row + ' (expired)'].join('\n')), 1);
  assert.equal(developerIdentities('0 valid identities found'), 0);
});

test('requires hardened runtime and a real team identifier', () => {
  const signed = 'CodeDirectory v=20500 size=480 flags=0x10000(runtime) hashes=2+5\nTeamIdentifier=ABCDE12345\n';
  assert.equal(signingTeam(signed), 'ABCDE12345');
  assert.throws(() => signingTeam(signed.replace('runtime', 'adhoc')));
  assert.throws(() => signingTeam(signed.replace('ABCDE12345', 'not set')));
});
