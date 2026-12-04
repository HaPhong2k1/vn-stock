import { createRoot } from 'react-dom/client';
import { Root } from './components/Login';
import { feed } from './lib/feed';
import './styles.css';

// Kết nối realtime chỉ sau khi đăng nhập (xem Root)
feed.startPing();
createRoot(document.getElementById('root')!).render(<Root />);
