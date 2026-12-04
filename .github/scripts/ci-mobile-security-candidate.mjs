// Nonproduction experiment. Never writes the repository's app manifest or
// overrides a dependency across a major version unsupported by its parent.
import {mkdir,readFile,writeFile,copyFile} from 'node:fs/promises';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
const root=join(process.env.RUNNER_TEMP??'', 'capacitor-security');
if(!process.env.RUNNER_TEMP)throw Error('RUNNER_TEMP required');
const work=join(root,'work'),evidence=join(root,'evidence');
await mkdir(work,{recursive:true});await mkdir(evidence,{recursive:true});
const original=JSON.parse(await readFile('mobile/package.json','utf8'));
const env={...process.env,npm_config_registry:'https://registry.npmjs.org/',npm_config_cache:join(root,'cache'),npm_config_fetch_timeout:'30000',npm_config_fetch_retries:'1'};
function npm(args,allowFailure=false){
  const r=spawnSync('npm',args,{cwd:work,env,encoding:'utf8',timeout:90000,maxBuffer:8*1024*1024});
  if(r.error)throw r.error;
  if(r.status!==0&&!allowFailure)throw Error('npm '+args.join(' ')+' exited '+r.status+' '+r.stderr.slice(-800));
  return r;
}
const packages=['@capacitor/cli','@capacitor/core','@capacitor/android','@capacitor/ios'];
const available={};
for(const p of packages){
  const values=JSON.parse(npm(['view',p+'@8','version','--json']).stdout);
  available[p]=(Array.isArray(values)?values:[values]).filter(v=>/^8\.\d+\.\d+$/.test(v));
}
const compare=(a,b)=>{const x=a.split('.').map(Number),y=b.split('.').map(Number);for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]-y[i];return 0;};
const base=original.devDependencies['@capacitor/cli'];
const common=available[packages[0]].filter(v=>packages.every(p=>available[p].includes(v))&&compare(v,base)>=0).sort(compare);
if(!common.length)throw Error('No matching stable same-major releases found');
const version=common.at(-1);
const cli=JSON.parse(npm(['view','@capacitor/cli@'+version,'dependencies','--json']).stdout);
const selection={baseline:base,candidate:version,tarRange:cli.tar??null,commonStableVersions:common};
await writeFile(join(evidence,'selection.json'),JSON.stringify(selection,null,2));
console.log('CAPACITOR SECURITY CANDIDATE',JSON.stringify(selection));
const candidate=structuredClone(original);
for(const p of packages){const map=p==='@capacitor/cli'?candidate.devDependencies:candidate.dependencies;map[p]=version;}
await writeFile(join(work,'package.json'),JSON.stringify(candidate,null,2));
await copyFile(join(work,'package.json'),join(evidence,'package.json'));
npm(['install','--package-lock-only','--ignore-scripts','--no-fund','--no-audit']);
await copyFile(join(work,'package-lock.json'),join(evidence,'package-lock.json'));
npm(['ci','--ignore-scripts','--no-fund','--no-audit']);
const audit=npm(['audit','--json'],true);
await writeFile(join(evidence,'npm-audit.json'),audit.stdout);
await writeFile(join(evidence,'audit-exit.txt'),String(audit.status));
const report=JSON.parse(audit.stdout);
console.log('AUDIT COUNTS',JSON.stringify(report.metadata?.vulnerabilities??{}));
for(const [name,v] of Object.entries(report.vulnerabilities??{}))console.log('AUDIT FINDING',JSON.stringify({name,severity:v.severity,range:v.range}));
if(audit.status!==0)throw Error('No qualified security remediation in tested coherent Capacitor 8 release; original manifest unchanged');
console.log('PASS candidate npm audit; native Android/iOS compilation and behavior still require verification');
