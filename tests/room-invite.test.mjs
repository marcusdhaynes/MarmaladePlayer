import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const source=html.match(/  function inviteUrl\(code\) \{[\s\S]*?\n  \}/)?.[0];
assert.ok(source,'Test must exercise the actual room-link generator');
const room='WH2C6DHK27SK';
const expected='https://marmaladeum.com/?room='+room;
function invite(href,platform={},code=room){
  return runInNewContext(source+'\ninviteUrl(code)',{URL,window:{location:{href},...platform},code});
}
test('every public mirror and packaged platform shares only the official domain',()=>{
  for(const href of [
    'https://marmaladeum.com/?host=old#private','https://www.marmaladeum.com/',
    'https://marcusdhaynes.github.io/MarmaladePlayer/?room=OLD#debug',
    'https://example.test/MarmaladePlayer/','tauri://localhost/',
    'https://tauri.localhost/','capacitor://localhost/','file:///app/index.html'
  ])assert.equal(invite(href),expected,href);
  assert.equal(invite('https://localhost/',{Capacitor:{isNativePlatform:()=>true}}),expected);
  assert.equal(invite('http://localhost:1420/',{__TAURI_INTERNALS__:{}}),expected);
});
test('local browser test links preserve their isolated origin and remove old query/hash',()=>{
  for(const origin of ['http://127.0.0.1:5173','http://localhost:8080','http://[::1]:5173']){
    assert.equal(invite(origin+'/test/?host=old#private'),origin+'/test/?room='+room);
  }
});
test('room value cannot inject another parameter or fragment',()=>{
  const u=new URL(invite('https://marcusdhaynes.github.io/MarmaladePlayer/',{},'A&B#C'));
  assert.equal(u.origin,'https://marmaladeum.com');
  assert.deepEqual([...u.searchParams],[['room','A&B#C']]);
  assert.equal(u.hash,'');
});
