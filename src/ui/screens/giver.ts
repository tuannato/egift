/**
 * The giver's screens: the create step and the screen after Create. A gift's recipient never needs them, so they are
 * kept out of what every recipient downloads (`src/heavy.ts`) and fetched on their own when a gift is being made.
 */
export { mountCreate } from './create';
import type { Ctx } from '../ctx';
import type { Dispose } from '../dom';
import { getBatch } from '../session';
import { mountCreated as mountCreatedOne } from './created';
import { mountCreatedBatch } from './createdBatch';

/** The screen after Create: several gifts made by one press have their own, one gift has the one it always had. */
export function mountCreated(root: HTMLElement, ctx: Ctx): Dispose {
    return getBatch() ? mountCreatedBatch(root, ctx) : mountCreatedOne(root, ctx);
}
