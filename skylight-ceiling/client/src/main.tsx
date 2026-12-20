import { createRoot } from 'react-dom/client';
import Projector from './projector/Projector';
import Control from './control/Control';
import Status from './status/Status';
import './styles.css';

const path = location.pathname.replace(/\/+$/, '') || '/';
const page = path.startsWith('/control') ? 'control' : path.startsWith('/status') ? 'status' : 'projector';
document.body.dataset.page = page;

createRoot(document.getElementById('root')!).render(page === 'control' ? <Control /> : page === 'status' ? <Status /> : <Projector />);
