import { AmmoRigidBodyComponent } from './components/ammo-rigid-body.component';
import { AmmoTriggerComponent } from './components/ammo-trigger.component';
import { AmmoRaycastVehicleComponent } from './components/ammo-raycast-vehicle.component';
import { AmmoCharacterControllerComponent } from './components/ammo-character-controller.component';
import { AmmoFactory } from './ammo-factory';
import { AmmoLoader } from './ammo-loader';
import { Gg3dWorld, Gg3dWorldSceneTypeDocPPatch, Gg3dWorldTypeDocPPatch } from '@gg-web-engine/core';
import { AmmoWorldComponent } from './components/ammo-world.component';

/**
 * The Ammo.js types filling core's `PhysicsTypeDocRepo3D` slots: what a world typed with it returns
 * from its physics factory and loader.
 */
export type AmmoPhysicsTypeDocRepo = {
  /** The body factory: `AmmoFactory`. */
  factory: AmmoFactory;
  /** The `.meta` body loader: `AmmoLoader`. */
  loader: AmmoLoader;
  /** A rigid body: `AmmoRigidBodyComponent`. */
  rigidBody: AmmoRigidBodyComponent;
  /** A trigger: `AmmoTriggerComponent`. */
  trigger: AmmoTriggerComponent;
  /** A raycast vehicle: `AmmoRaycastVehicleComponent`. */
  raycastVehicle: AmmoRaycastVehicleComponent;
  /** A character controller: `AmmoCharacterControllerComponent`. */
  characterController: AmmoCharacterControllerComponent;
};

/** The world type doc with its physics slot (`pTypeDoc`) set to `AmmoPhysicsTypeDocRepo`. */
export type AmmoTypeDoc = Gg3dWorldTypeDocPPatch<AmmoPhysicsTypeDocRepo>;
/** The world scene type doc with `physicsWorld` set to `AmmoWorldComponent`. */
export type AmmoSceneTypeDoc = Gg3dWorldSceneTypeDocPPatch<AmmoPhysicsTypeDocRepo, AmmoWorldComponent>;

/**
 * A `Gg3dWorld` simulated with Ammo.js (Bullet). Combine it with a visual adapter's world type
 * through `TypedGg3dWorld`, e.g. `TypedGg3dWorld<ThreeGgWorld, AmmoGgWorld>`.
 */
export type AmmoGgWorld = Gg3dWorld<AmmoTypeDoc, AmmoSceneTypeDoc>;
