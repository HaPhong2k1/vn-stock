/** Người dùng đang đăng nhập (dùng cho phân quyền hiển thị ở các component sâu) */
let role = '';
export const setMeRole = (r: string | undefined) => { role = r || ''; };
export const isAdmin = () => role === 'admin';
/** Chỉ báo nâng cao SMC / Sóng thần / Footprint: quản trị viên + thành viên */
export const isPro = () => role === 'admin' || role === 'member';
export const ROLE_VN: Record<string, string> = { admin: '★ Quản trị', member: '◆ Thành viên', user: 'Người dùng' };
