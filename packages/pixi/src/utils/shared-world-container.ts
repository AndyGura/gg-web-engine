import { Container } from 'pixi.js';

/** The pixi.js 8 internals `invalidateViewsChangedSince` reads and raises. */
type PixiViewInternals = {
  /** Counted up by pixi on every view update (texture, shape, text, children). */
  _didViewChangeTick: number;
  /** Set only on views (sprites, graphics, text, meshes, ...). */
  renderPipeId?: string;
  didViewUpdate?: boolean;
  /** Text and bitmap text. */
  _didTextUpdate?: boolean;
  /** Graphics. */
  context?: { dirty?: boolean };
  /** A particle container: its `update()` counts no view change. */
  _childrenDirty?: boolean;
  /** Set when the object is a render group. */
  renderGroup?: { structureDidChange: boolean } | null;
};

/**
 * Prepares a scene's world container for a renderer that didn't draw it last: several pixi
 * renderers (one per canvas) take turns drawing the one world container of a scene.
 *
 * pixi.js 8 keeps the GPU data of a display object per renderer, but the flags saying the object
 * changed since it was last drawn (`didViewUpdate`, a text's `_didTextUpdate`, a graphics context's
 * `dirty`) are shared: the first renderer to draw it after a change rebuilds its own data and
 * clears them, and the next renderer keeps drawing the old texture or shape. This raises them again
 * on every object whose view changed since this renderer last drew it, by pixi's own view change
 * counter, recorded per renderer in `drawnTicks` (a renderer's first call raises them everywhere).
 * Every particle container gets its full upload, since `update()` counts no change.
 *
 * Every render group in the container is also set to rebuild its instructions: a render group has
 * one instruction set, built with the batchers of the renderer that built it, and another renderer
 * updating those batches fails. The world container being taken onto the renderer's own stage
 * already makes that stage's render group rebuild.
 */
export function invalidateViewsChangedSince(root: Container, drawnTicks: WeakMap<Container, number>): void {
  const stack: Container[] = [root];
  while (stack.length > 0) {
    const object = stack.pop()!;
    const internals = object as unknown as PixiViewInternals;
    if (internals.renderGroup) {
      internals.renderGroup.structureDidChange = true;
    }
    const tick = internals._didViewChangeTick;
    if (drawnTicks.get(object) !== tick) {
      drawnTicks.set(object, tick);
      if (internals.renderPipeId) {
        internals.didViewUpdate = true;
        if (internals._didTextUpdate !== undefined) {
          internals._didTextUpdate = true;
        }
        if (internals.context?.dirty !== undefined) {
          internals.context.dirty = true;
        }
      }
    }
    if (internals._childrenDirty !== undefined) {
      internals._childrenDirty = true;
    }
    stack.push(...object.children);
  }
}
