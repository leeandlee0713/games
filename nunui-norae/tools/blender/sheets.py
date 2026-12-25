"""그림판을 조각마다 나눠 여러 갈래로 그린다. 바뀌지 않은 조각은 저장해 둔 것을 쓴다"""
import hashlib
import inspect
import os
import pickle
import re
from concurrent.futures import ProcessPoolExecutor
import numpy as np
import paint

HERE = os.path.dirname(os.path.abspath(__file__))
KEEP = os.path.join(os.path.dirname(os.path.dirname(HERE)), '.dev', 'bl', 'paint')


def one(job):
    f, a = job
    return f(*a)


def names(code):
    s = set(code.co_names)
    for k in code.co_consts:
        if hasattr(k, 'co_names'):
            s |= names(k)
    return s


BRUSH = {n: v for n, v in vars(paint).items() if inspect.isfunction(v) and v.__module__ == 'paint'}


def strokes(text, seen):
    """글에 이름이 나오는 붓(paint.py 의 함수)과, 그 붓이 다시 쓰는 붓"""
    out = []
    for n in sorted(BRUSH):
        if 'paint.' + n not in seen and re.search(rf'\b{n}\b', text):
            seen.add('paint.' + n)
            t = inspect.getsource(BRUSH[n])
            out += [t, *strokes(t, seen)]
    return out


def roots(f, seen):
    """그림 하나가 기대는 것 전부: 함수, 그 함수가 부르는 함수와 값, 곁에 있는 파일"""
    t = inspect.getsource(f)
    out = [t, *strokes(t, seen)]
    for n in sorted(names(f.__code__) - seen):
        if n in seen:
            continue
        seen.add(n)
        v, p = f.__globals__.get(n), os.path.join(HERE, n + '.py')
        if inspect.isfunction(v) and v.__module__ == f.__module__:
            out += roots(v, seen)
        elif inspect.isclass(v) and v.__module__ == f.__module__:
            out.append(inspect.getsource(v))
        elif isinstance(v, (int, float, str, tuple, list, dict)):
            out.append(repr(v))
        elif os.path.exists(p) and n not in ('paint', 'base', 'layout'):
            out.append(open(p, encoding='utf8').read())
    return out


def fill(sheet, panels, name, more=()):
    os.makedirs(KEEP, exist_ok=True)
    text = lambda *a: ''.join(open(os.path.join(HERE, x), encoding='utf8').read() for x in a)
    base = text('fabric.py', *more)
    base += ''.join(strokes(base, set())) + repr([(k, v) for k, v in sorted(vars(paint).items()) if isinstance(v, (tuple, dict, str)) and k.isupper() and k != 'BRUSH']) + inspect.getsource(paint.Canvas)
    jobs, keys, got = [], [], {}
    for k, (f, a) in panels.items():
        r = sheet[k]
        src = ''.join(roots(f, set()))
        h = hashlib.sha1((base + src + repr([x if not hasattr(x, 'w') else (x.w, x.h) for x in a]) + f'{r.w}x{r.h}').encode()).hexdigest()[:16]
        q = os.path.join(KEEP, f'{name}-{k}-{h}.pkl')
        if os.path.exists(q):
            got[k] = pickle.load(open(q, 'rb'))
        else:
            for old in os.listdir(KEEP):
                if old.startswith(f'{name}-{k}-'):
                    os.remove(os.path.join(KEEP, old))
            keys.append((k, q))
            jobs.append((f, a))
    if jobs:
        with ProcessPoolExecutor(min(6, len(jobs))) as ex:
            for (k, q), o in zip(keys, ex.map(one, jobs)):
                o = tuple(np.clip(x, 0, 1).astype(np.float32) for x in (o if isinstance(o, tuple) else (o,)))
                pickle.dump(o, open(q, 'wb'))
                got[k] = o
    n = sheet.size
    A = np.ones((n, n, 3), np.float32) * .5
    M = np.zeros((n, n, 3), np.float32)
    M[:] = [0, .5, .5]
    for k, o in got.items():
        r = sheet[k]
        A[r.y:r.y + r.h, r.x:r.x + r.w] = o[0]
        if len(o) > 1:
            M[r.y:r.y + r.h, r.x:r.x + r.w] = o[1]
    return A, M
