import { Line2, Ln2 } from '../../../src';

describe(`Ln2`, () => {
  const line: Line2 = { start: { x: 1, y: 1 }, end: { x: 5, y: 4 } };
  const zero: Line2 = { start: { x: 2, y: 3 }, end: { x: 2, y: 3 } };

  it('measures the segment', () => {
    expect(Ln2.dir(line)).toEqual({ x: 4, y: 3 });
    expect(Ln2.lenSq(line)).toBe(25);
    expect(Ln2.len(line)).toBe(5);
  });

  it('interpolates along the segment, extrapolating outside [0, 1]', () => {
    expect(Ln2.lerp(line, 0)).toEqual(line.start);
    expect(Ln2.lerp(line, 1)).toEqual(line.end);
    expect(Ln2.lerp(line, 0.5)).toEqual({ x: 3, y: 2.5 });
    expect(Ln2.lerp(line, -1)).toEqual({ x: -3, y: -2 });
  });

  describe('closestParam', () => {
    it('projects a point onto the segment', () => {
      // 5 units off the midpoint, perpendicular to the line
      expect(Ln2.closestParam(line, { x: 0, y: 6.5 })).toBeAround(0.5);
    });

    it('clamps to the ends by default, not when asked for the infinite line', () => {
      expect(Ln2.closestParam(line, { x: 9, y: 7 })).toBe(1);
      expect(Ln2.closestParam(line, { x: -3, y: -2 })).toBe(0);
      expect(Ln2.closestParam(line, { x: 9, y: 7 }, false)).toBeAround(2);
      expect(Ln2.closestParam(line, { x: -3, y: -2 }, false)).toBeAround(-1);
    });

    it('returns 0 for a zero-length line', () => {
      expect(Ln2.closestParam(zero, { x: 7, y: 8 })).toBe(0);
    });
  });

  describe('closestPoint', () => {
    it('returns the projection on the segment, or its nearest end', () => {
      const p = Ln2.closestPoint(line, { x: 0, y: 6.5 });
      expect(p.x).toBeAround(3);
      expect(p.y).toBeAround(2.5);
      expect(Ln2.closestPoint(line, { x: 9, y: 7 })).toEqual(line.end);
    });
  });

  describe('dist', () => {
    it('measures to the segment, or to the infinite line', () => {
      expect(Ln2.dist(line, { x: 0, y: 6.5 })).toBeAround(5);
      // 5 units past the end along the line, 5 off it
      const p = { x: 5 + 4 - 3, y: 4 + 3 + 4 };
      expect(Ln2.dist(line, p)).toBeAround(Math.sqrt(50));
      expect(Ln2.dist(line, p, false)).toBeAround(5);
    });

    it('measures to start for a zero-length line', () => {
      expect(Ln2.dist(zero, { x: 2, y: 8 })).toBeAround(5);
    });
  });
});
