/** Người dùng đang đăng nhập (dùng cho phân quyền hiển thị ở các component sâu) */
let role = '';
export const setMeRole = (r: string | undefined) => { role = r || ''; };
export const isAdmin = () => role === 'admin';
/** Chỉ báo nâng cao SMC / Sóng thần / Footprint: quản trị viên + thành viên */
export const isPro = () => role === 'admin' || role === 'member';
export const ROLE_VN: Record<string, string> = { admin: '★ Quản trị', member: '◆ Thành viên', user: 'Người dùng' };

/** Chức năng bật/tắt trên server (tắt bớt để tiết kiệm băng thông) */
export type Features = { footprint?: boolean; trendma?: boolean; signals?: boolean };
let feats: Features = {};
export const setFeatures = (f: Features | undefined) => { if (f) feats = f; };
export const feature = (k: keyof Features) => !!feats[k];
