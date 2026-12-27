import { Rapier3dFactory } from './rapier-3d-factory';
import { Rapier3dLoader } from './rapier-3d-loader';
import { Rapier3dRigidBodyComponent } from './components/rapier-3d-rigid-body.component';
import { Rapier3dTriggerComponent } from './components/rapier-3d-trigger.component';
import { Rapier3dRaycastVehicleComponent } from './components/rapier-3d-raycast-vehicle.component';
import { Rapier3dCharacterControllerComponent } from './components/rapier-3d-character-controller.component';
import { Gg3dWorld, Gg3dWorldSceneTypeDocPPatch, Gg3dWorldTypeDocPPatch } from '@gg-web-engine/core';
import { Rapier3dWorldComponent } from './components/rapier-3d-world.component';

/**
 * The Rapier 3D types filling core's `PhysicsTypeDocRepo3D` slots: what a world typed with it
 * returns from its physics factory and loader.
 */
export type Rapier3dPhysicsTypeDocRepo = {
  /** The body factory: `Rapier3dFactory`. */
  factory: Rapier3dFactory;
  /** The `.meta` body loader: `Rapier3dLoader`. */
  loader: Rapier3dLoader;
  /** A rigid body: `Rapier3dRigidBodyComponent`. */
  rigidBody: Rapier3dRigidBodyComponent;
  /** A trigger: `Rapier3dTriggerComponent`. */
  trigger: Rapier3dTriggerComponent;
  /** A raycast vehicle: `Rapier3dRaycastVehicleComponent`. */
  raycastVehicle: Rapier3dRaycastVehicleComponent;
  /** A character controller: `Rapier3dCharacterControllerComponent`. */
  characterController: Rapier3dCharacterControllerComponent;
};

/** The world type doc with its physics slot (`pTypeDoc`) set to `Rapier3dPhysicsTypeDocRepo`. */
export type Rapier3dTypeDoc = Gg3dWorldTypeDocPPatch<Rapier3dPhysicsTypeDocRepo>;
/** The world scene type doc with `physicsWorld` set to `Rapier3dWorldComponent`. */
export type Rapier3dSceneTypeDoc = Gg3dWorldSceneTypeDocPPatch<Rapier3dPhysicsTypeDocRepo, Rapier3dWorldComponent>;

/**
 * A `Gg3dWorld` simulated with Rapier 3D. Combine it with a visual adapter's world type through
 * `TypedGg3dWorld`, e.g. `TypedGg3dWorld<ThreeGgWorld, Rapier3dGgWorld>`.
 */
export type Rapier3dGgWorld = Gg3dWorld<Rapier3dTypeDoc, Rapier3dSceneTypeDoc>;
