import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const java = fs.readFileSync(new URL('../android/app/src/main/java/com/somniel/sur/marmaladeum/MainActivity.java', import.meta.url), 'utf8');
test('SUR origin and native bridge guard', () => {
  assert.match(java, /APP_ORIGIN = "https:\/\/localhost"/);
  assert.match(java, /if \(!mainFrame \|\| !trustedOrigin\(origin\) \|\| !trustedPage\(\)\) return;/);
  assert.match(java, /web, "SurNativeTransport", onlyApp/);
  assert.doesNotMatch(java, /addJavascriptInterface\(/);
  assert.match(java, /if \(!r.isForMainFrame\(\) \|\| trustedOrigin\(r.getUrl\(\)\)\) return false;/);
  assert.match(java, /if \(!trustedPage\(\) \|\| !trustedOrigin\(r.getOrigin\(\)\)/);
  assert.match(java, /else \{ r.deny\(\); return; \}/);
  assert.match(java, /q == pendingPermissionCode && pendingPermission != null/);
});
test('document-start shim retains command shape and is absent in subframe', () => {
  const start = java.indexOf('    WebViewCompat.addDocumentStartJavaScript(web,');
  const part=java.slice(start,java.indexOf('        onlyApp);',start));
  const script=[...part.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(m=>JSON.parse('"'+m[1]+'"')).join('');
  const messages=[];
  const top={SurNativeTransport:{postMessage:m=>messages.push(JSON.parse(m))}};top.top=top;
  vm.runInNewContext(script,{window:top});
  top.SurNative.enterPip(16,9);
  top.SurNative.reportPlayback('{"playing":true}');
  assert.deepEqual(messages,[['enterPip',16,9],['reportPlayback','{"playing":true}']]);
  const sub={top,SurNativeTransport:top.SurNativeTransport};
  vm.runInNewContext(script,{window:sub});
  assert.equal('SurNative' in sub,false);
});
