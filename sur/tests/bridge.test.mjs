import {test} from 'node:test'; import assert from 'node:assert';
import {createRequire} from 'node:module';
const {getRoom} = createRequire(import.meta.url)('../bridge/sur-bridge.js');
test('deep-link room parsing matches native-entry.js rules', () => {
  assert.equal(getRoom('marmaladeplayer://join/ABCD2345'), 'ABCD2345');
  assert.equal(getRoom('marmaladeplayer://join/abcd2345efgh'), 'ABCD2345EFGH');
  assert.equal(getRoom('https://marmaladeum.com/?room=ABCD2345'), 'ABCD2345');
  assert.equal(getRoom('https://marcusdhaynes.github.io/Marmaladeum/?room=ABCD2345'), 'ABCD2345');
  assert.equal(getRoom('marmaladeplayer://join/SHORT'), '');
  assert.equal(getRoom('marmaladeplayer://join/ABCD234!'), '');
  assert.equal(getRoom('https://marmaladeum.com/'), '');
  assert.equal(getRoom('not a url'), '');
});
