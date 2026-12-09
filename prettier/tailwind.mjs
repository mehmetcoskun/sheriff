import { fileURLToPath } from 'node:url';
import base from './base.mjs';

// Tailwind's plugin must come last; each app adds its own tailwindStylesheet.
const tailwind = import.meta.resolve('prettier-plugin-tailwindcss');

export default { ...base, plugins: [...base.plugins, fileURLToPath(tailwind)] };
