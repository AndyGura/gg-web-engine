import { MatterFactory } from './matter-factory';
import { MatterRigidBodyComponent } from './components/matter-rigid-body.component';
import { MatterTriggerComponent } from './components/matter-trigger.component';
import { MatterCharacterControllerComponent } from './components/matter-character-controller.component';
import { Gg2dWorld, Gg2dWorldSceneTypeDocPPatch, Gg2dWorldTypeDocPPatch } from '@gg-web-engine/core';
import { MatterWorldComponent } from './components/matter-world.component';

/**
 * The matter-js types filling core's `PhysicsTypeDocRepo2D` slots: what a world typed with it returns
 * from its physics factory.
 */
export type MatterPhysicsTypeDocRepo = {
  /** The body factory: `MatterFactory`. */
  factory: MatterFactory;
  /** A rigid body: `MatterRigidBodyComponent`. */
  rigidBody: MatterRigidBodyComponent;
  /** A trigger: `MatterTriggerComponent`. */
  trigger: MatterTriggerComponent;
  /** A character controller: `MatterCharacterControllerComponent`. */
  characterController: MatterCharacterControllerComponent;
};

/** The world type doc with its physics slot (`pTypeDoc`) set to `MatterPhysicsTypeDocRepo`. */
export type MatterTypeDoc = Gg2dWorldTypeDocPPatch<MatterPhysicsTypeDocRepo>;
/** The world scene type doc with `physicsWorld` set to `MatterWorldComponent`. */
export type MatterSceneTypeDoc = Gg2dWorldSceneTypeDocPPatch<MatterPhysicsTypeDocRepo, MatterWorldComponent>;

/**
 * A `Gg2dWorld` simulated with matter-js. Combine it with a visual adapter's world type through
 * `TypedGg2dWorld`, e.g. `TypedGg2dWorld<PixiGgWorld, MatterGgWorld>`.
 */
export type MatterGgWorld = Gg2dWorld<MatterTypeDoc, MatterSceneTypeDoc>;
