"""마을 사람과 감시관의 옷"""
import numpy as np
import hand
from base import *
from cloth import *
from folk_gear import *
from hair import lock
from hero_wear import out
from layout import FOLK as R
from mats import *


class Tailor(Gear):
    def __init__(self, f):
        self.f, self.sk = f, f.sk
        self.m = Mesh()
        self.glove = False

    def far(self):
        return LOD[0] < .4

    def lie(self, G, th, y, up=.35, k=.6):
        """거죽 G(각도, 높이) 위에 눕힌 띠의 자리와 바깥 방향"""
        th, y = np.asarray(th, float), np.asarray(y, float)
        e = .004
        n = unit(np.cross(G(th + e, y) - G(th - e, y), G(th, y + e) - G(th, y - e)))
        o = out(th)
        n = n * np.sign((n * (o + [0, .8, 0])).sum(-1, keepdims=True))
        return G(th, y), unit(n * k + (o + [0, up, 0]) * (1 - k))

    def inner(self, y1=1.10, lay=0.0):
        """속저고리. 겉깃 안쪽으로 속깃 한 겹이 나란히 보이고, 그 안은 살갗이다"""
        if self.far():
            return
        m, f, tw = self.m, self.f, self.f.tw()
        yt = Curve([(-3.2, 1.413), (-1.25, 1.412), (-.86, 1.398), (-.58, 1.358), (-.30, 1.296), (-.02, 1.236), (.28, 1.296), (.58, 1.358), (.86, 1.398), (1.25, 1.412), (3.2, 1.413)])
        wrap = lambda th: (np.asarray(th) + PI) % (2 * PI) - PI
        dp = lambda y: .0045 + .004 * bump(y, 1.37, .03)

        def g(U, V):
            th = U * 2 * PI + PI
            y = mix(yt(wrap(th)), y1, V)
            return f.tor(th, y, dp(y))
        two = {} if self.far() else dict(lin=(fl('plain'), CLOTH), th=.0016, lips=(1, 0), slot2=UND)
        tube(m, g, 30, 6, lambda U, V: tw(g(U, V)), fl('plain'), CLOTH, slot=UND, **two)
        if self.far():
            return
        ya = np.array([1.224, 1.250, 1.296, 1.350, 1.392])
        A = Curve([(1.15, -.38), (1.200, -.17), (1.245, .02), (1.296, .29), (1.350, .56), (1.392, .84)])
        G = lambda th, y: f.tor(th, y, dp(y) + .0030)
        th = np.linspace(1.22, 2 * PI - 1.22, 7)
        for sg in (-1, 1):
            t = np.r_[sg * A(ya), th if sg > 0 else -th]
            y = np.r_[ya, 0 * th + 1.411]
            p, n = self.lie(lambda a, b, d=.0022 * (sg > 0): f.tor(a, b, dp(b) + .0026 + d + lay - .0062 * smooth(1.246, 1.226, b)), t, y, .30, .55)
            strap(m, p, n, .023 * f.k ** .5, lambda P, t: tw(P), tx('collar', 1, .9), CLOTH, .0036, n=26, slot=UND)

    def jacket(self, tex='jack', slot=TOP, coll=True, off=.012, hi=0.0, cs=TRM):
        m, f, tw = self.m, self.f, self.f.tw()
        A = Curve([(.97, -.86), (1.06, -.62), (1.15, -.20), (1.22, .12), (1.30, .48), (1.36, .74), (1.405, 1.0)])
        B = Curve([(.97, .90), (1.06, .70), (1.15, .30), (1.22, -.02), (1.30, -.42), (1.36, -.70), (1.405, -1.0)])
        # 어깨에서 소매로 매끄럽게 이어지도록 어깨 끝을 넓힌다
        sh = lambda th, y: (.026 * bump(y, 1.368, .024) + .008 * bump(y, 1.330, .032)) * np.abs(np.sin(th)) ** 3

        def g(U, V):
            y = mix(1.402, .985, V)
            a, b = A(y), B(y)
            th = a + (2 * PI + b - a) * U
            wr = .0028 * np.sin(th * 7 + V * 6) * smooth(.35, .8, V) * smooth(1.05, .92, V)
            return f.tor(th, y, off + .006 * (1 - smooth(0, .13, U)) * (.2 + .8 * smooth(1.07, 1.15, y)) - .002 * smooth(.88, 1, U) + wr + sh(th, y))
        far = self.far()
        us, vs = (keep([0, .05, .13, .24, .37, .50, .63, .76, .87, .95, 1]), keep([0, .12, .28, .46, .72, 1])) if far else (32, 11)
        shell(m, g, us, vs, lambda U, V: tw(g(U, V)), tx(tex), fl('plain'), CLOTH, CLOTH, .004, slot, UND)
        if not coll:
            return
        ya = np.linspace(1.030, 1.374, 8)
        th = np.linspace(1.36, 2 * PI - 1.36, 9)
        yb = 1.401 + (.013 + hi) * np.sin((th - 1.36) / (2 * PI - 2.72) * PI) ** .7
        yc = np.linspace(1.374, 1.16, 5)
        t_, y_ = np.r_[A(ya), th, B(yc) + 2 * PI], np.r_[ya, yb, yc]
        o_ = np.r_[off + .0088 - .0062 * smooth(1.120, 1.076, ya) - .0050 * smooth(1.070, 1.045, ya), off + .0082 + 0 * th, off + .0045 + 0 * yc]
        up = smooth(1.33, 1.39, y_)
        G = lambda a, b: f.tor(a, np.minimum(b, 1.43), o_ + sh(a, b))
        p, n = self.lie(G, t_, y_, .30, .0)
        _, n2 = self.lie(G, t_, y_, .60, .80)
        n = unit(n * (1 - up[:, None]) + n2 * up[:, None])
        strap(m, p, n, .040 * f.k ** .5, lambda P, t: tw(P), tx('collar'), CLOTH, .0052, n=80 if far else 46, slot=cs)

    def lower(self, tex, y1, flare, us, vs, slot=LOW, open_=.30, nf=9, amp=.010, lin=True, top=.998, off=.020, ragged_=.0):
        """허리 아래 자락. 앞에서 여민다"""
        m, f = self.m, self.f
        L = top - y1

        def g(U, V):
            th = open_ + (2 * PI - open_ * .4) * U
            y = top - L * V
            b = f.tor(th, np.maximum(y, .885), off + .007 * (1 - smooth(0, .10, U)))
            fo = amp * np.sin(th * nf + .8) * smooth(.05, .9, V) * (.6 + .6 * V)
            q = b + out(th) * (flare * V ** 1.2 * f.ll * (1 + .25 * np.abs(np.sin(th))) + fo)[..., None]
            q[..., 1] = f.Y(y - ragged_ * np.abs(np.sin(th * 5.3)) * V)
            return q
        W = lambda U, V: f.kw(open_ + (2 * PI - open_ * .4) * U, top - L * V)
        if lin:
            shell(m, g, us, vs, W, tx(tex), fl('plain'), CLOTH, CLOTH, .0045, slot, slot)
        else:
            P, N, T, Q = sheet(g, seg(us), seg(vs))
            fp = ((P - [0, 0, 0]) * N * [1, 0, 1]).sum() < 0
            m.add(P, T, tx(tex)(Q[..., 0], Q[..., 1]), W(Q[..., 0], Q[..., 1]), CLOTH, -N if fp else N, slot, flip=fp)

    def skirt(self, y1=.105, flare=.112):
        """발등까지 오는 주름치마"""
        m, f = self.m, self.f
        top = 1.02
        n = 18

        def g(U, V):
            th = U * 2 * PI + PI
            y = top - (top - y1) * V
            b = f.tor(th, np.maximum(y, .885), .018)
            pl = np.abs(np.sin(U * n * PI)) ** .7
            q = b + out(th) * (flare * f.ll * V ** 1.15 + (pl - .5) * (.006 + .022 * V))[..., None]
            q[..., 1] = f.Y(y)
            return q
        us = np.sort(np.concatenate([np.arange(n) / n, (np.arange(n) + .16) / n, (np.arange(n) + .5) / n, (np.arange(n) + .86) / n, [1.0]])) if LOD[0] == 1 else np.linspace(0, 1, (n if self.far() else n * 2) + 1)
        a = LOD[0]
        P, N, T, Q = sheet(g, us, seg(10, 3), period=True)
        if ((P - P[:-1].mean(0)) * N).sum() < 0:
            N, T = -N, T[:, ::-1]
        th = Q[..., 0] * 2 * PI + PI
        m.add(P, T, R['skirt'](Q[..., 0], Q[..., 1]), f.kw(th, top - (top - y1) * Q[..., 1]), CLOTH, N, LOW, ao=.80 + .20 * np.abs(np.sin(Q[..., 0] * n * PI)))

    def sash(self, y=1.030, h=.082, slot=SSH, tex='sash', base=.0255, low=.0060):
        """허리띠. 아래로 갈수록 조금 벌어져 옷자락 끝을 덮는다"""
        f, tw = self.f, self.f.tw()
        g = lambda U, V: f.tor(U * 2 * PI + PI, mix(y + h / 2, y - h / 2, V), base + .0035 * np.sin(V * PI * 4 + 2 * np.sin(U * 6.28)) * np.sin(V * PI) ** .5 + .006 * np.sin(V * PI) + low * smooth(.42, .98, V))
        tube(self.m, g, 30, 8, lambda U, V: tw(g(U, V)), tx(tex), CLOTH, lin=(fl('plain'), CLOTH), th=.004, slot=slot)

    def tie(self, y=1.030, h=.082, slot=SSH, knot=-.42, over=None):
        """띠의 매듭과 늘어뜨린 두 끝. 조끼나 앞치마를 두른 사람은 하지 않는다"""
        m, f, tw = self.m, self.f, self.f.tw()
        c = f.tor(knot, y - .002, .0365)
        o = out(knot)
        # 띠가 모여드는 매듭 한 덩이와 그 위를 세로로 감은 한 겹
        t = np.array([np.cos(knot), 0, -np.sin(knot)])
        up = np.array([0, 1.0, 0])
        kk = h / .082 * f.k ** .5
        kr = Curve([(0, .0330), (.16, .0300), (.38, .0225), (.5, .0205), (.62, .0225), (.84, .0300), (1, .0330)])

        def kn(U, V):
            a = U * 2 * PI
            r = kr(V) * kk * (1 + .050 * np.sin(a * 6 + V * 2.4))
            x = (V - .5) * .092 * kk
            return c + t * x[..., None] - o * (.0155 * np.abs(2 * V - 1) ** 1.6)[..., None] + up * (np.sin(a) * r * 1.02)[..., None] + o * (np.cos(a) * r * .56)[..., None]
        tube(m, kn, 24, 8, lambda U, V: tw(kn(U, V)), tx('sash', .3, 1), CLOTH, slot=slot)
        a = np.linspace(0, 2 * PI, 13)
        if not self.far():
            strap(m, c + up * (np.sin(a) * .0265 * kk)[:, None] + o * (np.cos(a) * .0185 * kk)[:, None], up * np.sin(a)[:, None] + o * np.cos(a)[:, None], .026 * kk, lambda P, u: tw(P), tx('sash', .2, .8, .1, .1), CLOTH, .0042, n=20, slot=slot, closed=True, puff=.0030)
        from hero import chainW
        gy = np.linspace(.2, 1.2, 101)

        def push(V, L):
            """그 높이의 옷자락보다 한 겹 바깥"""
            w = .002 + .042 * V
            if over is None:
                return w
            y_ = np.interp(c[1] - .012 - L * V, f.Y(gy), gy)
            b = f.tor(knot, np.maximum(y_, .885), over(y_))
            return np.maximum(w, ((b - c) * o).sum(-1) + .013 * smooth(0, .25, V))
        for dx, L, ph in ((-.012, .26, 0), (.020, .20, 1.3)):
            L = L * f.ll
            e = lambda U, V, dx=dx, L=L, ph=ph: c + t * ((U - .5) * mix(.022, .050, smooth(0, .3, V)) + dx * (1 + V * 1.6))[..., None] + o * (push(V, L) + .006 * np.sin(U * 5 + ph) * V)[..., None] + np.stack([0 * V, -.012 - L * V, 0 * V], -1)
            shell(m, e, 3, 9, lambda U, V: chainW(np.zeros((U.size, 3)), V.ravel(), self.sk.id('hip'), f.end), tx('end'), tx('end'), CLOTH, CLOTH, .003, slot, slot)

    def belt(self, y=1.018, w=.036, r=.029, buckle=True):
        m, f, tw = self.m, self.f, self.f.tw()
        th = np.linspace(0, 2 * PI, 21)
        yy = y - .008 * np.cos(th)
        strap(m, f.tor(th, yy, r), out(th), w, lambda P, t: tw(P), tx('belt'), LEATHER, .0055, n=36, closed=True, slot=LTH)
        if not buckle:
            return
        c = f.tor(0, y - .008, r + .008)
        n = np.array([0, 0, 1.0])
        lathe(m, c, n, [(.030, -.006), (.030, .002), (.027, .005), (.021, .005), (.019, .002), (.019, .004), (.012, .0085), (0, .010)], lambda P: tw(P), fl('metal'), METAL, 8, slot=MTL)

    # ── 팔 ──
    def around(self, F, k, rad, s0, s1, sq=1.06):
        def g(U, V):
            s = mix(s0, s1, V)
            c, x, z, t = F(s)
            d = x * np.sign((x[..., :1] * k).mean())
            a = U * 2 * PI
            return c + (d * np.cos(a)[..., None] + z * np.sin(a)[..., None] * sq) * rad(s, a, V)[..., None]
        return g

    def sleeve(self, sd, wide=0.0, guard=False, stump=False):
        m, f, sk = self.m, self.f, self.sk
        k = -1 if sd == 'L' else 1
        F, al, r = f.arm(sd), f.al, f.k
        aw = lambda s: F.w(s)
        E = (f.c['b']['arm']) / al
        S0 = -.026
        head_ = [(S0, .003), (-.0225, .019), (-.012, .0340), (.006, .0446), (.034, .0496)]
        if guard:
            # 팔꿈치 위에서 부풀었다가 토시 속으로 모인다
            un = Curve(head_ + [(.08, .0525), (.15, .0595), (.205, .0665), (.238, .0660), (.258, .0590), (.272, .0490), (.288, .0425), (.32, .0385), (.40, .0350), (.49, .0315), (.60, .031)])
        else:
            un = Curve(head_ + [(.08, .0505), (.18, .0490), (.258, .0465), (.33, .0452 + wide * .25), (.42, .0440 + wide * .7), (.47, .0445 + wide), (.60, .046 + wide)])
        end = .462 if not stump else .230
        tex = 'sleeve'
        fo = lambda s, a: .0034 * np.sin(s * 120 + 2.2 * np.sin(a) + k) * (bump(s, .258, .085) + .5 * bump(s, .40, .06)) if not guard else .0032 * np.sin(a * 11) * bump(s, .256, .034)
        if stump:
            un0 = un
            un = lambda s: un0(s) * mix(1, .55, smooth(.16, .23, s))
        ss = np.r_[S0, -.0225, -.012, .002, .020, .046, np.linspace(.080, end, 13 if not guard else 15)]
        vs = (ss - S0) / (end - S0)
        # 어깨 위쪽은 눕혀서 팔을 내렸을 때 모가 서지 않게 한다
        dl = lambda s, a: 1 - .13 * smooth(.115, .015, s) * np.maximum(np.cos(a), 0) ** 1.5
        g = self.around(F, k, lambda s, a, V: (un(s / al) * dl(s / al, a) + fo(s / al, a)) * r, S0 * al, end * al)
        tube(m, g, 18, vs, lambda U, V: aw(mix(S0, end, V) * al), tx('gslv' if guard else tex, 1, .97 if not stump else .6), CLOTH, slot=TOP)
        if stump:
            # 비어서 묶어 둔 소매
            c, x, z, t = F(np.array(.232 * al))
            for q, L in ((.012, .115), (-.010, .090)):
                h = lambda U, V, q=q, L=L: c + z * ((U - .5) * mix(.030, .058, V) + q)[..., None] + t * (L * V)[..., None] + x * (.006 * np.sin(U * 6 + q * 90) * V)[..., None]
                shell(m, h, 3, 4, aw([.20 * al]), tx('sleeve', .3, .3, .1, .7), tx('sleeve', .3, .3), CLOTH, CLOTH, .003, TOP, TOP, face=x)
            cord(m, [c + (x * np.cos(a) + z * np.sin(a)) * .030 * r for a in np.linspace(0, 2 * PI, 9)], .0045, aw([.23 * al]), fl('plain'), CLOTH, closed=True, n=14, sides=5, slot=TRM)
            return
        # 소맷부리: 두께와 안감
        cf = self.around(F, k, lambda s, a, V: (un(s / al) + .003) * r, (end - .045) * al, end * al)
        if not guard and not self.far():
            tube(m, cf, 16, 2, lambda U, V: aw(mix(end - .045, end, V) * al), tx('sleeve', 1, .07, 0, .93), CLOTH, lin=(fl('plain', .5, .5), CLOTH), th=.005, slot=TOP, slot2=UND)
        if wide and not self.far():
            un2 = self.around(F, k, lambda s, a, V: .036 * r + 0 * a, .38 * al, .488 * al)
            tube(m, un2, 12, 3, lambda U, V: aw(mix(.38, .488, V) * al), fl('plain'), CLOTH, slot=UND)
        if guard:
            br = Curve([(.268, .0580), (.285, .0530), (.330, .0470), (.40, .0425), (.445, .0395), (.478, .0440)])
            bw = lambda s, a, V: br(s / al) * r
            g = self.around(F, k, bw, .268 * al, .478 * al, 1.04)
            tube(m, g, 18, 8, lambda U, V: aw(mix(.268, .478, V) * al), tx('bracer'), LEATHER, lin=(fl('leather'), LEATHER), th=.005, slot=LTH)
            if not self.far():
                for s, q in ((.269, .0600), (.477, .0452)):
                    cord(m, [(lambda c: c[0] + (c[1] * np.cos(a) + c[2] * np.sin(a) * 1.04) * q * r)(F(np.array(s * al))) for a in np.linspace(0, 2 * PI, 13)], .0040, aw([s * al]), fl('metal'), METAL, closed=True, n=22, sides=6, slot=MTL)
                # 바깥쪽에 덧댄 잎 모양 가죽판. 금테를 둘렀다
                def leaf(U, V):
                    s = mix(.284, .462, V)
                    c, x, z, t = F(s * al)
                    d = x * np.sign((x[..., :1] * k).mean())
                    w = .92 * np.sin(np.pi * np.clip(V * .80 + .16, 0, 1)) ** .75
                    a = (np.asarray(U) - .5) * 2 * w
                    return c + (d * np.cos(a)[..., None] + z * np.sin(a)[..., None] * 1.04) * ((br(s) + .0060 + .0035 * bump(a, 0, .18)) * r)[..., None]
                lw = lambda U, V: aw(mix(.284, .462, V) * al)
                shell(m, leaf, 6, 8, lw, tx('plate', .5, .86, .25, .02), fl('leather'), LEATHER, LEATHER, .0045, LTH, LTH, face=F(np.array(.3))[1] * np.sign(F(np.array(.3))[1][0] * k))
                u = np.r_[np.zeros(7), np.linspace(0, 1, 3)[1:-1], np.ones(7), np.linspace(1, 0, 3)[1:-1]]
                v = np.r_[np.linspace(0, 1, 7), [1.0], np.linspace(1, 0, 7), [0.0]]
                self.edge(leaf, u, v, .0032, lambda P, t: aw([.37 * al]) if np.ndim(t) == 0 else F.w(np.interp(np.asarray(t), np.linspace(0, 1, len(v)), mix(.284, .462, v)) * al), n=30, closed=True)
        self.glove = guard
        self.hand(sd, k)

    def hand(self, sd, k):
        sk, f = self.sk, self.f
        skin = lambda P, N, k: R['face0'](.030 + 0 * P[:, 0], clamp(.30 + 0 * P[:, 1]))
        if self.far():
            M = sk.world[f'hand{sd}']
            g = lambda U, V: M[:3, 3] + ((lambda a, w: np.stack([.016 * w * np.cos(a), (.055 - .205 * V) * f.c['b']['hand'], .036 * w * np.sin(a)], -1))(U * 2 * PI, np.interp(V, [0, .30, .55, .80, 1], [.72, .72, 1.0, .85, .10]))) @ M[:3, :3].T
            if self.glove:
                tube(self.m, g, 24, 12, {sk.id(f'hand{sd}'): 1}, fl('leather'), LEATHER, slot=LTH)
            else:
                tube(self.m, g, 24, 12, {sk.id(f'hand{sd}'): 1}, lambda u, v: R['face0'](.030 + 0 * u, .30 + 0 * v), SKIN, slot=SK)
            return
        n0 = len(self.m.v['P'])
        if self.glove:
            skin = lambda P, N, k: R['leather'](clamp(.5 + P[:, 2] * 3), clamp(.5 + P[:, 1] * 2))
        hand.hand(self.m, sk, sd, skin, LEATHER if self.glove else SKIN, 760, h=f.c['b']['hand'] * (1.03 if self.glove else 1))
        for i in range(n0, len(self.m.v['P'])):
            self.m.v['slot'][i][:] = LTH if self.glove else SK

    # ── 다리 ──
    def legs(self, boots=False, short=False):
        m, f, sk = self.m, self.f, self.sk
        ll, r = f.ll, f.k
        hip = sk.id('hip')
        if not short:
            g = lambda U, V: f.tor(U * 2 * PI + PI, mix(1.01, .846, V), .008) * np.stack([1 - smooth(.86, 1, V), 1 + 0 * V, 1 - smooth(.86, 1, V)], -1)
            tube(m, g, 18, 6, {hip: 1}, fl('plain'), CLOTH, slot=PNT)
        for sd, k in (('L', -1), ('R', 1)):
            F = f.leg(sd)
            if boots:
                rx = Curve([(-.05, .056), (0, .0640), (.08, .0665), (.20, .0650), (.32, .0580), (.405, .0525), (.440, .0500), (.50, .0430)])
                e = .50
            else:
                rx = Curve([(-.05, .058), (0, .0660), (.08, .0705), (.20, .0740), (.32, .0745), (.40, .0735), (.440, .0700), (.460, .0625), (.474, .0480)])
                e = .474
            s0 = -.045 if not short else .30
            fo = lambda s, a: .0042 * np.sin(s * 130 + 2.2 * np.sin(a)) * (bump(s, .44, .06) + .5 * bump(s, .34, .06)) + .0030 * np.sin(a * 5 + s * 9) * smooth(.40, 0, s)
            if boots:
                fo = lambda s, a: .0030 * np.sin(a * 5 + s * 9) * smooth(.30, 0, s)
            fo = (lambda s, a, fo=fo: fo(s, a) * smooth(.468, .440, s))
            g = self.around(F, k, lambda s, a, V: (rx(s / ll) + fo(s / ll, a)) * r, s0 * ll, e * ll, 1.10)
            vs = np.r_[np.linspace(0, (.40 - s0) / (e - s0), 11 if not short else 3), (np.array([.425, .444, .458, .467, .474 if not boots else .5]) - s0) / (e - s0)]
            tube(m, g, 16, vs, lambda U, V: F.w(mix(s0, e, V) * ll), tx('pants'), CLOTH, slot=PNT)
            if boots:
                self.boot(sd, k)
                continue
            # 베를 아래에서 위로 감아올린 각반. 그물도 감긴 결을 따라 비스듬히 돈다
            wr = Curve([(.40, .0555), (.455, .0535), (.53, .0540), (.60, .0505), (.70, .0415), (.77, .0385), (.84, .0400)])
            nb, S0, S1 = 10, .430, .812
            if LOD[0] == 1:
                vs = np.sort(np.r_[np.arange(nb) / nb, (np.arange(nb) + .93) / nb, [1.0]])
            else:
                vs = np.linspace(0, 1, 6 if self.far() else 9)
            at = lambda U, V: (mix(S0, S1, V) + (U - .5) * (S1 - S0) / nb)

            def g(U, V, F=F):
                s = at(U, V)
                c, x, z, t = F(s * ll)
                d = x * np.sign((x[..., :1] * k).mean())
                a = U * 2 * PI + PI
                saw = .0040 * ((V * nb + 1e-6) % 1) if LOD[0] == 1 else 0 * V + .002
                return c + (d * np.cos(a)[..., None] + z * np.sin(a)[..., None] * 1.04) * ((wr(s) + saw) * r)[..., None]
            P, N, T, Q = sheet(g, seg(15, 6), vs, period=True)
            if ((P - P[:-1].mean(0)) * N).sum() < 0:
                N, T = -N, T[:, ::-1]
            # 감긴 이음매의 법선을 한 겹 아래 줄과 고르게 한다
            N[-1] = N[0]
            m.add(P, T, R['wraps'](Q[..., 0], Q[..., 1]), F.w(at(Q[..., 0], Q[..., 1]) * ll), CLOTH, N, UND)
            if not self.far():
                q = [(lambda c: c[0] + (c[1] * np.cos(a) + c[2] * np.sin(a) * 1.04) * (wr(.480) + .0045) * r)(F(np.array(.480 * ll))) for a in np.linspace(0, 2 * PI, 11)]
                cord(m, q, .0042, F.w([.480 * ll]), fl('plain'), CLOTH, closed=True, n=16, sides=5, slot=TRM)
            self.boot(sd, k, shoe=True)

    def boot(self, sd, k, shoe=False):
        m, f, sk = self.m, self.f, self.sk
        x0 = sk.at(f'foot{sd}')[0]
        q = f.ft
        rows = [(0, .430, -.004, 0, .0600, .0655, .0610), (.10, .385, -.004, 0, .0585, .0640, .0610), (.24, .310, -.006, 0, .0530, .0585, .0580), (.40, .215, -.010, 0, .0445, .0500, .0520),
                (.52, .140, -.012, 4, .0400, .0460, .0480), (.59, .102, -.007, 20, .0405, .0500, .0510), (.62, .089, -.002, 31, .0412, .0505, .0585), (.655, .076, .006, 46, .0425, .0510, .0800), (.69, .066, .020, 58, .0435, .0475, .0640), (.72, .058, .036, 68, .0440, .0440, .0500),
                (.79, .047, .078, 80, .0475, .0350, .0400), (.86, .040, .115, 86, .0495, .0275, .0340), (.92, .035, .148, 90, .0450, .0215, .0290), (.965, .031, .174, 93, .0345, .0160, .0230), (.988, .029, .186, 95, .0215, .0100, .0160), (1, .028, .191, 95, .0002, .0002, .0002)]
        C = Curve([(r[0], r[1], r[2], np.deg2rad(r[3]), r[4], r[5], r[6]) for r in rows], 'c2')
        i = sk.id
        sh, ft, to = i(f'kne{sd}'), i(f'foot{sd}'), i(f'toe{sd}')
        hy = lambda y: np.where(y > .102, f.Y(y), y * float(f.Y(.102)) / .102)

        def g(U, V, off=0.0):
            c_ = C(V)
            a = U * 2 * PI
            fr = np.stack([0 * V, np.sin(c_[..., 2]), np.cos(c_[..., 2])], -1)
            c = np.cos(a)
            wr = .0024 * np.sin(V * 95 + 2 * np.sin(a)) * bump(V, .47, .10)
            sl = .90 if shoe else 1.0
            rr = np.where(c > 0, c_[..., 4], c_[..., 5]) * sl + off + wr
            # 바닥 쪽은 네모지게
            sn = np.where(c > 0, np.sin(a), spow(np.sin(a), 1 - .30 * smooth(.56, .66, V)))
            P = np.stack([k * (c_[..., 3] * sl + off + wr) * sn * q, c_[..., 0], c_[..., 1] * q], -1) + fr * (rr * c * q)[..., None]
            P[..., 1] = hy(P[..., 1])
            P[..., 0] += x0
            P[..., 1] = np.where(P[..., 1] < .014, .014 - (.014 - P[..., 1]) * .05, P[..., 1])
            return P

        def w(P, *_):
            P = np.asarray(P).reshape(-1, 3)
            W = np.zeros((len(P), NB))
            y, z = P[:, 1] / q, P[:, 2] / q
            a = smooth(.070, .165, y + np.maximum(z, 0) * .2)
            t = smooth(.085, .125, z) * (1 - a)
            W[:, sh], W[:, to], W[:, ft] = a, t, 1 - a - t
            return W
        vs = [0, .10, .20, .30, .40, .47, .53, .58, .62, .655, .69, .74, .80, .86, .92, .965, .988, 1] if not shoe else [.535, .58, .62, .655, .69, .74, .80, .86, .92, .965, .988, 1]
        v0 = vs[0]
        if shoe:
            tube(m, g, 16, vs, lambda U, V: w(g(U, V)), lambda u, v: R['sock'](u, clamp((v - v0) / (1 - v0))), CLOTH, lin=(fl('plain'), CLOTH), th=.004, lips=(1, 0), slot=UND)
        else:
            tube(m, g, 16, vs, lambda U, V: w(g(U, V)), tx('boot'), LEATHER, lin=(fl('leather'), LEATHER), th=.005, lips=(1, 0), slot=LTH)
        rim = self.rim(g(*np.meshgrid(np.linspace(0, 1, 49), np.linspace(.55, 1, 40), indexing='ij')).reshape(-1, 3))
        W1 = lambda P, *_: w(np.asarray(P).reshape(-1, 3) * [1, .2, 1])
        prof = np.array([(-.0050, 0), (.0008, .0030), (.0022, .0100), (-.0008, .0150), (-.0200, .0200)] if shoe else [(-.0060, 0), (-.0005, .0034), (.0022, .0150), (-.0008, .0225), (-.0200, .0270)])
        zc = lambda P: .5 * (P[..., 2].min() + P[..., 2].max())

        def so(U, V):
            o_, y_ = np.interp(V, np.linspace(0, 1, 5), prof[:, 0]), np.interp(V, np.linspace(0, 1, 5), prof[:, 1])
            P = rim(U * 2 * PI, o_)
            z_ = P[..., 2] / q
            P[..., 1] = y_ + .006 * smooth(.12, .20, z_) + (.0055 * bump(z_, .025, .030) * (V < .4) if not shoe else 0)
            return P
        P, N, T, Q = sheet(so, 26 if LOD[0] == 1 else 14, [0, .25, .5, .75, 1], period=True)
        N = np.where(((P - P.mean((0, 1))) * N).sum(-1, keepdims=True) < 0, -N, N)
        fcs = np.cross(P[1, 1] - P[0, 1], P[0, 2] - P[0, 1]) @ N[0, 1] < 0
        T = T[:, ::-1] if fcs else T
        t_uv = R['straw2'](Q[..., 0], .5 * Q[..., 1]) if shoe else fl('leather')(Q[..., 0], Q[..., 1])
        m.add(P, T, t_uv, W1(P), CLOTH if shoe else LEATHER, N, LTH, ao=.80)
        if not shoe:
            if not self.far():
                for v in (.02, .50):
                    cord(m, g(np.linspace(0, 1, 11), np.full(11, v), .0035), .0042, w, fl('metal'), METAL, closed=True, n=18, sides=5, slot=MTL)
            return
        if self.far():
            return
        # 짚신: 꼰 새끼 테두리, 발등으로 모이는 총, 뒤꿈치를 두르는 끈
        st = tx('straw2', 1, .4, 0, .55)
        a = np.linspace(0, 2 * PI, 25)
        P = rim(a, np.full(25, .0010))
        P[:, 1] = .0135 + .006 * smooth(.12, .20, P[:, 2] / q)
        cord(m, P, .0050, W1, st, CLOTH, closed=True, n=34, sides=5, slot=LTH)
        G = lambda u, v, o_=.0045: g(np.array(u % 1), np.array(v), o_)
        for u in ((-.150, -.092, -.034, .034, .092, .150) if LOD[0] == 1 else (-.120, 0, .120)):
            e = rim(np.array(u * 2 * PI * .92), np.array(.0))
            e = np.array([e[0], .0160 + .006 * smooth(.12, .20, e[2] / q), e[2]])
            cord(m, [e, G(u * .95, .905, .0050), G(u * .52, .845, .0045), G(u * .16, .785, .0050)], .0030, W1, st, CLOTH, n=7, sides=4, slot=LTH, caps=False)
        cord(m, [G(x, .790) for x in np.linspace(-.17, .17, 7)], .0046, W1, st, CLOTH, n=9, sides=5, slot=LTH)
        th_ = [(.03, .780), (.115, .735), (.20, .690), (.29, .650), (.39, .622), (.5, .612)]
        cord(m, [G(u, v) for u, v in th_] + [G(-u, v) for u, v in th_[-2::-1]], .0042, W1, st, CLOTH, n=26, sides=5, slot=LTH)
        for x in (1, -1):
            for u, v, z_ in ((.175, .705, 1.18), (.265, .660, 1.85)):
                e = rim(np.array(x * z_), np.array(0.0))
                e[1] = .014
                cord(m, [e, mix(e, G(x * u, v), .5) + [x * k * 0, 0, 0] + unit(G(x * u, v) - G(0, .70)) * .004, G(x * u, v)], .0030, W1, st, CLOTH, n=4, sides=4, slot=LTH, caps=False)

    def rim(self, P):
        """발바닥 테두리. 신발 거죽을 위에서 내려다본 바깥선을 잰다. (각도, 바깥으로 민 거리) -> 자리"""
        P = P[P[:, 1] < .040]
        lo, hi = P.min(0), P.max(0)
        c, h = (lo + hi) / 2, (hi - lo) / 2
        e = (P - c) / h
        a, r = np.arctan2(e[:, 0], e[:, 2]), np.hypot(e[:, 0], e[:, 2])
        n = 60
        i = np.round((a / (2 * PI)) * n).astype(int) % n
        R_ = np.zeros(n)
        np.maximum.at(R_, i, r)
        ok = np.flatnonzero(R_ > 0)
        R_ = np.interp(np.arange(n), np.r_[ok - n, ok, ok + n], np.tile(R_[ok], 3))
        for _ in range(3):
            R_ = (np.roll(R_, 1) + 2 * R_ + np.roll(R_, -1)) / 4

        def f(t, o):
            t = np.asarray(t, float)
            x = (t / (2 * PI) * n) % n
            r = np.interp(x, np.arange(n + 1), np.r_[R_, R_[0]])
            s, k = np.sin(t) * h[0], np.cos(t) * h[2]
            u = np.stack([np.sin(t) * h[2], np.cos(t) * h[0]], -1)
            u = u / np.linalg.norm(u, axis=-1, keepdims=True)
            return np.stack([c[0] + s * r + u[..., 0] * o, 0 * r, c[2] + k * r + u[..., 1] * o], -1)
        return f

    # ── 걸치는 것 ──
    def shawl(self):
        m, f, w = self.m, self.f, self.f.cw()
        s_, dz = f.sho, f.c['dep'][2]

        def g(U, V):
            th = U * 2 * PI + PI
            s, c = np.sin(th), np.cos(th)
            hem = 1.175 - .055 * np.maximum(c, 0) ** 2 - .035 * np.maximum(-c, 0) + .030 * np.abs(s) + .010 * np.sin(th * 3 + .6)
            q = OVER(V ** .85)
            y = mix(1.398 + (hem - 1.398) * V ** .95, q[..., 1], np.abs(s) ** 2.2)
            rx = q[..., 0] + .006 * np.sin(th * 9) * V
            rz = np.where(c > 0, mix(.072, .150, V ** .6), mix(.078, .158, V ** .6)) + .007 * np.sin(th * 9 + 1) * V
            return np.stack([rx * s_ * spow(s, .84), f.Y(y), -.018 + rz * dz * spow(c, .92)], -1)
        tube(m, g, 48, 10, lambda U, V: w(g(U, V)), tx('shawl'), CLOTH, lin=(tx('shawl'), CLOTH), th=.006, lips=(0, 1), slot=WRP)
        if self.far():
            return
        n = 25
        u = np.linspace(0, 1, n)
        cord(m, g(u, 0 * u + .035) + [0, .006, 0], .0165 * f.k ** .5, lambda P, t: w(P), tx('muff', 1, .4), CLOTH, sides=8, n=30, closed=True, slot=WRP)
        for v, d in ((.20, -.012), (.42, .010)):
            c = g(np.array(.5 + .012), np.array(v)) + [d * .3, 0, .012]
            cord(m, [c + [-.026, -.002, -.004], c + [0, .003, .006], c + [.026, .002, -.004]], .0072, lambda P, t: w(P), tx('wood'), CLOTH, sides=7, n=5)
            cord(m, [c + [-.045, 0, -.010], c + [-.012, .010, .004], c + [.014, -.010, .004], c + [.045, 0, -.010]], .0036, lambda P, t: w(P), fl('plain'), CLOTH, sides=5, n=8, slot=TRM)

    def muffler(self):
        m, sk, f = self.m, self.sk, self.f
        nk, ch = sk.id('neck'), sk.id('chest')
        s_, dz = f.c['b']['sho'] / .139 * .55 + .45, f.k * .5 + .5
        W = {nk: .45, ch: .55}

        def loop(rx, rf, rb, yf, yb, a, b, ph, cz=-.016):
            def g(U, V):
                th, v = U * 2 * PI + PI, V * 2 * PI
                c, s = np.cos(th), np.sin(th)
                y = mix(yb, yf, .5 + .5 * c) + .005 * np.sin(th * 3 + ph)
                rz = np.where(c > 0, rf, rb)
                C = np.stack([rx * s_ * s, f.Y(y), (cz + rz * c) * dz], -1)
                w = 1 + .10 * np.sin(th * 2 + ph)
                fo = .0060 * np.sin(v * 3 + th * 2 + ph)
                return C + out(th) * ((a * np.cos(v) * w + fo) * dz)[..., None] + np.stack([0 * v, b * np.sin(v) * w * dz, 0 * v], -1)
            return g
        # 앞은 턱 밑에 받치고 뒤로 갈수록 목덜미를 덮는다. 말하는 입이 가리지 않아야 한다
        tube(m, loop(.086, .090, .080, 1.366, 1.428, .025, .037, 0), 34, 14, W, tx('muff'), CLOTH, slot=WRP)
        if self.far():
            return
        tube(m, loop(.112, .126, .102, 1.328, 1.412, .025, .038, 1.7), 38, 14, W, tx('muff'), CLOTH, slot=WRP)
        for x0, L, ph in ((-.045, .30, 0), (.010, .22, 1.4)):
            L *= f.ll
            # 위 고리 밑에서 나와 아래 고리를 타고 넘어 가슴으로 드리운다
            c = np.array([x0 * s_, float(f.Y(1.366)), 0.0])
            Lz = Curve([(0, .098), (.09, .128), (.20, .1545), (.34, .166), (.55, .168), (1, .156)])
            e = lambda U, V, c=c, L=L + .036, ph=ph, k=.004 * (ph > 0): c + np.stack([(U - .5) * mix(.044, .098, smooth(0, .34, V)) * dz - .02 * V, -L * np.asarray(V, float) ** 1.12, (Lz(V) + k) * dz + .006 * np.sin(U * 6 + ph) * V], -1)
            tw = f.tw()
            shell(m, e, 4, 9, lambda U, V, e=e: tw(e(U, V) * [.4, 1, 1]), tx('muffend'), tx('muffend'), CLOTH, CLOTH, .0035, WRP, WRP)

    def ruff(self):
        """털 깃. 목을 두른 도톰한 고리에 털 뭉치를 세 겹으로 눕힌다"""
        m, f, w = self.m, self.f, self.f.cw(.5)
        s_, dz = f.sho, f.c['dep'][2]
        th = lambda t: PI + t * 2 * PI
        up_ = np.array([0, 1.0, 0])

        def mid(t):
            a = th(t)
            s, c = np.sin(a), np.cos(a)
            return np.stack([.108 * s_ * spow(s, .85), f.Y(1.398 - .038 * np.maximum(c, 0) + .012 * np.maximum(-c, 0)) + .003, -.016 + np.where(c > 0, .112, .104) * dz * c], -1)
        # 고리 단면의 각 p: 0 은 바깥, 반직각 둘이면 위
        nr = lambda t, p: out(th(t)) * np.cos(p) + up_ * np.sin(p)
        g = lambda U, V: mid(U) + out(th(U)) * (.027 * np.cos(V * 2 * PI))[..., None] + np.stack([0 * V, .029 * np.sin(V * 2 * PI), 0 * V], -1)
        if self.far():
            # 멀리서는 목부터 어깨까지 채우는 도톰한 고리 하나로 둔다
            f1 = lambda U, V: mid(U) + out(th(U)) * ((.052 + .012 * np.abs(np.sin(U * PI * 9))) * np.cos(V * 2 * PI) + .006)[..., None] + np.stack([0 * V, .038 * np.sin(V * 2 * PI) - .004, 0 * V], -1)
            tube(m, f1, 60, 26, lambda U, V: w(f1(U, V)), fl('fur', .5, .75, .3), FUR, slot=CPE)
            return
        tube(m, g, 26, 8, lambda U, V: w(g(U, V)), fl('fur', .5, .75, .3), FUR, slot=CPE)
        rng = np.random.default_rng(3)
        tg = lambda t: np.array([np.cos(th(t)), 0, -np.sin(th(t))])
        # 기와처럼 안쪽 위에서 바깥 아래로 겹쳐 눕힌다
        for r, (p_, n, L) in enumerate(((-.42, 20, .062), (.28, 19, .056), (.98, 18, .050), (1.72, 17, .043))):
            fleece(m, lambda t, p_=p_: mid(t) + nr(t, p_) * .0235, lambda t, p_=p_: nr(t, p_), lambda t, p_=p_, r=r: out(th(t)) * (np.sin(p_) + .20) - up_ * np.cos(p_) + tg(t) * (.10 + .06 * r), n, L, lambda t, p_=p_: w((mid(t) + nr(t, p_) * .02)[None]), rng, lift=.30, line=.8)

    def mantle(self):
        """대장의 긴 망토"""
        m, f = self.m, self.f
        from hero import chainW
        ch = self.sk.id('chest')
        s_, dz = f.sho, f.c['dep'][2]

        def g(U, V):
            # 칼을 찬 왼쪽은 칼집 안쪽에 들어가도록 조금 좁다
            a = PI + (U - .5) * mix(3.7, np.where(U < .5, 2.0, 2.5), smooth(0, .25, V))
            s, c = np.sin(a), np.cos(a)
            y = 1.385 - 1.00 * V - .030 * np.abs(s) ** 2 * smooth(0, .2, V)
            r = mix(.105, .185, smooth(0, .22, V)) + .085 * V + .010 * smooth(.14, .40, V)
            fo = .016 * np.sin(U * PI * 9 + .4) * smooth(.12, .8, V)
            return np.stack([(r * 1.18 * s_ + fo) * spow(s, .9), f.Y(y), -.010 + (r * .62 * dz + .10 * V + .024 * smooth(.14, .40, V) + fo) * c], -1)

        def W(U, V):
            q = chainW(np.zeros((U.size, 3)), V.ravel(), ch, f.cape, .16)
            k = (1 - smooth(.10, .30, V.ravel()))[:, None]
            return q * (1 - k) + f.cw(.6)(g(U, V)) * k
        shell(m, g, 22, 18, W, tx('cape'), fl('plain'), CLOTH, CLOTH, .005, CPE, TRM, face=[0, .2, -1])


# ── 한 벌 ──
def outfit(f, name):
    t = Tailor(f)
    far = t.far()
    kid = f.kind == 'kid'
    if name == 'work':
        t.inner()
        t.jacket()
        y1 = .735 if not kid else .70
        t.lower('tails', y1, .030, 30, 6, slot=TOP, amp=.009, ragged_=.012)
        t.sash()
    elif name == 'coat':
        t.inner()
        t.jacket('jack2')
        t.lower('robe', .285, .060, 34, 10, slot=TOP, amp=.014, nf=8)
        t.sash()
    elif name == 'dress':
        t.inner()
        t.jacket('jack2')
        t.skirt()
        y1 = .795 if not kid else .76
        t.lower('tails', y1, .056, 32, 6, slot=TOP, amp=.011, open_=.10, off=.022, top=1.026)
        t.sash(y=1.043, h=.074)
    elif name == 'tie':
        y1 = .735 if not kid else .70
        t.tie(over=lambda y: .026 + .037 * f.ll * clamp((.998 - y) / (.998 - y1)) ** 1.2)
    elif name == 'bow':
        y1 = .795 if not kid else .76
        t.tie(y=1.043, h=.074, knot=.30, over=lambda y: .029 + .070 * f.ll * clamp((1.026 - y) / (1.026 - y1)) ** 1.2)
    elif name == 'guard':
        t.inner(1.20, -.0040)
        t.jacket('gjack', coll=False, off=.0085)
        t.stand()
        t.pleat()
        t.tabard()
        t.tassets()
        t.sash(y=1.034, h=.084, base=.0205, low=.002)
        t.belt(y=1.006, w=.030, r=.040, buckle=False)
        t.cuirass()
        t.harness()
        t.buckle(y=1.020, off=.046)
        t.pauldron('L')
        t.pauldron('R')
    elif name == 'legs':
        t.legs()
    elif name == 'feet':
        t.legs(short=True)
    elif name == 'boots':
        t.legs(boots=True)
    elif name[:3] == 'slv':
        t.sleeve(name[3])
    elif name[:4] == 'wslv':
        t.sleeve(name[4], wide=.040)
    elif name[:4] == 'gslv':
        t.sleeve(name[4], guard=True)
    elif name == 'stump':
        t.sleeve('L', stump=True)
    elif name == 'apron':
        # 저고리 자락 위로 떨어진다
        far_ = Curve([(.40, .160), (.60, .137), (.72, .122), (.795, .113), (.84, .103), (.90, .083), (.95, .064), (1.02, .0425)])

        def g(U, V):
            th = (U - .5) * 1.9
            y = mix(1.015, .40, V)
            q = f.tor(th, np.maximum(y, .885), 0) + out(th) * ((far_(y) + .007 * np.sin(U * 19) * V) * f.ll)[..., None]
            q[..., 1] = f.Y(y)
            return q
        shell(t.m, g, 14, 9, lambda U, V: f.kw((U - .5) * 1.9, mix(1.015, .40, V)), tx('apron'), tx('apron'), CLOTH, CLOTH, .004, WRP, WRP)
        th = np.linspace(0, 2 * PI, 19)
        strap(t.m, f.tor(th, 1.012, .0425), out(th), .026, lambda P, u: f.tw()(P), tx('collar'), CLOTH, .004, n=30, closed=True, slot=WRP)
    else:
        getattr(t, name)()
    return t.m
