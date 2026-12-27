import { IPhysicsBody3dComponentLoader } from '@gg-web-engine/core';
import { Rapier3dWorldComponent } from './components/rapier-3d-world.component';
import { Rapier3dPhysicsTypeDocRepo } from './types';

/**
 * The Rapier 3D `IPhysicsBody3dComponentLoader` (`Rapier3dWorldComponent.loader`): creates the
 * rigid bodies a `.glb` file's `.meta` describes, through the world's `Rapier3dFactory`. Adds
 * nothing to core's implementation.
 */
export class Rapier3dLoader extends IPhysicsBody3dComponentLoader<Rapier3dPhysicsTypeDocRepo> {
  constructor(protected readonly world: Rapier3dWorldComponent) {
    super(world);
  }
}
