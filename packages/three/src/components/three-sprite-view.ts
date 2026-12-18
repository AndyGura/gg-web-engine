import { SpriteDrawView } from '@gg-web-engine/core';
import { Camera, Vector2, Vector3, Vector4, WebGLRenderer } from 'three';

/**
 * The `SpriteDrawView` a sprite or a sprite batch hands its draw hook, reused from call to call. Its
 * points are three.js vectors, which satisfy `Point3`/`Point2`.
 */
export class ThreeSpriteView implements SpriteDrawView {
  public readonly cameraPosition = new Vector3();
  public readonly cameraDirection = new Vector3();
  public perspective = true;
  public readonly viewportSize = new Vector2(1, 1);
  public readonly position = new Vector3();
  public readonly toCamera = new Vector3();
  public distance = 0;
  public depth = 0;
  /**
   * World meters per unit of the space the camera, the sprites and depths are given in: `1` in the
   * world's space, a batch's scale in its own.
   */
  public unitScale = 1;
  /** The projection's vertical scale: `1 / tan(fov / 2)` (zoom included) for a perspective camera. */
  private projectionScaleY = 1;
  private readonly currentViewport = new Vector4();

  /**
   * Takes the camera's projection and, when a renderer is given, the size of the viewport it is
   * drawing (in the renderer's own pixels - CSS pixels of its canvas - whatever its pixel ratio). The
   * camera's position and direction are set by the caller, in whichever space the hook works in.
   */
  public setCamera(camera: Camera, renderer: WebGLRenderer | null): void {
    const e = camera.projectionMatrix.elements;
    this.perspective = e[11] === -1;
    this.projectionScaleY = e[5] || 1;
    if (renderer) {
      const ratio = renderer.getPixelRatio() || 1;
      renderer.getCurrentViewport(this.currentViewport);
      this.viewportSize.set((this.currentViewport.z || ratio) / ratio, (this.currentViewport.w || ratio) / ratio);
    }
  }

  /** Sets `position`, `toCamera`, `distance` and `depth` for a sprite at `position` (same space as the camera's). */
  public setSprite(position: Vector3): void {
    this.position.copy(position);
    this.toCamera.subVectors(this.cameraPosition, position);
    this.depth = -this.toCamera.dot(this.cameraDirection);
    this.distance = this.toCamera.length();
    if (this.distance > 0) {
      this.toCamera.divideScalar(this.distance);
    }
  }

  public metersPerPixel(depth: number): number {
    // clip space spans 2 units across the view's height, 2 / scaleY meters at depth 1
    const atUnitDepth = 2 / (this.projectionScaleY * (this.viewportSize.y || 1));
    return this.perspective ? depth * this.unitScale * atUnitDepth : atUnitDepth;
  }
}
