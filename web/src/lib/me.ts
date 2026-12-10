/** Người dùng đang đăng nhập (dùng cho phân quyền hiển thị ở các component sâu) */
let role = '';
export const setMeRole = (r: string | undefined) => { role = r || ''; };
export const isAdmin = () => role === 'admin';
