"""English-only identity and audibility experiment; does not retime media."""
import array, hashlib, json, math, pathlib, re, resource, subprocess, sys, time, wave

d = pathlib.Path(sys.argv[1])
cli, model = d / 'build/bin/whisper-cli', d / 'ggml-tiny.en-q5_1.bin'
expected = json.loads((d / 'expected.json').read_text())
assert hashlib.sha256(model.read_bytes()).hexdigest() == (
    'c77c5766f1cef09b6b7d47f21b546cbddd4157886b3b5d6d4f709e91e66c7c2b')
NUM = dict(zip('0123456789', 'zero one two three four five six seven eight nine'.split()))
def words(s):
    return [NUM.get(t,t) for t in re.findall(r'[a-z0-9]+', s.lower())]
CLOCK = re.compile(r'\[(\d+:\d+:\d+\.\d+)\s*-->\s*(\d+:\d+:\d+\.\d+)\]\s*([^\r\n]+)')
def secs(stamp):
    h, m, s = map(float, stamp.split(':'))
    return 3600*h+60*m+s

def onset(path):
    # Explicitly restricted to clean, quiet pre-roll, single clear onset.
    # No onset can be used if word identity is not independently established.
    with wave.open(str(path), 'rb') as audio:
        assert (audio.getframerate(), audio.getnchannels(), audio.getsampwidth()) == (16000,1,2)
        a = array.array('h', audio.readframes(audio.getnframes()))
    if sys.byteorder != 'little':
        a.byteswap()
    n = 160  # 10 ms per nonoverlapping block
    energy=[math.sqrt(sum(x*x for x in a[i:i+n])/n)/32768
            for i in range(0,len(a)-n+1,n)]
    if max(energy[:40], default=1) > 0.010 or sum(energy[:40])/40 > .0015:
        return None, 'no clean pre-roll'
    first = next((k for k in range(40, len(energy)-30)
                  if energy[k] > .007 and sum(v>.007 for v in energy[k:k+9]) >= 5), None)
    if first is None or first >= 610:
        return None, 'no sustained onset away from boundaries'
    # Disallow an early click/tone/pulse that looks louder than the dialogue:
    # two disjoint activity islands shortly after onset leave timing ambiguous.
    for k in range(first+12, min(first+36,len(energy)-35)):
        if max(energy[k:k+22]) < .004 and max(energy[k+22:]) > .016:
            return None, 'separate prefix event or uncertain onset'
    return first/100, 'candidate'

all_errors=[]
results={}
for label, windows in expected.items():
    hits=0; start=time.monotonic(); plausible_segments=[]
    targets = expected['bareRight'] if label.startswith('bare') else expected['right']
    trace=[]
    for i, f in enumerate(windows):
        path = d/f'{label}-{i}.wav'
        child = subprocess.run([str(cli),'-m',str(model),'-l','en','-t','4',
                                '-np','-bo','2','-bs','2',str(path)],
                               capture_output=True,text=True,timeout=15,check=True)
        rows = CLOCK.findall(child.stdout)
        phrase = ' '.join(word for _,_,word in rows)
        desired = words(targets[i]['sentence'])
        # The fixture has one expected unique phrase per window. A real
        # candidate must search distractors/repeats across the cut, not assume it.
        identity=(len(set(desired))>=5 and words(phrase)==desired)
        point, reason=onset(path) if identity else (None, 'identity unproven')
        if identity and rows:
            plausible_segments.append(round(secs(rows[0][0])-f['audible'],3))
        details=''
        if point is not None:
            hits+=1
            err=round(point-f['audible'],3)
            all_errors.append(err)
            details=f' onset={point:.2f} true={f["audible"]:.3f} err={err:+.3f}s'
        trace.append(f'  {i+1}: {phrase!r}; {reason}{details}')
    results[label]=hits
    print(f'{label}: {hits}/3 window candidates; ASR onset errors {plausible_segments}; '
          f'{time.monotonic()-start:.2f}s including per-window process load', flush=True)
    print('\n'.join(trace),flush=True)
print(f'Peak child RSS {resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss} KiB.')
print('Candidate onset errors, seconds:',all_errors)

assert results == dict.fromkeys(expected, 0) | {'right':3}, results
assert len(all_errors)==3 and max(map(abs, all_errors)) <= .090, all_errors
