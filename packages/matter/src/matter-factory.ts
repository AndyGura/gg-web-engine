import {
  BodyShape2DDescriptor,
  CharacterController2dOptions,
  IPhysicsBody2dComponentFactory,
  Point2,
  Shape2DDescriptor,
} from '@gg-web-engine/core';
import { MatterRigidBodyComponent } from './components/matter-rigid-body.component';
import { MatterTriggerComponent } from './components/matter-trigger.component';
import { MatterCharacterControllerComponent } from './components/matter-character-controller.component';
import { MatterWorldComponent } from './components/matter-world.component';
import { buildMatterRigidBody, buildMatterTriggerBody } from './matter-rigid-body-builder';
import { MatterPhysicsTypeDocRepo } from './types';

/**
 * The matter-js `IPhysicsBody2dComponentFactory` (`MatterWorldComponent.factory`): builds matter-js
 * `Body`s from meter-sized descriptors (in matter-js's native units, 100 per meter) and wraps them
 * in rigid bodies, static sensor triggers and character controllers. A concave `'POLYGON'` is
 * decomposed into convex parts, a `'COMPOUND'` flattened into one multi-part body. matter-js has no
 * kinematic bodies and no continuous collision detection: `'kinematic_pos'`/`'kinematic_vel'`
 * bodies are built static and `ccd` is ignored, each with a one-time warning.
 */
export class MatterFactory implements IPhysicsBody2dComponentFactory<MatterPhysicsTypeDocRepo> {
  constructor(protected readonly world: MatterWorldComponent) {}

  createRigidBody(
    descriptor: BodyShape2DDescriptor,
    transform?: {
      position?: Point2;
      rotation?: number;
    },
  ): MatterRigidBodyComponent {
    return buildMatterRigidBody(descriptor, transform);
  }

  createTrigger(
    descriptor: Shape2DDescriptor,
    transform?: {
      position?: Point2;
      rotation?: number;
    },
  ): MatterTriggerComponent {
    if (!this.world) {
      throw new Error('MatterFactory: World not set. Make sure the factory is created by MatterWorldComponent.');
    }

    const { nativeBody, centreOfMass } = buildMatterTriggerBody(descriptor, transform);
    return new MatterTriggerComponent(nativeBody, descriptor, this.world, centreOfMass);
  }

  createCharacterController(
    options: CharacterController2dOptions,
    transform?: {
      position?: Point2;
      rotation?: number;
    },
  ): MatterCharacterControllerComponent {
    return new MatterCharacterControllerComponent(this.world, options, transform);
  }
}
