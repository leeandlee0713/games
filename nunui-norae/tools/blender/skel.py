"""뼈대. 팔은 비스듬히 벌린 채 빚고, 놀이에서는 아래로 늘어뜨린 자세가 0 이다"""
import numpy as np
from base import euler

NAMES = ['hip', 'spine', 'chest', 'neck', 'head',
         'clavL', 'armL', 'elbL', 'handL', 'clavR', 'armR', 'elbR', 'handR',
         'legL', 'kneL', 'footL', 'toeL', 'legR', 'kneR', 'footR', 'toeR', 'prop']
for s in 'LR':
    for f in ('th', 'in', 'mi', 'ri', 'pi'):
        NAMES += [f'{f}1{s}', f'{f}2{s}']
PARENT = dict(spine='hip', chest='spine', neck='chest', head='neck', prop='handR')
for s in 'LR':
    PARENT.update({f'clav{s}': 'chest', f'arm{s}': f'clav{s}', f'elb{s}': f'arm{s}', f'hand{s}': f'elb{s}',
                   f'leg{s}': 'hip', f'kne{s}': f'leg{s}', f'foot{s}': f'kne{s}', f'toe{s}': f'foot{s}'})
    for f in ('th', 'in', 'mi', 'ri', 'pi'):
        PARENT.update({f'{f}1{s}': f'hand{s}', f'{f}2{s}': f'{f}1{s}'})


class Skel:
    """offs 는 어미뼈에서 떨어진 거리, bind 는 빚을 때의 꺾임(라디안 x,y,z)"""

    def __init__(self, offs, bind=None, extra=(), names=NAMES, parent=PARENT):
        self.names = list(names)
        self.parent = dict(parent)
        self.off = dict(offs)
        self.bind = dict(bind or {})
        self.chains = []
        for c in extra:
            self.chain(*c)
        self.solve()

    def chain(self, name, root, pts, **k):
        """머리카락과 옷자락의 뼈줄. pts 는 빚은 자리(온몸 기준)"""
        self.solve()
        p = root
        ids = []
        inv = np.linalg.inv(self.world[root])
        for i, q in enumerate(pts):
            n = f'{name}{i}'
            self.names.append(n)
            self.parent[n] = p
            self.off[n] = (inv @ np.r_[q, 1])[:3]
            self.solve()
            inv = np.linalg.inv(self.world[n])
            ids.append(n)
            p = n
        self.chains.append(dict(name=name, root=root, bones=[self.names.index(i) for i in ids], **k))
        return ids

    def solve(self):
        self.world = {}
        for n in self.names:
            if n not in self.off:
                self.off[n] = np.zeros(3)
            M = np.eye(4)
            M[:3, :3] = euler(*self.bind.get(n, (0, 0, 0)))
            M[:3, 3] = self.off[n]
            p = self.parent.get(n)
            self.world[n] = (self.world[p] @ M) if p else M

    def at(self, n):
        return self.world[n][:3, 3]

    def id(self, n):
        return self.names.index(n)

    def dump(self):
        return dict(names=self.names, parent=[self.names.index(self.parent[n]) if n in self.parent else -1 for n in self.names],
                    off=[[round(float(x), 5) for x in self.off[n]] for n in self.names],
                    bind=[[round(float(x), 5) for x in self.bind.get(n, (0, 0, 0))] for n in self.names], chains=self.chains)


def human(hip=.900, spine=.045, chest=.165, neck=.262, head=.072, sho=.148, shoy=.222, arm=.258, fore=.232, leg=.415, shin=.395, hipx=.080, foot=.075, splay=.72, hand=1.0, neckz=-.020, headz=.018):
    o = dict(hip=(0, hip, 0), spine=(0, spine, 0), chest=(0, chest, -.006), neck=(0, neck, neckz), head=(0, head, headz))
    b = {}
    for s, k in (('L', -1), ('R', 1)):
        o[f'clav{s}'] = (k * .028, shoy - .006, .002)
        o[f'arm{s}'] = (k * (sho - .028), .006, -.012)
        o[f'elb{s}'] = (0, -arm, 0)
        o[f'hand{s}'] = (0, -fore, .002)
        o[f'leg{s}'] = (k * hipx, -.018, 0)
        o[f'kne{s}'] = (0, -leg, .004)
        o[f'foot{s}'] = (0, -shin, -.012)
        o[f'toe{s}'] = (0, -foot * .72, .118)
        b[f'arm{s}'] = (0, 0, k * splay)
        h = hand
        # 손가락 자리(손목 기준, 손바닥은 몸 쪽을 본다)
        for f, z, y, l in (('in', .029, -.088, .040), ('mi', .0095, -.092, .044), ('ri', -.0095, -.088, .041), ('pi', -.027, -.080, .033)):
            o[f'{f}1{s}'] = (0, y * h, z * h)
            o[f'{f}2{s}'] = (0, -l * h, 0)
        o[f'th1{s}'] = (-k * .010 * h, -.030 * h, .026 * h)
        o[f'th2{s}'] = (-k * .004 * h, -.032 * h, .022 * h)
    o['prop'] = (0, -.092 * hand, .012)
    return o, b
