"""블렌더 안에서 돈다: build.py -- 뿌리 기록 [fast] 이름…"""
import importlib
import json
import os
import sys

arg = sys.argv[sys.argv.index('--') + 1:]
ROOT, OUT = arg[0], arg[1]
sys.path.insert(0, os.path.join(ROOT, 'tools', 'blender'))
import numpy as np
import bl
from head import MORPHS
from mats import FACE


def main():
    fast = 'fast' in arg[2:]
    bl.wipe()
    for name in arg[2:]:
        if name == 'fast':
            continue
        name, _, only = name.partition(':')
        r = importlib.import_module(name).build(fast, only) if only else importlib.import_module(name).build(fast)
        name = f'{name}-{only}' if only else name
        bl.log(name, '빚음')
        d = {}
        for p, m in r['parts'].items():
            o = m.done() if hasattr(m, 'done') else m
            if o['P'].min() < -2 or o['P'].max() > 3.2:
                bl.log('?? 너무 큼', p, o['P'].min(0).round(2), o['P'].max(0).round(2))
            if not fast and not o.get('baked'):
                a = bl.ao(o['P'], o['T'], .30, 40, o['N'])
                o['ao'] = o['ao'] * np.where(o['mat'] == FACE, 1, a)
            o['shut'] = o['morph'].get('shut', np.zeros_like(o['P']))
            for k in ('P', 'T', 'N', 'UV', 'W', 'mat', 'slot', 'line', 'ao', 'shut'):
                d[f'{p}/{k}'] = o[k]
            if set(o['morph']) & set(MORPHS):
                # 표정과 입모양. (점, 모양, 셋)
                d[f'{p}/mo'] = np.stack([o['morph'].get(k, np.zeros_like(o['P'])) for k in MORPHS], 1).astype(np.float32)
            if len(r['parts']) < 12 or p.endswith('/a'):
                bl.log(p, '점', len(o['P']), '세모', len(o['T']))
        d['info'] = json.dumps(dict(skel=r['skel'].dump(), parts=list(r['parts']), **r['info']))
        np.savez(os.path.join(ROOT, '.dev', 'bl', f'{name}.npz'), **d)


bl.run(main, OUT)
