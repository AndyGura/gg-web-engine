import { IRendererComponent, Point2 } from '../../../base';
import { VisualTypeDocRepo2D } from '../../gg-2d-world';

/**
 * Base class of a 2D adapter's renderer: draws the 2D visual scene from an `ICamera2dComponent`
 * into a canvas. Created by `Gg2dWorld.addRenderer` (through the scene's `createRenderer`), which
 * wraps it in a `Renderer2dEntity`. It adds no members to `IRendererComponent`.
 * @typeParam VTypeDoc - The visual type document repository
 */
export abstract class IRenderer2dComponent<
  VTypeDoc extends VisualTypeDocRepo2D = VisualTypeDocRepo2D,
> extends IRendererComponent<Point2, number, VTypeDoc> {}
