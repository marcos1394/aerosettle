import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenUnits, localDate, unixDate } from '../devnet/workorder/missionFields.ts';

test('mission reward uses exact SPL precision, optional decimal comma and existing cap', () => {
  assert.equal(tokenUnits('0.000001'), '1');
  assert.equal(tokenUnits('1,01'), '1010000');
  assert.equal(tokenUnits('10'), '10000000');
  for (const invalid of ['1.0000001','1e2','-1','0','', '10.000001','0,0.1'])
    assert.equal(tokenUnits(invalid), '');
});

test('local mission deadlines round trip at minute precision and reject missing days', () => {
  assert.equal(localDate(unixDate('2027-04-14T12:23')), '2027-04-14T12:23');
  assert.equal(unixDate('2027-02-30T12:23'), '');
  assert.equal(unixDate(''), '');
});
