import type { IEntity } from './entities/i-entity';

// Text helpers for the dev console and error messages. Internal: not exported from the package.

/**
 * The class name to show for `entity`: its class's `entityTypeName`, which a minifier leaves alone,
 * or the JavaScript class name when the class declares none.
 */
export const entityClassName = (entity: IEntity): string =>
  (entity.constructor as typeof IEntity).entityTypeName ?? entity.constructor.name;

/** `text` with the characters HTML gives a meaning escaped, for output written with `innerHTML`. */
export const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
