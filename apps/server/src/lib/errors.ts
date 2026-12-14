export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, details?: unknown) => new AppError(400, 'BAD_REQUEST', msg, details);
export const unauthorized = (msg = 'กรุณาเข้าสู่ระบบ') => new AppError(401, 'UNAUTHORIZED', msg);
export const forbidden = (msg = 'คุณไม่มีสิทธิ์ทำรายการนี้') => new AppError(403, 'FORBIDDEN', msg);
export const notFound = (msg = 'ไม่พบข้อมูล') => new AppError(404, 'NOT_FOUND', msg);
export const conflict = (msg: string, code = 'CONFLICT', details?: unknown) => new AppError(409, code, msg, details);
