import { GgWorld, IEntity } from '@gg-web-engine/core';
import { ControlPlacement, TouchControl } from './controls/touch-control';
import type { MobileControls } from './mobile-controls.entity';

/** What a layout factory gets besides its controller: the world and the overlay. */
export type MobileControlsLayoutContext = {
  /** The world the overlay and the controller are in. */
  world: GgWorld<any, any>;
  /** The overlay the layout is built for. */
  controls: MobileControls;
};

/**
 * One piece of a layout: a `TouchControl`, or anything else that lives as long as the layout does (a
 * `TiltInput` wired to the controller, a subscription) and is ended through `dispose`.
 */
export type MobileControlsLayoutItem = TouchControl | { dispose(): void };

/**
 * Builds the on-screen controls for one controller entity, already bound to it. Called every time
 * the controller becomes active; the returned items are disposed when it stops being active or
 * leaves the world. The controls are stacked in the returned order, the last one on top.
 */
export type MobileControlsLayoutFactory<T extends IEntity = IEntity> = (
  controller: T,
  context: MobileControlsLayoutContext,
) => MobileControlsLayoutItem[];

/**
 * What every built-in layout lets an app adjust without replacing the layout. `Id` are the ids of
 * the controls that layout can contain.
 */
export type LayoutCustomization<T extends IEntity, Id extends string> = {
  /** Moves/resizes a control. Merged over that control's default placement, edge by edge. */
  placements?: { [id in Id]?: ControlPlacement };
  /** Replaces what a button shows: markup (an inline SVG, plain text) or a DOM node. */
  icons?: { [id in Id]?: string | Node };
  /** Leaves controls out of the layout. */
  hide?: Id[];
  /** Adds controls of the app's own to the layout. */
  extra?: MobileControlsLayoutFactory<T>;
};

/**
 * Merges a placement an app gives over a control's default one, edge by edge: an edge the app gives
 * takes over from the opposite default edge (`{ right: 4 }` over `{ left: 4, top: 4 }` moves the
 * control to the right instead of stretching it between both sides).
 */
export function mergeControlPlacement(defaults: ControlPlacement, custom?: ControlPlacement): ControlPlacement {
  if (!custom) {
    return defaults;
  }
  const merged = { ...defaults, ...custom };
  if (custom.left !== undefined && custom.right === undefined) delete merged.right;
  if (custom.right !== undefined && custom.left === undefined) delete merged.left;
  if (custom.top !== undefined && custom.bottom === undefined) delete merged.bottom;
  if (custom.bottom !== undefined && custom.top === undefined) delete merged.top;
  return merged;
}

/**
 * Applies a `LayoutCustomization` while a built-in layout is put together.
 */
export class LayoutBuilder<T extends IEntity, Id extends string> {
  /** The items added so far, in stacking order; {@link finish} appends the app's `extra` ones. */
  public readonly result: MobileControlsLayoutItem[] = [];

  constructor(private readonly customization: LayoutCustomization<T, Id>) {}

  /** Whether the control with this id is to be built at all. */
  has(id: Id): boolean {
    return !(this.customization.hide || []).includes(id);
  }

  /**
   * The placement of control `id`: the app's placement for it merged over `defaults`, edge by edge
   * (see `mergeControlPlacement`).
   */
  placement(id: Id, defaults: ControlPlacement): ControlPlacement {
    return mergeControlPlacement(defaults, this.customization.placements?.[id]);
  }

  /** What control `id` shows: the app's icon for it, else `defaults`. */
  icon(id: Id, defaults: string): string | Node {
    return this.customization.icons?.[id] ?? defaults;
  }

  /** Adds the control `create` makes, unless the app hid it. */
  add(id: Id, create: () => TouchControl): void {
    if (this.has(id)) {
      this.result.push(create());
    }
  }

  /**
   * Appends the items of the app's `extra` factory, built for `controller`, and returns
   * {@link result}.
   */
  finish(controller: T, context: MobileControlsLayoutContext): MobileControlsLayoutItem[] {
    if (this.customization.extra) {
      this.result.push(...this.customization.extra(controller, context));
    }
    return this.result;
  }
}
