import './styles.css';
import { GameApp } from './game/GameApp';

const root = document.getElementById('app') ?? document.body;
const app = new GameApp(root);

window.addEventListener('beforeunload', () => {
  app.dispose();
});
