import { IAudioSceneComponent, Point2 } from '../../../base';
import { AudioTypeDocRepo2D } from '../../gg-2d-world';

/**
 * The audio scene of a 2D world (`Gg2dWorld.audioScene`): the 2D specialization of
 * `IAudioSceneComponent`, with `Point2` positions and angle rotations, adding no members of its own.
 * Implemented by `packages/audio`.
 * @typeParam ATypeDoc - The audio type document repository
 */
export interface IAudioScene2dComponent<
  ATypeDoc extends AudioTypeDocRepo2D = AudioTypeDocRepo2D,
> extends IAudioSceneComponent<Point2, number, ATypeDoc> {}
