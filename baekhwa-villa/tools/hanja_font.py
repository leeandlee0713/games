"""Galmuri 에 없는 禱·尙 두 글자를 직접 찍은 도트로 채우는 글꼴을 만든다.

    pip install fonttools
    python tools/hanja_font.py
"""
from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

DO = {
 9: ["#...#....","##.#####.",".#..#....","#..#####.","##.....#.","#.#####..","#.######.","#.#.#.#..","#.###.#.."],
 11: [".#....#....","###.######.","..#...#....",".#..######.",".##......#.","#.#.#####..",".#....#....",".#.#######.",".#..#.#.#..",".#..###.#..",".#.....##.."],
 14: ["..#......#....","..#..########.","####.....#....","...#.########.","...#........#.","..#..#######..","..##.....#....",".##.#########.","#.#.......#...","..#.#########.","..#..#..#.#...","..#..####.#...","..#......##..."],
}
SANG = {
 9: ["....#....",".#..#..#.","#########","#.......#","#.#####.#","#.#...#.#","#.#####.#","#.......#","#.....###"],
 11: [".....#.....","..#..#..#..",".#...#...#.","###########","#.........#","#..#####..#","#..#...#..#","#..#...#..#","#..#####..#","#.........#","#.......###"],
 14: ["......#.......","...#..#..#....","..#...#...#...",".#....#....#..","#############.","#...........#.","#..#######..#.","#..#.....#..#.","#..#.....#..#.","#..#######..#.","#...........#.","#...........#.","#........####."],
}
EM = {9:(1000,1000,-100,0,0), 11:(1200,1200,-200,0,0), 14:(1500,1500,-300,100,100)}

def glyph(rows, x0, y0):
    pen = TTGlyphPen(None)
    h = len(rows)
    for r, row in enumerate(rows):
        y = y0 + (h - 1 - r) * 100
        c = 0
        while c < len(row):
            if row[c] != '#': c += 1; continue
            e = c
            while e < len(row) and row[e] == '#': e += 1
            a, b = x0 + c * 100, x0 + e * 100
            pen.moveTo((a, y)); pen.lineTo((a, y + 100)); pen.lineTo((b, y + 100)); pen.lineTo((b, y)); pen.closePath()
            c = e
    return pen.glyph()

for n, (em, asc, desc, x0, y0) in EM.items():
    assert all(len(r) == len(DO[n][0]) for r in DO[n] + SANG[n]), n
    fb = FontBuilder(em, isTTF=True)
    fb.setupGlyphOrder(['.notdef', 'do', 'sang'])
    fb.setupCharacterMap({0x79B1: 'do', 0x5C19: 'sang'})
    fb.setupGlyf({'.notdef': TTGlyphPen(None).glyph(), 'do': glyph(DO[n], x0, y0), 'sang': glyph(SANG[n], x0, y0)})
    fb.setupHorizontalMetrics({'.notdef': (em, 0), 'do': (em, 0), 'sang': (em, 0)})
    fb.setupHorizontalHeader(ascent=asc, descent=desc)
    fb.setupNameTable({'familyName': f'BaekhwaHanja{n}', 'styleName': 'Regular', 'uniqueFontIdentifier': f'BaekhwaHanja{n}', 'fullName': f'BaekhwaHanja{n}', 'version': 'Version 1.0', 'psName': f'BaekhwaHanja{n}'})
    fb.setupOS2(sTypoAscender=asc, sTypoDescender=desc, usWinAscent=asc, usWinDescent=-desc)
    fb.setupPost()
    out = Path(__file__).resolve().parent.parent / 'src/assets/fonts' / f'BaekhwaHanja{n}.ttf'
    fb.save(out)
    print(out.name, out.stat().st_size)
