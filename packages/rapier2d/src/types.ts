import { Rapier2dFactory } from './rapier-2d-factory';
import { Rapier2dRigidBodyComponent } from './components/rapier-2d-rigid-body.component';
import { Rapier2dTriggerComponent } from './components/rapier-2d-trigger.component';
import { Rapier2dCharacterControllerComponent } from './components/rapier-2d-character-controller.component';
import { Gg2dWorld, Gg2dWorldSceneTypeDocPPatch, Gg2dWorldTypeDocPPatch } from '@gg-web-engine/core';
import { Rapier2dWorldComponent } from './components/rapier-2d-world.component';

/**
 * The Rapier 2D types filling core's `PhysicsTypeDocRepo2D` slots: what a world typed with it returns
 * from its physics factory.
 */
export type Rapier2dPhysicsTypeDocRepo = {
  /** The body factory: `Rapier2dFactory`. */
  factory: Rapier2dFactory;
  /** A rigid body: `Rapier2dRigidBodyComponent`. */
  rigidBody: Rapier2dRigidBodyComponent;
  /** A trigger: `Rapier2dTriggerComponent`. */
  trigger: Rapier2dTriggerComponent;
  /** A character controller: `Rapier2dCharacterControllerComponent`. */
  characterController: Rapier2dCharacterControllerComponent;
};

/** The world type doc with its physics slot (`pTypeDoc`) set to `Rapier2dPhysicsTypeDocRepo`. */
export type Rapier2dTypeDoc = Gg2dWorldTypeDocPPatch<Rapier2dPhysicsTypeDocRepo>;
/** The world scene type doc with `physicsWorld` set to `Rapier2dWorldComponent`. */
export type Rapier2dSceneTypeDoc = Gg2dWorldSceneTypeDocPPatch<Rapier2dPhysicsTypeDocRepo, Rapier2dWorldComponent>;

/**
 * A `Gg2dWorld` simulated with Rapier 2D. Combine it with a visual adapter's world type through
 * `TypedGg2dWorld`, e.g. `TypedGg2dWorld<PixiGgWorld, Rapier2dGgWorld>`.
 */
export type Rapier2dGgWorld = Gg2dWorld<Rapier2dTypeDoc, Rapier2dSceneTypeDoc>;
