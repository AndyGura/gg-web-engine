import { Line3, Ln3 } from '../../../src';

describe(`Ln3`, () => {
  const line: Line3 = { start: { x: 1, y: 1, z: 1 }, end: { x: 5, y: 1, z: 4 } };
  const zero: Line3 = { start: { x: 2, y: 3, z: 4 }, end: { x: 2, y: 3, z: 4 } };

  it('measures the segment', () => {
    expect(Ln3.dir(line)).toEqual({ x: 4, y: 0, z: 3 });
    expect(Ln3.lenSq(line)).toBe(25);
    expect(Ln3.len(line)).toBe(5);
  });

  it('interpolates along the segment, extrapolating outside [0, 1]', () => {
    expect(Ln3.lerp(line, 0)).toEqual(line.start);
    expect(Ln3.lerp(line, 1)).toEqual(line.end);
    expect(Ln3.lerp(line, 0.5)).toEqual({ x: 3, y: 1, z: 2.5 });
    expect(Ln3.lerp(line, 2)).toEqual({ x: 9, y: 1, z: 7 });
  });

  describe('closestParam', () => {
    it('projects a point onto the segment', () => {
      // offset perpendicular to the line from its midpoint
      expect(Ln3.closestParam(line, { x: 3, y: 7, z: 2.5 })).toBeAround(0.5);
      expect(Ln3.closestParam(line, { x: 3 - 3, y: 1, z: 2.5 + 4 })).toBeAround(0.5);
    });

    it('clamps to the ends by default, not when asked for the infinite line', () => {
      const beyondEnd = { x: 9, y: 0, z: 7 };
      const beforeStart = { x: -3, y: 2, z: -2 };
      expect(Ln3.closestParam(line, beyondEnd)).toBe(1);
      expect(Ln3.closestParam(line, beforeStart)).toBe(0);
      expect(Ln3.closestParam(line, beyondEnd, false)).toBeAround(2);
      expect(Ln3.closestParam(line, beforeStart, false)).toBeAround(-1);
    });

    it('returns 0 for a zero-length line', () => {
      expect(Ln3.closestParam(zero, { x: 7, y: 8, z: 9 })).toBe(0);
      expect(Ln3.closestParam(zero, { x: 7, y: 8, z: 9 }, false)).toBe(0);
    });
  });

  describe('closestPoint', () => {
    it('returns the projection on the segment, or its nearest end', () => {
      const p = Ln3.closestPoint(line, { x: 3, y: 7, z: 2.5 });
      expect(p.x).toBeAround(3);
      expect(p.y).toBeAround(1);
      expect(p.z).toBeAround(2.5);
      expect(Ln3.closestPoint(line, { x: 9, y: 0, z: 7 })).toEqual(line.end);
      const q = Ln3.closestPoint(line, { x: 9, y: 0, z: 7 }, false);
      expect(q.x).toBeAround(9);
      expect(q.y).toBeAround(1);
      expect(q.z).toBeAround(7);
    });

    it('returns start for a zero-length line', () => {
      expect(Ln3.closestPoint(zero, { x: 7, y: 8, z: 9 })).toEqual(zero.start);
    });
  });

  describe('dist', () => {
    it('measures to the segment, or to the infinite line', () => {
      expect(Ln3.dist(line, { x: 3, y: 7, z: 2.5 })).toBeAround(6);
      // 4 units past the end along the line, 2 off it
      const p = { x: 5 + 3.2, y: 3, z: 4 + 2.4 };
      expect(Ln3.dist(line, p)).toBeAround(Math.sqrt(4 * 4 + 2 * 2));
      expect(Ln3.dist(line, p, false)).toBeAround(2);
    });

    it('measures to start for a zero-length line', () => {
      expect(Ln3.dist(zero, { x: 2, y: 3, z: 9 })).toBeAround(5);
    });
  });
});
