import { IRendererEntity, Point2 } from '../../base';
import { VisualTypeDocRepo2D } from '../gg-2d-world';
import { IPositionable2d } from '../interfaces/i-positionable-2d';

/**
 * Wraps a 2D renderer (`IRenderer2dComponent`) as a world entity that draws a frame on every tick.
 * Created by `Gg2dWorld.addRenderer`. Its `position` and `rotation` are those of the renderer's
 * camera, so moving this entity moves the view; the camera's `zoom` scales it.
 * @typeParam VTypeDoc - The visual type document repository
 */
export class Renderer2dEntity<VTypeDoc extends VisualTypeDocRepo2D = VisualTypeDocRepo2D>
  extends IRendererEntity<Point2, number, VTypeDoc>
  implements IPositionable2d
{
  static readonly entityTypeName: string = 'Renderer2dEntity';
}
