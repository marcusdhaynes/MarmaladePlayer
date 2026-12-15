import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {test} from 'node:test';
import {CLOCK_FILTER, pictureProgress, readPictureClockCells} from './picture-clock.mjs';

test('rejects absent, old, and frozen pictures after seek', () => {
  const frame = (time, height=1080, path='live') => ({time,height,path});
  assert.equal(pictureProgress(frame(null),frame(60),60,1,1080),false);
  assert.equal(pictureProgress(frame(49.5),frame(50),60,1,1080),false);
  assert.equal(pictureProgress(frame(60),frame(60),60,1,1080),false);
  assert.equal(pictureProgress(frame(60),frame(60.25,720),60,1,1080),false);
  assert.equal(pictureProgress(frame(60),frame(60.25,1080,'file'),60,1,1080),false);
  assert.equal(pictureProgress(frame(60),frame(60.25),60,1,1080),true);
  assert.equal(pictureProgress(frame(60,720),frame(60.25,720),60,1,360),true);
});

test('decodes actual compressed and rescaled movie pixels; rejects missing guards', t => {
  const dir = mkdtempSync(join(tmpdir(),'marmalade-picture-clock-'));
  t.after(() => rmSync(dir,{force:true,recursive:true}));
  const movie = join(dir,'clock.webm');
  execFileSync('ffmpeg',['-v','error','-filter_complex_threads','1',
    '-f','lavfi','-i','testsrc2=size=1920x1080:rate=24',
    '-f','lavfi','-i','color=size=512x32:rate=24','-filter_complex',CLOCK_FILTER,
    '-t','8','-an','-c:v','libvpx-vp9','-threads','4','-row-mt','1',
    '-deadline','realtime','-cpu-used','8','-b:v','8M','-y',movie],{timeout:60000});
  for(const height of [1080,720,360]){
    const width = height*16/9;
    for (const [at, expected] of [[0,0],[1.30,1.25],[5.55,5.5],[7.80,7.75]]) {
      const bytes=execFileSync('ffmpeg',['-v','error','-threads','2','-ss',String(at),'-i',movie,
        '-filter_threads','1','-vf','scale='+width+':'+height+',format=gray',
        '-frames:v','1','-f','rawvideo','-threads','1','pipe:1'],{maxBuffer:3e6});
      const read=Array.from({length:16},(_,i)=>bytes[Math.floor(48*height/1080)*width+Math.floor((48+32*i)*width/1920)]);
      assert.equal(readPictureClockCells(read),expected,height+'p at '+at);
      read[0]=0;
      assert.equal(readPictureClockCells(read),null,'damaged guard');
    }
  }
});
