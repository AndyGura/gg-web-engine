import { IPhysicsBody3dComponentLoader } from '@gg-web-engine/core';
import { AmmoWorldComponent } from './components/ammo-world.component';
import { AmmoPhysicsTypeDocRepo } from './types';

/**
 * The Ammo.js `IPhysicsBody3dComponentLoader` (`AmmoWorldComponent.loader`): creates the rigid
 * bodies a `.glb` file's `.meta` describes, through the world's `AmmoFactory`. Adds nothing to
 * core's implementation.
 */
export class AmmoLoader extends IPhysicsBody3dComponentLoader<AmmoPhysicsTypeDocRepo> {
  constructor(protected readonly world: AmmoWorldComponent) {
    super(world);
  }
}
