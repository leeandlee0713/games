"""몸집 네 가지. 모든 치수는 주인공 몸에서 재고, 마디 높이에 맞춰 늘이고 줄인다"""
import numpy as np
from base import *
from cloth import Frame, drape, spow
from hero_wear import TOR
from skel import Skel, human

PI = np.pi
REF_Y = [-1, .0, .072, .467, .882, .900, .945, 1.110, 1.372, 1.444, 2.444]
CFG = dict(
    man=dict(b=dict(hip=.948, spine=.047, chest=.168, neck=.259, head=.062, sho=.139, shoy=.212, arm=.262, fore=.236, leg=.440, shin=.418, hipx=.076, hand=.96),
             H=.240, sq=1.09, wid=(1.02, 1.05, 1.08), dep=(1.02, 1.05, 1.06), limb=1.0, foot=1.0),
    woman=dict(b=dict(hip=.884, spine=.043, chest=.158, neck=.246, head=.058, sho=.117, shoy=.198, arm=.242, fore=.218, leg=.409, shin=.385, hipx=.070, hand=.86),
               H=.232, sq=.90, wid=(.98, .88, .90), dep=(.96, .90, .93), limb=.86, foot=.88, bust=.017),
    kid=dict(b=dict(hip=.600, spine=.034, chest=.122, neck=.186, head=.046, sho=.092, shoy=.150, arm=.176, fore=.160, leg=.274, shin=.250, hipx=.054, foot=.058, hand=.70),
             H=.224, sq=.82, wid=(.80, .86, .72), dep=(.84, .94, .81), limb=.76, foot=.74),
    elder=dict(b=dict(hip=.870, spine=.044, chest=.161, neck=.248, head=.050, sho=.128, shoy=.200, arm=.252, fore=.228, leg=.402, shin=.378, hipx=.073, hand=.94),
               H=.236, sq=1.03, wid=(1.0, 1.06, .99), dep=(1.0, 1.08, 1.0), limb=.94, foot=.96),
)


# 뒷머리와 두건 꼬리의 뼈마디. 머리 단위
TAIL = ((0, .55, -.47), (0, .15, -.53), (0, -.25, -.53), (0, -.70, -.50))


class Form:
    def __init__(self, kind):
        c = self.c = CFG[kind]
        self.kind = kind
        o, b = human(**c['b'])
        sk = self.sk = Skel(o, b)
        at = lambda n: sk.at(n)[1]
        self.gy = [-1 + at('footL') - .072, at('footL') - .072 * at('footL') / .072, at('footL'), at('kneL'), at('legL'), at('hip'), at('spine'), at('chest'), at('neck'), at('head'), at('head') + 1]
        self.gy[0], self.gy[1] = -1, 0
        self.H = c['H']
        self.sq = c['sq']
        self.CHIN = at('head') - .024 * self.H / .246
        self.Z0 = .006
        self.sx = Curve([(.80, c['wid'][0]), (.92, c['wid'][0]), (1.06, c['wid'][1]), (1.20, (c['wid'][1] + c['wid'][2] * 2) / 3), (1.32, c['wid'][2]), (1.40, 1.0 * c['limb']), (1.5, c['limb'])])
        self.sd = Curve([(.80, c['dep'][0]), (.92, c['dep'][0]), (1.06, c['dep'][1]), (1.24, c['dep'][2]), (1.36, c['dep'][2]), (1.40, c['limb']), (1.5, c['limb'])])
        self.sho = c['b']['sho'] / .139
        self.al = (c['b']['arm'] + c['b']['fore']) / .490
        self.ll = (c['b']['leg'] + c['b']['shin']) / .810
        self.k = c['limb']
        self.ft = c['foot']
        Y, s = self.Y, self.sho
        w = c['wid'][0]
        line = lambda *q: [(x * w, float(Y(y)), z * c['dep'][0]) for x, y, z in q]
        ch = lambda n, root, pts, kind: [sk.id(i) for i in sk.chain(n, root, pts, kind=kind)]
        self.skF = ch('skF', 'hip', line((0, .93, .085), (0, .50, .150)), 'skirt')
        self.skB = ch('skB', 'hip', line((0, .93, -.100), (0, .50, -.170)), 'skirt')
        self.skL = ch('skL', 'hip', line((-.128, .93, 0), (-.190, .50, 0)), 'skirt')
        self.skR = ch('skR', 'hip', line((.128, .93, 0), (.190, .50, 0)), 'skirt')
        self.tail = ch('tail', 'head', [self.body(np.array(p, float)) for p in TAIL], 'tail')
        self.cape = ch('cape', 'chest', [(0, float(Y(y)), z) for y, z in ((1.30, -.115), (1.05, -.155), (.78, -.180), (.52, -.200))], 'cape')
        self.end = ch('end', 'hip', line((-.055, .97, .105), (-.060, .80, .130)), 'sash')

    def Y(self, y):
        return np.interp(np.asarray(y, float), REF_Y, self.gy)

    def Yi(self, y):
        return np.interp(np.asarray(y, float), self.gy, REF_Y)

    def body(self, P):
        P = np.array(P, float)
        P[..., 1] = squat(P[..., 1], self.sq)
        return P * self.H + [0, self.CHIN, self.Z0]

    def tor(self, th, y, off=0.0, p=.93):
        th, y = np.broadcast_arrays(np.asarray(th, float), np.asarray(y, float))
        q = TOR(y)
        s, c = np.sin(th), np.cos(th)
        k, d = self.sx(y), self.sd(y)
        rz = np.where(c > 0, q[..., 1], q[..., 2]) * d + off
        if 'bust' in self.c:
            rz = rz + self.c['bust'] * bump(y, 1.215, .055) * np.maximum(c, 0) * bump(np.abs(s), .42, .42)
        return np.stack([(q[..., 0] * k + off) * spow(s, p), self.Y(y), q[..., 3] + rz * spow(c, p)], -1)

    def tw(self, arms=.55):
        i = self.sk.id
        ids = {-1: (i('clavL'), i('armL')), 1: (i('clavR'), i('armR'))}

        def f(P, *_):
            P = np.asarray(P, float).reshape(-1, 3)
            y, ax = self.Yi(P[:, 1]), np.abs(P[:, 0]) / self.sho
            W = np.zeros((len(P), NB))
            h, c = 1 - smooth(.93, 1.02, y), smooth(1.06, 1.18, y)
            W[:, i('hip')], W[:, i('chest')], W[:, i('spine')] = h, c, 1 - h - c
            a = smooth(.105, .22, ax) * smooth(1.18, 1.30, y) * arms
            k = smooth(.05, .13, ax) * smooth(1.24, 1.33, y) * (1 - a) * .55
            W *= (1 - a - k)[:, None]
            for s, (cl, ar) in ids.items():
                on = np.sign(P[:, 0]) == s
                W[on, ar] += a[on]
                W[on, cl] += k[on]
            nk = smooth(1.372, 1.43, y)
            W *= (1 - nk * .7)[:, None]
            W[:, i('neck')] += nk * .7
            return W
        return f

    def cw(self, over=1.0):
        """어깨에 두른 것의 무게"""
        i = self.sk.id

        def w(P, *_):
            P = np.asarray(P, float).reshape(-1, 3)
            W = np.zeros((len(P), NB))
            ax = np.abs(P[:, 0]) / self.sho
            a, c = drape(ax, self.Yi(P[:, 1]), over)
            W[:, i('chest')] = 1 - a - c
            for s, cl, ar in ((-1, i('clavL'), i('armL')), (1, i('clavR'), i('armR'))):
                on = np.sign(P[:, 0]) == s
                W[on, ar] += a[on]
                W[on, cl] += c[on]
            return W
        return w

    def kw(self, th, y):
        """치맛자락의 무게. 앞뒤와 양옆 네 뼈줄에 나눈다. y 는 주인공 몸에서 잰 높이"""
        th, y = np.asarray(th, float).ravel(), np.asarray(y, float).ravel()
        W = np.zeros((len(th), NB))
        c, s = np.cos(th), np.sin(th)
        a, b = smooth(.99, .84, y), smooth(.60, .38, y)
        W[:, self.sk.id('hip')] = 1 - a
        for d, bn in ((np.maximum(c, 0) ** 2, self.skF), (np.maximum(-c, 0) ** 2, self.skB), (np.maximum(-s, 0) ** 2, self.skL), (np.maximum(s, 0) ** 2, self.skR)):
            W[:, bn[0]] += a * (1 - b) * d
            W[:, bn[1]] += a * b * d
        return W

    def arm(self, sd):
        return Frame(self.sk, [f'arm{sd}', f'elb{sd}', f'hand{sd}'], root=f'clav{sd}', blend=.035 * self.al)

    def leg(self, sd):
        return Frame(self.sk, [f'leg{sd}', f'kne{sd}', f'foot{sd}'], root='hip', blend=.05 * self.ll)
