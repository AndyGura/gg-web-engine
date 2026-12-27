/**
 * Something holding resources that have to be freed explicitly: the base of every component and of
 * a world's visual scene, physics world and audio scene.
 */
export interface IComponent {
  /**
   * Frees what this object holds (native handles, GPU buffers, listeners). The object can't be used
   * afterwards. `IEntity.dispose()` calls it on every component of the entity.
   */
  dispose(): void;
}
