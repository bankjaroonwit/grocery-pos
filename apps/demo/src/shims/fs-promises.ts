import { promises } from './fs';
export const { mkdir, writeFile, readFile, unlink, rm, stat, readdir } = promises;
export default promises;
