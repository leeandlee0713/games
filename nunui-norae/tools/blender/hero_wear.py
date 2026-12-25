"""주인공의 옷과 장비"""
import numpy as np
from base import *
from cloth import *
from layout import HERO
from mats import *
import hand

R = HERO
TOR = Curve([
    (.840, .121, .075, .089, -.008), (.900, .125, .079, .094, -.006), (.960, .114, .076, .083, -.006), (1.020, .094, .067, .066, -.006), (1.070, .087, .064, .059, -.006),
    (1.140, .101, .074, .067, -.008), (1.210, .119, .083, .077, -.010), (1.270, .129, .080, .081, -.012), (1.320, .125, .069, .077, -.015), (1.350, .104, .059, .066, -.019),
    (1.375, .074, .051, .058, -.022), (1.398, .054, .048, .052, -.022), (1.430, .048, .044, .048, -.018)])


def tor(th, y, off=0.0, p=.93):
    """몸통 겉면. th 는 앞(+z)에서 +x 쪽으로 도는 각"""
    th, y = np.broadcast_arrays(np.asarray(th, float), np.asarray(y, float))
    q = TOR(y)
    s, c = np.sin(th), np.cos(th)
    rz = np.where(c > 0, q[..., 1], q[..., 2]) + off
    return np.stack([(q[..., 0] + off) * spow(s, p), y, q[..., 3] + rz * spow(c, p)], -1)


def out(th):
    th = np.asarray(th, float)
    return np.stack([np.sin(th), 0 * th, np.cos(th)], -1)


def flat(name, u=.5, v=.5, s=.25):
    """단색 칸에서 조금씩 다른 자리를 쓴다"""
    return lambda U, V: R[name](clamp(u + (np.asarray(U) - .5) * s), clamp(v + (np.asarray(V) - .5) * s))


def skinny(name):
    return lambda P, N: R[name](clamp(.5 + P[:, 0] * 4 % 1 * .3), clamp(.5 + P[:, 1] * 3 % 1 * .3))


class Wear:
    def __init__(self, m, sk):
        self.m, self.sk = m, sk
        i = sk.id
        self.hip, self.spine, self.chest = i('hip'), i('spine'), i('chest')

    def tw(self, arms=.55):
        """몸통 천의 무게"""
        i = self.sk.id
        ids = {-1: (i('clavL'), i('armL')), 1: (i('clavR'), i('armR'))}

        def f(P, *_):
            P = P.reshape(-1, 3)
            y, ax = P[:, 1], np.abs(P[:, 0])
            W = np.zeros((len(P), NB))
            h, c = 1 - smooth(.93, 1.02, y), smooth(1.06, 1.18, y)
            W[:, self.hip], W[:, self.chest], W[:, self.spine] = h, c, 1 - h - c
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

    # ── 몸통 ──
    def body(self):
        m, tw = self.m, self.tw()
        dark = flat('under', .5, .5, .5)
        cream = flat('wrapc', .5, .08, .012)
        f = lambda U, V: tor(U * 2 * PI + PI, mix(1.372, 1.08, V), .004)
        far = LOD[0] < .4
        if not far:
            tube(m, f, 30, 8, lambda U, V: tw(f(U, V)), lambda u, v: R['fur'](.3 + 0 * u, .9 + 0 * v), CLOTH)
        # 겉옷: 왼 앞섶이 오른 앞섶을 덮는다
        A = Curve([(.97, -.86), (1.06, -.62), (1.15, -.20), (1.22, .12), (1.30, .48), (1.36, .78), (1.392, 1.12)])
        B = Curve([(.97, .90), (1.06, .70), (1.15, .30), (1.22, -.02), (1.30, -.42), (1.36, -.74), (1.392, -1.12)])

        def robe(U, V):
            y = mix(1.388, .985, V)
            a, b = A(y), B(y)
            th = a + (2 * PI + b - a) * U
            wr = .0022 * np.sin(th * 9 + V * 5) * smooth(.45, .9, V) * smooth(1.02, .93, V)
            return tor(th, y, .012 + .006 * (1 - smooth(0, .13, U)) - .002 * smooth(.88, 1, U) + wr)
        us, vs = (keep([0, .05, .13, .24, .37, .50, .63, .76, .87, .95, 1]), keep([0, .12, .28, .46, .72, 1])) if far else (46, 15)
        shell(m, robe, us, vs, lambda U, V: tw(robe(U, V)), lambda u, v: R['robe'](u, v), lambda u, v: R['lining'](u * 3 % 1, v), CLOTH, CLOTH, .004)
        # 깃
        ya = np.linspace(.995, 1.383, 9)
        pa = tor(A(ya), ya, .021)
        th = np.linspace(1.24, 2 * PI - 1.24, 9)
        yb = 1.387 + .014 * np.sin((th - 1.24) / (2 * PI - 2.48) * PI)
        pb = tor(th, yb, .019)
        yc = np.linspace(1.383, 1.16, 6)
        pc = tor(B(yc), yc, .0155)
        pts = np.concatenate([pa, pb, pc])
        nr = np.concatenate([out(A(ya)) + [0, .1, 0], out(th) + [0, .35, 0], out(B(yc)) + [0, .1, 0]])
        strap(m, pts, unit(nr), .036, lambda P, t: tw(P), lambda u, v: R['collar'](u, v), CLOTH, .0052, n=52)
        # 목을 여민 흰 속깃. 왼 깃이 오른 깃 위로 겹친다
        th = np.linspace(-.42, 2 * PI + .42, 17)
        t = np.linspace(0, 1, 17)
        y = 1.350 + .046 * (.5 - .5 * np.cos(th)) ** .75 - .020 * smooth(.30, .0, np.minimum(np.abs(th), np.abs(th - 2 * PI))) * (np.cos(th) > 0)
        rx, rz = .0385 + .004 * t, .0350 + .004 * t
        pts = np.stack([rx * np.sin(th), y, -.0125 + rz * np.cos(th)], -1)
        strap(m, pts, unit(out(th) + [0, .22, 0]), .030, lambda P, t: tw(P), lambda u, v: R['wrapc'](.2 + .6 * u, .06 + .03 * v), CLOTH, .0036, n=44)

    def cape(self):
        """어깨 망토. 왼쪽이 더 길고 목둘레에 털을 둘렀다"""
        m = self.m
        i = self.sk.id

        def w(P):
            P = P.reshape(-1, 3)
            W = np.zeros((len(P), NB))
            ax = np.abs(P[:, 0])
            a, c = drape(ax, P[:, 1])
            W[:, self.chest] = 1 - a - c
            for s, cl, ar in ((-1, i('clavL'), i('armL')), (1, i('clavR'), i('armR'))):
                on = np.sign(P[:, 0]) == s
                W[on, ar] += a[on]
                W[on, cl] += c[on]
            return W

        # 옆으로 벌린 팔의 통 넓은 소매를 덮는 옆선
        side = Path([[.094, 1.394, 0], [.130, 1.395, 0], [.170, 1.387, 0], [.208, 1.362, 0], [.248, 1.322, 0], [.290, 1.281, 0], [.336, 1.240, 0]])

        def f(U, V):
            th = U * 2 * PI + PI
            s, c = np.sin(th), np.cos(th)
            hem = 1.262 - .016 * (c < 0) * np.abs(c) + .013 * np.abs(np.sin(th * 5.5)) ** .8
            q = side(V ** .88 * mix(.86, 1.0, .5 + .5 * s))
            y = mix(1.392 + (hem - 1.392) * V ** .92, q[..., 1], np.abs(s) ** 2.2)
            rx = q[..., 0] + .005 * np.sin(th * 11) * V
            rz = np.where(c > 0, mix(.066, .142, V ** .7), mix(.074, .148, V ** .7)) + .006 * np.sin(th * 11 + 1) * V
            return np.stack([rx * spow(s, .84), y, -.020 + rz * spow(c, .92)], -1)
        tube(m, f, 66, 10, lambda U, V: w(f(U, V)), lambda u, v: R['cape'](u, v), CLOTH, lin=(lambda u, v: R['lining'](u * 5 % 1, v), CLOTH), th=.005, lips=(0, 1))
        rng = np.random.default_rng(3)
        from folk_gear import fleece
        # 어깨를 도는 두 겹의 털. 앞쪽은 목도리 아래에서 만난다
        ring = lambda t: PI + (t * 2 - 1) * (PI - .58)
        at = lambda t, r: f(np.array((ring(t) - PI) / (2 * PI) % 1), np.array(float(r)))

        def lay(t, r):
            """망토 겉면을 따라 눕는 쪽과 바깥 법선"""
            d = unit(at(t, r + .10) - at(t, r))
            e = unit(at(min(t + .01, 1), r) - at(max(t - .01, 0), r))
            n = np.cross(e, d)
            return d, unit(n if (n * (out(ring(t)) + [0, .6, 0])).sum() > 0 else -n)
        # 목도리 밑에서 나와 세 겹으로 어깨를 덮고, 앞섶 쪽 끝은 작아진다
        size = lambda t: mix(.50, 1.0, smooth(.0, .14, t) * smooth(1.0, .86, t))
        # 목도리 자락이 지나가는 등 가운데는 눌려 납작하다
        def full(t, r):
            q = at(t, r)
            return 1 - .92 * np.exp(-((q[0] - .022) / .070) ** 4) * (q[2] < -.05)
        for r, n, L, up in ((.31, 19, .074, .005), (.20, 17, .074, .010), (.09, 15, .072, .016)):
            fleece(m, lambda t: at(t, r) + lay(t, r)[1] * up * size(t) * full(t, r), lambda t: lay(t, r)[1], lambda t: lay(t, r)[0] * [1.12, 1, 1] + lay(t, r)[1] * .10, n, L, lambda t: w(at(t, r)[None])[0], rng, slot=0, bulge=.17, lift=.20, curl=.18, valley=.46, lean=.22, sway=.22, var=.20, soft=.50, ao=(.74, 1.0), closed=False, uv=R['fur'], size=lambda t: size(t) * (.72 + .28 * full(t, r)), full=lambda t: full(t, r))
        # 털 뿌리 밑을 받치는 바탕
        q = .50 / (2 * PI)
        g0 = lambda U, V: f((mix(q, 1 - q, U) + .5) % 1, .05 + .29 * V * (.12 + .88 * smooth(0, .13, U) * smooth(1, .87, U))) + out(mix(q, 1 - q, U) * 2 * PI) * .004 + [0, .005, 0]
        shell(m, g0, np.linspace(0, 1, seg(40, 8) + 1), np.linspace(0, 1, seg(4, 2) + 1), lambda U, V: w(g0(U, V)), flat('fur', .5, .30, .4), flat('fur', .5, .30, .4), FUR, FUR, .002, line=0)

    def scarf(self):
        m, sk = self.m, self.sk
        nk, ch = sk.id('neck'), self.chest
        W = lambda U, V: {nk: .45, ch: .55}

        def loop(rx, rf, rb, yf, yb, a, b, ph, cz=-.016):
            def mid(th):
                c, s = np.cos(th), np.sin(th)
                y = mix(yb, yf, (.5 + .5 * c) ** 1.25) + .004 * np.sin(th * 3 + ph)
                rz = mix(rb, rf, smooth(-.35, .35, c))
                return np.stack([rx * s, y, cz + rz * c], -1)

            def f(U, V):
                th, v = U * 2 * PI + PI, V * 2 * PI
                C = mid(th)
                T = unit(mid(th + .02) - mid(th - .02))
                # 단면을 가는 길에 바로 세워 비탈진 옆에서 천이 되접히지 않게 한다
                A = out(th)
                A = unit(A - T * (A * T).sum(-1, keepdims=True))
                B = np.cross(T, A)
                B = B * np.sign(B[..., 1:2] + 1e-9)
                w = 1 + .10 * np.sin(th * 2 + ph)
                fold = .0056 * np.sin(v * 3 + th * 2 + ph) + .0030 * np.sin(v * 6 - th * 3)
                return C + A * (a * np.cos(v) * w + fold * np.where(np.cos(v) > 0, 1, .35))[..., None] + B * (b * np.sin(v) * w)[..., None]
            return f
        f1, f2 = loop(.080, .078, .078, 1.358, 1.424, .021, .034, 0), loop(.116, .134, .102, 1.312, 1.410, .025, .040, 1.7)
        uvw = lambda u, v: R['swrap'](u, v)
        tube(m, f1, 40, 14, W(0, 0), uvw, CLOTH)
        tube(m, f2, 44, 14, W(0, 0), uvw, CLOTH)
        # 목 뒤의 매듭
        k = np.array([.030, 1.408, -.122])
        lathe(m, k + [0, .026, 0], [0, -1, -.15], [(.002, 0), (.017, .005), (.026, .018), (.027, .032), (.020, .046), (.004, .052)], {ch: 1}, uvw, CLOTH, 14)
        for c, x0, x1, L, wd, z, ph in ((sk.scA, .036, .150, 1.02, .118, -.150, 0), (sk.scB, .012, -.085, .84, .104, -.140, 2.1)):
            def f(U, V, x0=x0, x1=x1, L=L, wd=wd, z=z, ph=ph):
                w = wd * mix(.34, 1.0, smooth(0, .22, V)) * (1 + .10 * V)
                y = 1.398 - L * V + .012 * np.sin(U * PI * 3 + ph) * smooth(.9, 1, V)
                return np.stack([mix(x0, x1, V ** 1.2) + (U - .5) * w, y, z - .024 * smooth(0, .05, V) * smooth(.34, .10, V) - .10 * np.sin(np.clip(V, 0, 1) * PI * .8) + .012 * np.sin(U * 2 * PI + ph) * smooth(0, .3, V) + .010 * np.sin(V * 9 + ph)], -1)
            from hero import chainW
            shell(m, f, 6, 26, lambda U, V, c=c: chainW(np.zeros((U.size, 3)), V.ravel(), ch, c, .02), lambda u, v: R['stail'](u, v), lambda u, v: R['stail'](u, v), CLOTH, CLOTH, .0035)

    # ── 팔 ──
    def arms(self):
        m, sk = self.m, self.sk
        for sd, k in (('L', -1), ('R', 1)):
            F = Frame(sk, [f'arm{sd}', f'elb{sd}', f'hand{sd}'], root=f'clav{sd}')
            aw = lambda s: F.w(s)
            o = lambda s: F(s)

            def around(rad, s0, s1, sq=1.0):
                """팔을 두르는 면. U=0 이 몸 바깥쪽"""
                def f(U, V):
                    s = mix(s0, s1, V)
                    c, x, z, t = F(s)
                    a = U * 2 * PI
                    r = rad(s, a, V)
                    return c + (x * k * np.cos(a)[..., None] * -1 * np.sign((x[..., :1] * k).mean() or 1) * -1 + z * np.sin(a)[..., None] * sq) * r[..., None]
                return f
            un = Curve([(-.05, .036), (0, .045), (.08, .044), (.18, .0385), (.258, .0365), (.31, .0375), (.40, .0315), (.47, .0265), (.52, .0255)])
            # 붕대나 완갑에 가리는 데부터는 살짝 들어간다
            f = around(lambda s, a, V: un(s) - .0040 * smooth(.292, .312, s) + .0016 * np.sin(s * 210 + 2 * np.sin(a)) * bump(s, .258, .07), -.03, .474, 1.06)
            tube(m, f, 18, 26, lambda U, V: aw(mix(-.03, .474, V)), lambda u, v: R['under'](u, v), CLOTH)
            # 통 넓은 반소매
            sl = Curve([(-.05, .046), (-.01, .058), (.05, .0605), (.12, .0655), (.18, .076), (.25, .092)])

            def f(U, V):
                a = U * 2 * PI
                s = -.035 + V * (.232 + .030 * np.cos(a) - .018 * np.sin(a))
                c, x, z, t = F(s)
                r = sl(s) * (1 + .055 * np.sin(a * 8 + 1.3) * smooth(.35, 1, V))
                d = x * np.sign((x[..., :1] * k).mean())
                return c + (d * np.cos(a)[..., None] + z * np.sin(a)[..., None] * 1.05) * r[..., None]
            tube(m, f, 40, 11, lambda U, V: aw((-.035 + V * .232)), lambda u, v: R['sleeve'](u, v), CLOTH, lin=(lambda u, v: R['lining'](u * 2 % 1, v * .6), CLOTH), th=.0045, lips=(0, 1))
            s_ = np.linspace(0, 1, 13)
            circ = lambda s, r: [(lambda q: q[0] + (q[1] * np.cos(a) + q[2] * np.sin(a) * 1.05) * r)(F(np.array(s))) for a in np.linspace(0, 2 * PI, 13)]
            wr = lambda s: (lambda P, t: aw(np.full(len(P), s)))
            if k > 0:
                # 가죽 완갑과 쇠판
                br = Curve([(.27, .0475), (.30, .0425), (.36, .0405), (.43, .0345), (.455, .0365)])
                f = around(lambda s, a, V: br(s), .283, .450, 1.06)
                tube(m, f, 22, 7, lambda U, V: aw(mix(.283, .450, V)), lambda u, v: R['bracer'](u, v), LEATHER, lin=(flat('leather'), LEATHER), th=.004)
                for s, r in ((.283, .0475), (.450, .0370)):
                    cord(m, circ(s, r), .0042, wr(s), flat('gold'), METAL, closed=True, n=26, ridge=.12)

                def f(U, V):
                    s = mix(.292, .441, V)
                    c, x, z, t = F(s)
                    d = x * np.sign((x[..., :1] * k).mean())
                    a = (U - .5) * 2 * .95 * np.maximum(np.sin(np.clip(V * .93 + .05, 0, 1) * PI), .0) ** .55
                    r = br(s) + .0065 + .004 * (1 - np.abs(U - .5) * 2)
                    return c + (d * np.cos(a)[..., None] + z * np.sin(a)[..., None]) * r[..., None]
                shell(m, f, 6, 10, lambda U, V: aw(mix(.292, .441, V)), lambda u, v: R['gold'](u, v), flat('gold'), METAL, METAL, .004)
                c, x, z, t = F(np.array(.362))
                d = x * np.sign(x[0] * k)
                lathe(m, c + d * (br(.362) + .008), d, [(.013, -.002), (.013, .003), (.0105, .0052), (.0088, .0048)], aw([.362]), flat('gold'), METAL, 18)
                lathe(m, c + d * (br(.362) + .010), d, [(.0092, 0), (.0080, .0045), (.0045, .0072), (0, .0082)], aw([.362]), flat('glow', .5, .5, .8), GLOW, 14)
            else:
                # 나선으로 감아 올린 붕대. 그물의 줄이 감긴 자리를 그대로 따라간다
                N_, st = 10, .0205
                ph = np.r_[np.ravel([[n, n + .50, n + .94] for n in range(N_)]), N_]
                q_ = lambda V: np.interp(V, np.linspace(0, 1, len(ph)), ph)

                def f(U, V):
                    s = .270 + st * (q_(V) - U)
                    c, x, z, t = F(s)
                    a = U * 2 * PI + PI  # 이음매는 몸 쪽에 둔다
                    r = un(s) + .0030 + .0029 * (q_(V) % 1)
                    return c + (x * np.sign((x[..., :1] * k).mean() or 1) * np.cos(a)[..., None] + z * np.sin(a)[..., None] * 1.06) * r[..., None]
                P, N, T, Q = sheet(f, seg(24, 8), len(ph) - 1)
                U, V = Q[..., 0], Q[..., 1]
                if ((P - F(.270 + st * (q_(V) - U))[0]) * N).sum() < 0:
                    N, T = -N, T[:, ::-1]
                m.add(P, T, R['wrapc'](U, (q_(V) - U + 1) / 12), aw(.270 + st * (q_(V) - U)).reshape(-1, NB), CLOTH, N)
                cord(m, circ(.300, .0425), .0036, wr(.300), flat('cord'), CLOTH, closed=True, n=24)
                cord(m, circ(.309, .0420), .0036, wr(.309), flat('cord'), CLOTH, closed=True, n=24)
                c, x, z, t = F(np.array(.304))
                d = x * np.sign(x[0] * k)
                p0 = c + d * .044 + z * .010
                for q, L in ((.011, .092), (-.007, .074)):
                    strap(m, [p0, p0 + d * .009 + t * .012, p0 + d * .009 + t * L * .5 + z * q, p0 + d * .001 + t * L + z * q * 2.2], [d, d + z * .3, d - z * .25, d + z * .2], .0095, lambda P, t: aw(.304 + t * L * .9), flat('cord'), CLOTH, .0014, n=9)
            # 손과 손가락 없는 장갑
            B = hand.bones(k)
            q1, qd = B['th'][1], unit(B['th'][2] - B['th'][1])
            tip = lambda p: np.maximum(-.1045 - p[:, 1] + .10 * np.abs(p[:, 2]), np.minimum((p - q1) @ qd - .006, p[:, 2] - .040))
            skin = lambda P, N, k: R['face'](.030 + 0 * P[:, 0], clamp(.30 + 0 * P[:, 1]))
            hand.hand(m, sk, sd, skin, SKIN, 1700, keep=lambda P: tip(P) > -.010, tuck=lambda P: .0026 * smooth(-.0008, -.0050, tip(P)))
            hand.nails(m, sk, sd, lambda u, v: R['nail'](u, v), SKIN)
            guv = lambda P, N, k: R['glove'](clamp(.5 + P[:, 2] / .092), clamp((.018 - P[:, 1]) / .16))
            hand.hand(m, sk, sd, guv, LEATHER, 1100, off=.0021, cut=lambda p: np.maximum(tip(p), p[:, 1] - .020))
            M = sk.world[f'hand{sd}']
            hw = {sk.id(f'hand{sd}'): 1}
            at = lambda *p: (M @ np.r_[p, 1])[:3]
            dr = M[:3, :3] @ [k, 0, 0]
            # 손등 쇠장식
            lathe(m, at(k * .0165, -.050, .002), dr, [(.0165, -.004), (.0165, .001), (.0140, .0030), (.0065, .0040), (0, .0045)], hw, flat('gold'), METAL, 6)
            cuff = Curve([(0, .0300), (.5, .0315), (1, .0345)] if k > 0 else [(0, .0338), (.25, .0372), (.75, .0384), (1, .0372)])
            f = lambda U, V: M[:3, 3] + ((lambda a: np.stack([cuff(V) * .92 * np.cos(a), .006 + .030 * V, cuff(V) * 1.12 * np.sin(a)], -1))(U * 2 * PI)) @ M[:3, :3].T
            tube(m, f, 20, 3, {sk.id(f'hand{sd}'): .5, sk.id(f'elb{sd}'): .5}, lambda u, v: R['leather'](u, v), LEATHER, lin=(flat('leather'), LEATHER), th=.003)

    # ── 허리 ──
    def waist(self):
        m, tw = self.m, self.tw()
        f = lambda U, V: tor(U * 2 * PI + PI, mix(1.082, .984, V), .0185 + .0035 * np.sin(V * PI * 5 + 2 * np.sin(U * 6.28)) + .006 * np.sin(V * PI))
        tube(m, f, 40, 14, lambda U, V: tw(f(U, V)), lambda u, v: R['sash'](u, v), CLOTH, lin=(flat('lining'), CLOTH), th=.004)
        th = np.linspace(0, 2 * PI, 25)
        y = 1.024 - .010 * np.cos(th)
        strap(m, tor(th, y, .031), out(th), .034, lambda P, t: tw(P), lambda u, v: R['belt'](u, v), LEATHER, .0055, n=56, closed=True)
        # 버클: 불씨를 품은 고리
        c, n = tor(0, 1.014, .040), np.array([0, 0, 1.0])
        lathe(m, c, n, [(.0345, -.006), (.0345, .002), (.0315, .0055), (.0262, .0055), (.0240, .0025), (.0240, -.002)], lambda P: tw(P), flat('gold'), METAL, 26)
        lathe(m, c, n, [(.0238, -.001), (.0225, .0045), (.0160, .0085), (.0080, .0105), (0, .0110)], lambda P: tw(P), flat('gold', .3, .3), METAL, 22)
        lathe(m, c + [0, 0, .0075], n, [(.0118, 0), (.0100, .0050), (.0055, .0080), (0, .0090)], lambda P: tw(P), flat('glow', .5, .5, .8), GLOW, 16)
        for a in range(8):
            q = a / 8 * 2 * PI
            d = np.array([np.cos(q), np.sin(q), 0])
            s = np.array([-np.sin(q), np.cos(q), 0])
            V = np.array([c + d * .0300 + s * .0075, c + d * .0300 - s * .0075, c + d * .0465 + s * .0035, c + d * .0310 + [0, 0, .008], c + d * .030 - [0, 0, .003]])
            m.add(*facet(V, [(0, 2, 3), (2, 1, 3), (0, 4, 2), (2, 4, 1)]), np.tile(R['gold'](.5, .5), (12, 1)), tw(V[[0] * 12]), METAL)
        # 뒤에 멘 전령통
        a = unit(np.array([-.90, .42, -.05]))
        c0 = np.array([.012, 1.075, -.142])
        w = {self.spine: .7, self.hip: .3}
        L = .178
        pr = [(.0, -L - .012), (.020, -L - .012), (.034, -L - .006), (.0385, -L), (.0385, -L + .020), (.0345, -L + .023), (.0335, -L + .03), (.0335, L - .03), (.0345, L - .023), (.0385, L - .020), (.0385, L), (.034, L + .006), (.020, L + .012), (0, L + .012)]
        lathe(m, c0, a, pr[2:-2], w, lambda u, v: R['tube'](u, v), LEATHER, 22)
        for s in (-1, 1):
            lathe(m, c0 + a * s * (L - .012), a * s, [(.0360, -.012), (.0400, -.010), (.0400, .010), (.0360, .018), (.022, .024), (.018, .023), (.010, .028), (0, .030)], w, flat('gold'), METAL, 22)
        e = c0 + a * (-L - .016)
        tassel(m, e + [0, -.004, 0], [.10, -1, -.05], w, flat('gold'), flat('cord'), .085, .0105)
        p = [(3.55, 1.150), (3.95, 1.262), (4.42, 1.352), (5.18, 1.350), (5.72, 1.272), (6.28 + .12, 1.165), (6.28 + .72, 1.075), (6.28 + 1.55, 1.02), (6.28 + 2.4, 1.02)]
        th, y = np.array(p).T
        strap(m, tor(th, y, .028), unit(out(th) + np.c_[0 * th, .9 * smooth(1.28, 1.35, y), 0 * th]), .024, lambda P, t: tw(P), lambda u, v: R['belt'](u, v), LEATHER, .0045, n=46)
        # 허리에 단 불씨 등
        b = self.sk.amul
        t0 = tor(1.02, 1.005, .036)
        ww = lambda P, t=None: chain(P, 1.0 - (P[:, 1] - .84) / .165, self.hip, b)
        cord(m, [t0, t0 + [.004, -.030, .006], t0 + [.004, -.058, .008]], .0026, ww, flat('cord'), CLOTH, sides=6)
        g = t0 + [.004, -.088, .008]
        up = np.array([0, 1.0, 0])
        lathe(m, g, up, [(.0150, .017), (.0185, .017), (.0175, .021), (.011, .030), (.004, .034)], ww, flat('gold'), METAL, 16)
        lathe(m, g, -up, [(.0150, .017), (.0185, .017), (.0175, .021), (.011, .030), (.004, .034)], ww, flat('gold'), METAL, 16)
        lathe(m, g, up, [(.0120, -.018), (.0170, -.008), (.0175, .002), (.0155, .010), (.0120, .018)], ww, flat('glow', .5, .5, .9), GLOW, 14)
        for q in range(4):
            a2 = q * PI / 2 + .4
            d = np.array([np.cos(a2), 0, np.sin(a2)])
            cord(m, [g + d * .016 + up * .019, g + d * .0205, g + d * .016 - up * .019], .0018, ww, flat('gold'), METAL, sides=5, n=6)
        tassel(m, g - up * .034, -up, {b[1]: 1}, flat('gold'), flat('cord'), .062, .009)
        # 허리띠 끝자락
        from hero import chainW
        for x0, L, ph, yaw in ((-.40, .33, 0, 0), (-.62, .27, 1.4, .12)):
            p0 = tor(x0, .996, .036)
            tn = np.array([np.cos(x0), 0, -np.sin(x0)])
            o = out(x0)
            f = lambda U, V, p0=p0, tn=tn, o=o, L=L, ph=ph: p0 + tn * ((U - .5) * mix(.030, .056, smooth(0, .3, V)))[..., None] + o * (.012 + .030 * V + .006 * np.sin(U * 5 + ph) * V)[..., None] + np.stack([0 * V, -L * V, 0 * V], -1)
            shell(m, f, 4, 10, lambda U, V: chainW(np.zeros((U.size, 3)), V.ravel(), self.hip, self.sk.sash), lambda u, v: R['sashend'](u, v), lambda u, v: R['sashend'](u, v), CLOTH, CLOTH, .003)

    def skirts(self):
        m, sk = self.m, self.sk
        from hero import chainW
        from fabric import ragged
        f = lambda U, V: tor(U * 2 * PI + PI, mix(1.0, .842 + .020 * np.abs(np.sin(U * 2 * PI * 4)), V), .021 + .030 * V ** 1.3 + .0055 * np.sin(U * 2 * PI * 16) * V)

        def pw(U, V):
            P = f(U, V).reshape(-1, 3)
            v = V.ravel()
            W = np.zeros((len(P), NB))
            k = .45 * smooth(.2, 1, v) * smooth(.03, .10, np.abs(P[:, 0]))
            W[:, self.hip] = 1 - k
            for s, b in ((-1, 'legL'), (1, 'legR')):
                on = np.sign(P[:, 0]) == s
                W[on, sk.id(b)] += k[on]
            return W
        tube(m, f, 64, 6, pw, lambda u, v: R['peplum'](u, v), CLOTH, lin=(lambda u, v: R['lining'](u * 4 % 1, v), CLOTH), th=.004, lips=(0, 1))
        P = lambda th: th
        for name, tc, aw, L, spread, flare, nf, ch, seed in (
                ('tailBL', PI - .62, .60, .640, .085, .085, 2.4, sk.skBR, 1), ('tailBR', PI + .62, .60, .610, .085, .085, 2.4, sk.skBL, 2),
                ('tailFL', .98, .56, .570, .070, .070, 2.0, sk.skFR, 3), ('tailFR', -1.12, .46, .450, .055, .065, 2.0, sk.skFL, 4)):
            def f(U, V, tc=tc, aw=aw, L=L, spread=spread, flare=flare, nf=nf, seed=seed):
                th = tc + (U - .5) * 2 * aw
                hem = 1 - .20 * np.abs(2 * U - 1) ** 1.5 - .055 * ragged(U, 7, seed)
                d = L * hem * V
                y = 1.004 - d
                b = tor(th, np.maximum(y, .885), .024)
                o = out(tc)
                t = np.array([np.cos(tc), 0, -np.sin(tc)])
                fo = .015 * np.sin(U * 2 * PI * nf + seed) * smooth(.12, .8, V)
                q = b + (o * .35 + out(th) * .65) * (flare * V ** 1.35 + fo)[..., None] + t * ((U - .5) * spread * V)[..., None]
                q[..., 1] = y
                return q
            shell(m, f, 12, 20, lambda U, V, ch=ch: chainW(np.zeros((U.size, 3)), V.ravel(), self.hip, ch, .10), lambda u, v, name=name: R[name](u, v), lambda u, v: R['lining'](u, v), CLOTH, CLOTH, .0045)

    # ── 다리 ──
    def legs(self):
        m, sk = self.m, self.sk
        tw = self.tw()
        f = lambda U, V: tor(U * 2 * PI + PI, mix(1.01, .846, V), .005) * np.stack([1 - smooth(.86, 1, V), 1 + 0 * V, 1 - smooth(.86, 1, V)], -1)
        tube(m, f, 26, 8, {self.hip: 1}, flat('pants', .5, .3, .3), CLOTH)
        for sd, k in (('L', -1), ('R', 1)):
            F = Frame(sk, [f'leg{sd}', f'kne{sd}', f'foot{sd}'], root='hip', blend=.05)
            rx = Curve([(-.05, .064), (0, .0715), (.08, .0700), (.20, .0615), (.32, .0515), (.415, .0470), (.455, .0465), (.52, .0440)])
            rz = Curve([(-.05, .076), (0, .0820), (.08, .0790), (.20, .0680), (.32, .0565), (.415, .0520), (.455, .0505), (.52, .0470)])

            def f(U, V):
                s = mix(-.045, .480, V)
                c, x, z, t = F(s)
                a = U * 2 * PI
                d = x * np.sign((x[..., :1] * k).mean())
                w = .0030 * np.sin(s * 170 + 2.2 * np.sin(a)) * (bump(s, .47, .05) + .5 * bump(s, .39, .05)) + .0020 * np.sin(a * 5 + s * 9) * smooth(.3, 0, s)
                return c + d * ((rx(s) + w) * np.cos(a))[..., None] + z * ((rz(s) + w) * np.sin(a))[..., None]
            tube(m, f, 24, 26, lambda U, V: F.w(mix(-.045, .480, V)), lambda u, v: R['pants'](u, v), CLOTH)
            # 허벅지 띠
            if k > 0:
                circ = [(lambda q: q[0] + q[1] * np.sign(q[1][0] * k) * np.cos(a) * (rx(.165) + .004) + q[2] * np.sin(a) * (rz(.165) + .004))(F(np.array(.165))) for a in np.linspace(0, 2 * PI, 17)]
                circ = np.array(circ)
                strap(m, circ, unit(circ - circ[:-1].mean(0)), .020, lambda P, t: F.w(np.full(len(P), .165)), lambda u, v: R['belt'](u * .7, v), LEATHER, .0040, n=34, closed=True)
            self.boot(sd, k)

    def boot(self, sd, k):
        m, sk = self.m, self.sk
        x0 = sk.at(f'foot{sd}')[0]
        #        v     y     z     꺾임  폭    앞/위 뒤/바닥
        rows = [(0, .430, -.004, 0, .0565, .0620, .0580), (.10, .385, -.005, 0, .0540, .0592, .0572), (.24, .310, -.008, 0, .0470, .0512, .0530), (.40, .215, -.012, 0, .0378, .0420, .0452),
                (.52, .140, -.014, 4, .0325, .0372, .0400), (.59, .102, -.009, 20, .0335, .0410, .0440), (.655, .076, .004, 46, .0365, .0445, .0575), (.72, .058, .034, 68, .0405, .0405, .0500),
                (.79, .047, .077, 80, .0450, .0335, .0395), (.86, .040, .115, 86, .0478, .0268, .0338), (.92, .035, .148, 90, .0438, .0212, .0290), (.965, .031, .174, 93, .0320, .0150, .0230), (1, .028, .192, 95, .0040, .0030, .0060)]
        C = Curve([(r[0], r[1], r[2], np.deg2rad(r[3]), r[4], r[5], r[6]) for r in rows], 'c2')
        i = sk.id
        sh, ft, to = i(f'kne{sd}'), i(f'foot{sd}'), i(f'toe{sd}')

        def f(U, V, off=0.0):
            q = C(V)
            a = U * 2 * PI
            fr = np.stack([0 * V, np.sin(q[..., 2]), np.cos(q[..., 2])], -1)
            c = np.cos(a)
            wr = .0022 * np.sin(V * 95 + 2 * np.sin(a)) * (bump(V, .47, .10)) * (c > -2)
            rr = np.where(c > 0, q[..., 4], q[..., 5]) + off + wr
            P = np.stack([x0 + k * (q[..., 3] + off + wr) * np.sin(a), q[..., 0], q[..., 1]], -1) + fr * (rr * c)[..., None]
            P[..., 1] = np.where(P[..., 1] < .014, .014 - (.014 - P[..., 1]) * .05, P[..., 1])
            return P

        def w(P, *_):
            P = P.reshape(-1, 3)
            W = np.zeros((len(P), NB))
            a = smooth(.070, .165, P[:, 1] + np.maximum(P[:, 2], 0) * .2)
            t = smooth(.085, .125, P[:, 2]) * (1 - a)
            W[:, sh], W[:, to], W[:, ft] = a, t, 1 - a - t
            return W
        vs = [0, .06, .13, .20, .27, .34, .40, .45, .49, .53, .57, .61, .65, .69, .74, .79, .84, .885, .925, .96, .985, 1]
        P, N, T, Q = sheet(f, 26, vs, period=True)
        tube(m, f, 26, vs, lambda U, V: w(f(U, V)), lambda u, v: R['boot'](u, v), LEATHER, lin=(flat('leather'), LEATHER), th=.004, lips=(1, 0))
        # 밑창
        hw = Curve([(-.070, .0001), (-.0688, .0085), (-.0645, .0180), (-.056, .0265), (-.041, .0335), (0, .0350), (.05, .0375), (.10, .0455), (.14, .0440), (.168, .0340), (.184, .0195), (.1920, .0090), (.1945, .0001)])
        z = -.070 + .2645 * (1 - np.cos(np.linspace(0, 1, 17) * PI)) / 2
        z = np.r_[z, z[::-1][1:]]
        s = np.r_[np.ones(17), -np.ones(16)]

        def so(U, V):
            j = U * 32
            a = np.interp(j, np.arange(33), z)
            sg = np.interp(j, np.arange(33), s)
            ins = np.interp(V, [0, .2, .6, .8, 1], [.004, 0, 0, .003, .018])
            yy = np.interp(V, [0, .2, .6, .8, 1], [0, .003, .012, .0185, .0235])
            zc = a * (1 - ins * 12) + ins * .7
            return np.stack([x0 + k * .003 * smooth(.02, .12, a) + sg * np.maximum(hw(a) - ins, .0001), yy + .006 * smooth(.13, .20, a), zc], -1)
        P, N, T, Q = sheet(so, 32, [0, .2, .6, .8, 1], period=True)
        N = np.where(((P - P.mean((0, 1))) * N).sum(-1, keepdims=True) < 0, -N, N)
        fcs = np.cross(P[1, 0] - P[0, 0], P[0, 1] - P[0, 0]) @ N[0, 0] < 0
        m.add(P, T, R['leather'](.3 + 0 * Q[..., 0], .2 + 0 * Q[..., 1]), w(P * [1, .2, 1]), LEATHER, N, flip=fcs)
        # 발목과 정강이를 감은 붉은 끈
        for v in (.215, .245, .43, .46):
            u = np.linspace(0, 1, 15)
            q = f(u, np.full(15, v), .0035)
            cord(m, q, .0040, w, flat('cord'), CLOTH, closed=True, n=26, sides=6)
        q = [f(np.array(u), np.array(v), .0045) for u, v in ((.93, .245), (.06, .30), (-.06, .36), (.05, .43))]
        cord(m, q, .0036, w, flat('cord'), CLOTH, sides=6)
        q = [f(np.array(u), np.array(v), .0045) for u, v in ((.07, .245), (-.06, .30), (.06, .36), (-.05, .43))]
        cord(m, q, .0036, w, flat('cord'), CLOTH, sides=6)
        # 발등 쇠판
        g = lambda U, V: f((U - .5) * .40 * np.maximum(np.sin(np.clip(V, 0, 1) * PI), .03) ** .62, mix(.672, .872, V), .0026 + .0030 * (1 - (2 * U - 1) ** 2))
        shell(m, g, 8, 8, lambda U, V: w(g(U, V)), lambda u, v: R['gold'](u, v), flat('gold'), METAL, METAL, .0024)
        # 털 목
        rng = np.random.default_rng(7)
        from folk_gear import fleece
        f0 = lambda U, V: np.stack([x0 + k * np.sin(U * 2 * PI) * (.060 + .013 * np.cos(V * 2 * PI)), .428 + .018 * np.sin(V * 2 * PI), -.004 + np.cos(U * 2 * PI) * (.065 + .013 * np.cos(V * 2 * PI))], -1)
        tube(m, f0, 26, 8, {sh: 1}, flat('fur', .5, .55, .4), FUR)
        o = lambda t: np.array([k * np.sin(t * 2 * PI), 0, np.cos(t * 2 * PI)])
        for y, r, n, L in ((.428, .068, 9, .072), (.442, .064, 8, .056)):
            fleece(m, lambda t, y=y, r=r: np.array([x0, y, -.004]) + o(t) * [r, 0, r + .005], lambda t: o(t) + [0, .25, 0], lambda t: o(t) * .30 + [0, -1, 0], n, L, {sh: 1}, rng, slot=0, bulge=.15, lift=.22, curl=.22, valley=.52, lean=.14, sway=.18, var=.13, soft=.55, ao=(.74, 1.0), uv=R['fur'])

    def all(self):
        self.body()
        self.legs()
        self.skirts()
        self.waist()
        self.arms()
        self.cape()
        self.scarf()


def facet(V, F):
    """면마다 끊은 각진 조각"""
    F = np.array(F)
    P = V[F].reshape(-1, 3)
    T = np.arange(len(P)).reshape(-1, 3)
    n = np.cross(P[1::3] - P[0::3], P[2::3] - P[0::3])
    c = V.mean(0)
    fl = (n * (P[0::3] - c)).sum(-1) < 0
    T[fl] = T[fl][:, ::-1]
    return P, T


def chain(P, v, root, bones):
    from hero import chainW
    return chainW(P, clamp(v), root, bones)
