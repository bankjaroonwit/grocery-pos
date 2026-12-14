/** โหลด Prisma query compiler (WASM) จากไฟล์ที่วางไว้ข้าง backend.js */
const p = (async () => ({ default: await WebAssembly.compileStreaming(fetch(new URL('./query_compiler_bg.wasm', import.meta.url))) }))();
export default p;
