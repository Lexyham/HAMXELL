import { Hono } from 'hono';

/** @typedef {{ Variables: { auth: { user: any, session: any } } }} AppEnv */

export const router = () => /** @type {Hono<AppEnv>} */ (/** @type {unknown} */ (new Hono()));
