import { afterEach } from 'vitest';
import { settleMotion } from './motion';

// Menus and sheets leave a copy behind while they slide away, which the next
// test would find first.
afterEach(settleMotion);
