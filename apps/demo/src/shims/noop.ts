/** helmet / cookie-parser / express-rate-limit: ไม่จำเป็นในเบราว์เซอร์ */
const factory = () => (_req: unknown, _res: unknown, next: () => void) => next();
export default factory;
export const rateLimit = factory;
